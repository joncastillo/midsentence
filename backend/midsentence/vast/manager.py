"""Rental lifecycle: rent -> wait -> speed test -> ready, with cost tracking and the safety nets.

Invariants (see CLAUDE.md):
- `assert_rentable` runs immediately before every create call. No other code creates instances.
- Only instances whose label starts with cfg.vast.instance_label are ever stopped or destroyed.
- The budget cap is enforced on every tick, whatever idle_action says.
"""

from __future__ import annotations

import asyncio
import collections
import contextlib
import json
import logging
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..config import REPO_ROOT, AppConfig, Secrets
from ..store.db import connect, init_db
from . import offers as offer_logic
from .client import VastClient, VastError
from .dryrun import DryRunState, FakeRemote, make_transport
from .speedtest import SpeedResult, evaluate_samples
from .ssh import Remote, SshRemote, ensure_keypair

log = logging.getLogger("midsentence.vast")
REMOTE_DIR = "/root/midsentence"
DEAD_STATES = {"exited", "unknown", "offline"}


class RentalRefused(RuntimeError):
    """A limit, the budget, missing consent or a busy manager stopped the rental. Message is user-facing."""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@dataclass
class Active:
    rental_id: int
    instance_id: int
    offer: dict[str, Any]
    rate: float
    label: str
    speedtest_only: bool
    created_mono: float = field(default_factory=time.monotonic)
    created_at: str = field(default_factory=_now)
    remote: Remote | None = None
    speed: dict[str, Any] | None = None
    downloaded_bytes: int = 0
    gpu: dict[str, Any] | None = None
    last_activity: float = field(default_factory=time.monotonic)
    watchdog: str = "not started"

    def hours(self) -> float:
        return (time.monotonic() - self.created_mono) / 3600

    def cost(self, disk_gb: float) -> dict[str, float]:
        h = self.hours()
        compute = self.rate * h
        download = self.downloaded_bytes / 1e9 * float(self.offer.get("inet_down_cost") or 0)
        storage = disk_gb * float(self.offer.get("storage_cost") or 0) / offer_logic.HOURS_PER_MONTH * h
        return {"compute": compute, "download": download, "storage": storage, "total": compute + download + storage}


class RentalManager:
    def __init__(self, get_cfg: Callable[[], AppConfig], secrets: Secrets):
        self._get_cfg = get_cfg
        self._secrets = secrets
        self.phase = "idle"   # idle|searching|creating|waiting|speedtest|ready|destroying|done|failed|preempted
        self.message = ""
        self.active: Active | None = None
        self.external: dict[str, Any] | None = None  # a machine another program on this PC rented: shown, not managed
        self.attempts: list[dict[str, Any]] = []
        self.logs: collections.deque[str] = collections.deque(maxlen=400)
        self._raw_offers: dict[str, dict[str, Any]] = {}
        self._task: asyncio.Task | None = None
        self._ticker: asyncio.Task | None = None
        self._dry_state = DryRunState()
        self._last = {"heartbeat": 0.0, "gpu": 0.0, "poll": 0.0}

    # ---- plumbing -------------------------------------------------------------------------------

    @property
    def cfg(self) -> AppConfig:
        return self._get_cfg()

    @property
    def dry_run(self) -> bool:
        return self.cfg.vast.dry_run or not self._secrets.presence()["vast_api_key"]

    @property
    def _scale(self) -> float:
        return 0.02 if self.dry_run else 1.0  # dry runs compress waiting time

    def _client(self) -> VastClient:
        if self.dry_run:
            return VastClient("dry-run", transport=make_transport(self._dry_state))
        return VastClient(self._secrets.vast_api_key.get_secret_value())  # type: ignore[union-attr]

    @contextlib.contextmanager
    def _db(self):
        db_file = self.cfg.paths.resolve(self.cfg.paths.db_file)
        if self.dry_run:  # simulated rentals, blocklist entries and consent must never leak into real records
            db_file = db_file.with_name(db_file.stem + ".dryrun.db")
            if not db_file.exists():
                init_db(db_file)
        conn = connect(db_file)
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def _log(self, msg: str) -> None:
        self.logs.append(f"{datetime.now().strftime('%H:%M:%S')}  {msg}")
        log.info(msg)

    def _blocklist(self) -> set[int]:
        with self._db() as db:
            return {r["machine_id"] for r in db.execute("SELECT machine_id FROM machine_blocklist")}

    def _kv(self, key: str, value: str | None = None) -> str | None:
        with self._db() as db:
            if value is not None:
                db.execute("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                           (key, value))
                return value
            row = db.execute("SELECT value FROM kv WHERE key=?", (key,)).fetchone()
            return row["value"] if row else None

    # ---- offers ---------------------------------------------------------------------------------

    async def fetch_offers(self) -> dict[str, Any]:
        v = self.cfg.vast
        client = self._client()
        try:
            raw: list[dict[str, Any]] = []
            for kind in ("ondemand", "bid"):
                raw += await client.search_offers(kind, v.gpu_names, int(v.min_gpu_ram_gb * 1000), v.num_gpus)
        finally:
            await client.aclose()
        self._raw_offers = {offer_logic.offer_key(o): o for o in raw}
        block = self._blocklist()
        annotated = [offer_logic.annotate(o, v, block) for o in offer_logic.rank(raw, v)]
        fetched_at = _now()
        with self._db() as db:
            db.executemany(
                "INSERT INTO offer_snapshots (fetched_at, offer_id, machine_id, gpu_name, offer_type, dph_total, min_bid,"
                " inet_down, reliability, geolocation, eligible) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                [(fetched_at, a["id"], a["machine_id"], a["gpu_name"], a["type"], a["rate"], a["min_bid"], a["inet_down"],
                  a["reliability"], a["geolocation"], int(a["eligible"])) for a in annotated])
        return {"fetched_at": fetched_at, "dry_run": self.dry_run, "offers": annotated,
                "limits": v.model_dump(), "first_rental_confirmed": self._kv("first_rental_confirmed") == "1"}

    def price_history(self) -> list[dict[str, Any]]:
        with self._db() as db:
            rows = db.execute(
                "SELECT fetched_at, gpu_name, offer_type, MIN(dph_total) AS min_rate, AVG(dph_total) AS avg_rate,"
                " COUNT(*) AS n, SUM(eligible) AS n_eligible FROM offer_snapshots"
                " GROUP BY fetched_at, gpu_name, offer_type ORDER BY fetched_at").fetchall()
        return [dict(r) for r in rows]

    # ---- the gate -------------------------------------------------------------------------------

    def assert_rentable(self, offer: dict[str, Any]) -> None:
        """Raise RentalRefused unless this offer satisfies every configured limit right now."""
        v, cap = self.cfg.vast, self.cfg.lifecycle.budget_cap_usd
        rej = offer_logic.evaluate(offer, v, self._blocklist())
        if rej:
            raise RentalRefused("offer violates limits: " + "; ".join(f"{r.limit} (got {r.actual}, allowed {r.allowed})" for r in rej))
        est = offer_logic.estimated_session_cost(offer, v)
        if est > cap:
            raise RentalRefused(f"estimated session cost ${est:.2f} exceeds budget_cap_usd ${cap:.2f}")

    # ---- starting -------------------------------------------------------------------------------

    def busy(self) -> bool:
        return self.active is not None or (self._task is not None and not self._task.done())

    async def start(self, offer_key: str | None, *, speedtest_only: bool, confirmed: bool) -> None:
        if self.busy():
            raise RentalRefused("a rental is already active or starting")
        if self._kv("first_rental_confirmed") != "1" and not confirmed:
            raise RentalRefused("first rental needs explicit confirmation of the chosen offer")
        if not self._raw_offers:
            await self.fetch_offers()
        v = self.cfg.vast
        block = self._blocklist()
        eligible = [o for o in offer_logic.rank(list(self._raw_offers.values()), v) if not offer_logic.evaluate(o, v, block)]
        if offer_key is not None:
            chosen = self._raw_offers.get(offer_key)
            if chosen is None:
                raise RentalRefused("that offer is no longer listed; refresh the offers")
            self.assert_rentable(chosen)
            eligible = [chosen] + [o for o in eligible if offer_logic.offer_key(o) != offer_key]
        if not eligible:
            raise RentalRefused("no offer satisfies the configured limits")
        if not self.dry_run:
            self._kv("first_rental_confirmed", "1")
        self.attempts, self.message = [], ""
        self.logs.clear()
        self._task = asyncio.create_task(self._run(eligible, speedtest_only))

    async def _run(self, candidates: list[dict[str, Any]], speedtest_only: bool) -> None:
        cfg = self.cfg
        client = self._client()
        try:
            if not self.dry_run:
                credit = await client.credit()
                if credit < offer_logic.hourly_rate(candidates[0]):
                    raise RentalRefused(f"Vast credit ${credit:.2f} is below one hour of rental")
                key, pub = ensure_keypair(cfg.paths.resolve(cfg.paths.data_dir) / "keys")
                if not any(pub.split()[1] in (k.get("key") or k.get("public_key") or "") for k in await client.list_ssh_keys()):
                    await client.add_ssh_key(pub)
                    self._log("registered the app's SSH public key with Vast")
            for n, offer in enumerate(candidates[: cfg.speedtest.max_attempts], 1):
                self._log(f"attempt {n}/{cfg.speedtest.max_attempts}: machine {offer['machine_id']} "
                          f"{offer['gpu_name']} in {offer.get('geolocation')} at ${offer_logic.hourly_rate(offer):.3f}/h")
                fresh = await self._fresh(offer)
                if fresh is None:
                    self._log("that machine is no longer on offer; trying the next one")
                    self.attempts.append({"machine_id": offer["machine_id"], "outcome": "offer_gone", "cost_usd": 0.0})
                    continue
                passed = await self._attempt(client, fresh, speedtest_only)
                if passed:
                    return
            self.phase = "failed"
            total = sum(a["cost_usd"] for a in self.attempts)
            self.message = f"no machine passed the speed test after {len(self.attempts)} attempts (total cost ${total:.3f})"
            self._log(self.message)
        except RentalRefused as e:
            self.phase, self.message = "failed", str(e)
            self._log(f"refused: {e}")
        except Exception as e:  # noqa: BLE001 - never leave a paid instance behind on an unexpected error
            log.exception("rental failed")
            self.message = f"error: {e}"
            self._log(self.message)
            if self.active:
                await self._end(client, "error", destroy=True)
            self.phase = "failed"
        finally:
            await client.aclose()

    async def _fresh(self, offer: dict[str, Any]) -> dict[str, Any] | None:
        """The same machine's offer as Vast lists it right now, or None if it has gone.

        Offer ids go stale within minutes (a create with an old id fails with "no_such_ask"), so the list is fetched
        again immediately before each attempt and the chosen machine is found in it by type, machine and GPU count.
        The fresh offer then goes through the limits again in `_attempt`, at its current price.
        """
        want = (offer_logic.offer_type(offer), offer["machine_id"], offer.get("num_gpus"))
        # Vast's search is not stable: the same machine was seen to be present, absent and present again in searches a few
        # seconds apart (2026-12-11). One miss therefore proves nothing; look three times.
        # Measured the same day: one rentable machine showed in 2 of 6 looks. Eight looks miss it about 4% of the time.
        for look in range(8):
            if look:
                await asyncio.sleep(2 * self._scale)
            await self.fetch_offers()
            same = [o for o in self._raw_offers.values()
                    if (offer_logic.offer_type(o), o["machine_id"], o.get("num_gpus")) == want]
            if same:
                return min(same, key=offer_logic.hourly_rate)
        return None

    async def _attempt(self, client: VastClient, offer: dict[str, Any], speedtest_only: bool) -> bool:
        cfg = self.cfg
        self.assert_rentable(offer)  # the gate, immediately before spending
        rate = offer_logic.hourly_rate(offer)
        is_bid = offer_logic.offer_type(offer) == "interruptible"
        # Bid a margin above the minimum so a small price move does not evict the machine at once (still under max_bid_dph).
        bid = round(float(offer["min_bid"]) * (1 + cfg.vast.bid_margin), 4) if is_bid else None
        if is_bid and bid > cfg.vast.max_bid_dph:
            raise RentalRefused(f"minimum bid ${bid:.3f} exceeds max_bid_dph ${cfg.vast.max_bid_dph:.3f}")
        label = f"{cfg.vast.instance_label}-{uuid.uuid4().hex[:8]}"
        self.phase = "creating"
        onstart = (REPO_ROOT / "remote" / "bootstrap.sh").read_text(encoding="utf-8")
        try:
            iid = await client.create_instance(offer["id"], image=cfg.vast.image, disk_gb=cfg.vast.disk_gb, label=label,
                                               onstart=onstart, bid_price=bid)
        except VastError as e:
            self._log(f"create failed ({e}); trying the next offer")
            self.attempts.append({"machine_id": offer["machine_id"], "outcome": "create_failed", "cost_usd": 0.0})
            return False
        with self._db() as db:
            rid = db.execute(
                "INSERT INTO rentals (vast_instance_id, machine_id, label, pricing_mode, dph_total, offer_json, status)"
                " VALUES (?,?,?,?,?,?,?)",
                (iid, offer["machine_id"], label, offer_logic.offer_type(offer), rate, json.dumps(offer), "creating")).lastrowid
        self.active = Active(rental_id=rid, instance_id=iid, offer=offer, rate=rate, label=label, speedtest_only=speedtest_only)
        self._log(f"instance {iid} created with label {label}")

        self.phase = "waiting"
        inst = await self._wait_running(client, iid)
        if inst is None:
            await self._end(client, "never_started", destroy=True)
            return False
        # Belt and braces: trust the price Vast actually charges, not the offer we read earlier.
        actual = float(inst.get("dph_total") or rate)
        cap = min(cfg.vast.max_dph_total, cfg.vast.max_bid_dph) if is_bid else cfg.vast.max_dph_total
        if actual > cap * 1.001:
            self._log(f"instance is billing ${actual:.3f}/h, above the ${cap:.3f} cap; destroying it")
            self.active.rate = actual
            await self._end(client, "price_over_cap", destroy=True)
            return False
        self.active.rate = actual
        if self.dry_run:
            self.active.remote = FakeRemote(slow=offer["machine_id"] in self._dry_state.slow_machines)
        else:
            key, _ = ensure_keypair(cfg.paths.resolve(cfg.paths.data_dir) / "keys")
            self.active.remote = SshRemote(inst["ssh_host"], int(inst["ssh_port"]), key)
            if not await self._wait_ssh(self.active.remote):
                await self._end(client, "ssh_unreachable", destroy=True)
                return False
        await self.active.remote.upload(REPO_ROOT / "remote", REMOTE_DIR)
        await self._start_watchdog()

        self.phase = "speedtest"
        result = await self._speedtest(self.active.remote)
        self.active.speed = result.as_dict()
        self._log(f"speed test: median {result.median_mbps} Mb/s, p10 {result.p10_mbps} Mb/s -> "
                  f"{'PASS' if result.passed else 'FAIL: ' + result.reason}")
        if not result.passed:
            with self._db() as db:
                db.execute("INSERT OR REPLACE INTO machine_blocklist (machine_id, median_mbps, p10_mbps, reason) VALUES (?,?,?,?)",
                           (offer["machine_id"], result.median_mbps, result.p10_mbps, result.reason))
            await self._end(client, "speedtest_failed", destroy=True)
            return False
        if speedtest_only:
            await self._end(client, "speedtest_only", destroy=True)
            self.phase = "done"
            self.message = f"speed test passed ({result.median_mbps} Mb/s); instance destroyed as requested"
            return True
        self.active.last_activity = time.monotonic()
        self.phase = "ready"
        with self._db() as db:
            db.execute("UPDATE rentals SET status='ready', dph_total=? WHERE id=?", (self.active.rate, self.active.rental_id))
        return True

    async def _wait_running(self, client: VastClient, iid: int) -> dict[str, Any] | None:
        deadline = time.monotonic() + 600 * self._scale
        while time.monotonic() < deadline:
            inst = await client.get_instance(iid)
            status = (inst or {}).get("actual_status")
            if status == "running" and inst and inst.get("ssh_host"):
                self._log("instance is running")
                return inst
            if inst is None or status in DEAD_STATES:
                self._log(f"instance entered state {status!r}; it will not start")
                return None
            await asyncio.sleep(5 * self._scale)
        self._log("instance did not reach running within 10 minutes")
        return None

    async def _wait_ssh(self, remote: Remote) -> bool:
        for _ in range(24):
            rc, _out = await remote.run("echo ok", timeout=15)
            if rc == 0:
                self._log("SSH is reachable")
                return True
            await asyncio.sleep(5)
        self._log("SSH never became reachable")
        return False

    async def _start_watchdog(self) -> None:
        assert self.active and self.active.remote
        mins = self.cfg.lifecycle.heartbeat_timeout_minutes
        await self.active.remote.run(
            f"touch /tmp/midsentence_heartbeat; nohup bash {REMOTE_DIR}/watchdog.sh {mins:g} "
            f">/var/log/midsentence_watchdog.log 2>&1 </dev/null & sleep 1; true")
        _rc, out = await self.active.remote.run("tail -n 1 /var/log/midsentence_watchdog.log")
        self.active.watchdog = "simulated" if self.dry_run else (out.strip() or "no output")
        self._log(f"watchdog: {self.active.watchdog}")

    async def _speedtest(self, remote: Remote) -> SpeedResult:
        st, repo = self.cfg.speedtest, self.cfg.sophon.model_repo
        samples: list[float] = []
        cmd = f"python3 {REMOTE_DIR}/speedtest.py --repo {repo} --streams {st.parallel_streams} --duration {st.duration_s}"
        async for line in remote.stream(cmd):
            try:
                msg = json.loads(line)
            except ValueError:
                self._log(f"speedtest: {line[:160]}")
                continue
            if "bytes" in msg:
                samples.append(float(msg["bytes"]))
                if self.active:
                    self.active.downloaded_bytes += int(msg["bytes"])
                    self.active.speed = {"live_mbps": round(msg["bytes"] * 8 / 1e6, 1), "t": msg["t"], "of": st.duration_s}
            elif "error" in msg or "warn" in msg:
                self._log(f"speedtest: {msg}")
        return evaluate_samples(samples, st)

    # ---- ending ---------------------------------------------------------------------------------

    async def _end(self, client: VastClient, reason: str, *, destroy: bool) -> None:
        """Destroy (or stop) the active instance, confirm it, and book the cost."""
        a = self.active
        if a is None:
            return
        self.phase = "destroying"
        cost = a.cost(self.cfg.vast.disk_gb)
        status = "destroyed"
        if destroy:
            for _ in range(5):
                try:
                    await client.destroy_instance(a.instance_id)
                    if await client.get_instance(a.instance_id) is None:
                        break
                except VastError as e:
                    self._log(f"destroy error, retrying: {e}")
                await asyncio.sleep(3 * self._scale)
            else:
                status = "destroy_unconfirmed"
                self._log(f"WARNING: could not confirm instance {a.instance_id} is gone; check the Vast console")
        else:
            await client.set_state(a.instance_id, "stopped")
            status = "stopped"
        with self._db() as db:
            db.execute("UPDATE rentals SET status=?, end_reason=?, cost_usd=?, ended_at=? WHERE id=?",
                       (status, reason, cost["total"], _now(), a.rental_id))
        self.attempts.append({"machine_id": a.offer["machine_id"], "instance_id": a.instance_id, "outcome": reason,
                              "status": status, "minutes": round(a.hours() * 60, 2), "cost_usd": round(cost["total"], 4),
                              "speed": a.speed})
        self._log(f"instance {a.instance_id} {status} ({reason}); cost ${cost['total']:.4f}")
        self.active = None
        self.phase = "idle"

    async def shutdown(self, action: str, reason: str = "user") -> None:
        if self.active is None:
            return
        client = self._client()
        try:
            await self._end(client, reason, destroy=(action != "stop"))
        finally:
            await client.aclose()

    def touch_activity(self) -> None:
        """Called by Keep alive, by an active interview session and by incoming user audio."""
        if self.active:
            self.active.last_activity = time.monotonic()

    def idle_remaining_s(self) -> float | None:
        if self.active is None or self.phase != "ready":
            return None
        return self.cfg.lifecycle.idle_minutes * 60 - (time.monotonic() - self.active.last_activity)

    # ---- re-attach after a backend restart ------------------------------------------------------

    async def recover(self) -> None:
        """If the last rental was left ready and its instance is still running, adopt it again.

        Without this a backend restart would forget the rental, stop the heartbeat, and let the watchdog destroy it.
        """
        with self._db() as db:
            row = db.execute("SELECT * FROM rentals WHERE status='ready' AND ended_at IS NULL ORDER BY id DESC LIMIT 1").fetchone()
        if row is None:
            return
        client = self._client()
        try:
            inst = await client.get_instance(row["vast_instance_id"])
        except VastError as e:
            self._log(f"could not check instance {row['vast_instance_id']} at startup: {e}")
            return
        finally:
            await client.aclose()
        if inst is None or inst.get("actual_status") != "running":
            with self._db() as db:
                db.execute("UPDATE rentals SET status='lost', end_reason='not_running_at_startup', ended_at=? WHERE id=?",
                           (_now(), row["id"]))
            self._log(f"instance {row['vast_instance_id']} from the previous run is no longer running")
            return
        a = Active(rental_id=row["id"], instance_id=row["vast_instance_id"], offer=json.loads(row["offer_json"]),
                   rate=float(inst.get("dph_total") or row["dph_total"]), label=row["label"], speedtest_only=False)
        started = datetime.fromisoformat(row["created_at"].replace("Z", "+00:00"))
        a.created_mono = time.monotonic() - (datetime.now(timezone.utc) - started).total_seconds()
        a.created_at = row["created_at"]
        if self.dry_run:
            a.remote = FakeRemote(slow=False)
        else:
            key, _pub = ensure_keypair(self.cfg.paths.resolve(self.cfg.paths.data_dir) / "keys")
            a.remote = SshRemote(inst["ssh_host"], int(inst["ssh_port"]), key)
        a.watchdog = "re-attached after restart"
        self.active, self.phase = a, "ready"
        self._last["heartbeat"] = 0.0  # send a heartbeat on the first tick
        self._log(f"re-attached to instance {a.instance_id} ({a.hours() * 60:.0f} minutes old)")

    # ---- periodic safety nets -------------------------------------------------------------------

    def start_ticker(self) -> None:
        self._ticker = asyncio.create_task(self._tick_loop())

    async def _tick_loop(self) -> None:
        while True:
            await asyncio.sleep(1)
            try:
                await self._tick()
            except Exception:  # noqa: BLE001 - the safety loop must survive anything
                log.exception("tick failed")

    async def _tick(self) -> None:
        a, life, now = self.active, self.cfg.lifecycle, time.monotonic()
        if a is None and self.phase in ("idle", "failed", "preempted") and now - self._last.get("external", 0.0) >= 30:
            self._last["external"] = now
            await self._look_for_external()
        if a is None or self.phase not in ("ready", "speedtest", "waiting"):
            return
        if a.cost(self.cfg.vast.disk_gb)["total"] >= life.budget_cap_usd:
            self._log(f"budget cap ${life.budget_cap_usd:.2f} reached")
            self.message = "budget cap reached; instance destroyed"
            if self._task and not self._task.done():
                self._task.cancel()
            await self.shutdown("destroy", "budget_cap")
            return
        if self.phase != "ready" or a.remote is None:
            return
        if now - self._last["heartbeat"] >= 60 * self._scale:
            self._last["heartbeat"] = now
            await a.remote.run("touch /tmp/midsentence_heartbeat", timeout=15)
        if now - self._last["gpu"] >= 10:
            self._last["gpu"] = now
            rc, out = await a.remote.run("nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits", 15)
            if rc == 0 and out.strip():
                try:
                    util, used, total = (float(x) for x in out.strip().splitlines()[0].split(","))
                    a.gpu = {"util_pct": util, "vram_used_mb": used, "vram_total_mb": total}
                except ValueError:
                    pass
        if now - self._last["poll"] >= 20:
            self._last["poll"] = now
            client = self._client()
            try:
                inst = await client.get_instance(a.instance_id)
                status = (inst or {}).get("actual_status")
                bad = inst is None or status != "running"
                self._last["bad"] = self._last.get("bad", 0) + 1 if bad else 0
                if bad and self._last["bad"] < 2:
                    # Vast's API gives different answers seconds apart: one odd reading does not destroy a paid machine.
                    self._log(f"instance reads {status!r}; checking once more before treating it as lost")
                elif bad:
                    preempted = offer_logic.offer_type(a.offer) == "interruptible"
                    self._log(f"instance is {status!r}" + (" (outbid)" if preempted else ""))
                    await self._end(client, "preempted" if preempted else "instance_lost", destroy=True)
                    self.phase = "preempted" if preempted else "failed"
                    self.message = "the interviewer's connection dropped" if preempted else "the instance stopped unexpectedly"
                    return
            finally:
                await client.aclose()
        remaining = self.idle_remaining_s()
        if remaining is not None and remaining <= 0 and life.idle_action != "keep":
            self._log(f"idle for {life.idle_minutes:g} minutes; applying idle_action={life.idle_action}")
            self.message = f"idle timeout: instance {'stopped' if life.idle_action == 'stop' else 'destroyed'}"
            await self.shutdown(life.idle_action, "idle")

    # ---- a rental another program on this PC holds ----------------------------------------------

    async def _look_for_external(self) -> None:
        """A machine rented by another program on this PC (a test script, a second backend): shown, never managed.

        It has an open row in the rentals table but is not ours to send heartbeats to or to judge. The header shows it with
        a Destroy button so it is never hidden; the 'instances left running' warning leaves it out.
        """
        with self._db() as db:
            row = db.execute("SELECT * FROM rentals WHERE ended_at IS NULL AND vast_instance_id IS NOT NULL ORDER BY id DESC LIMIT 1").fetchone()
        if row is None:
            self.external = None
            return
        client = self._client()
        try:
            inst = await client.get_instance(row["vast_instance_id"])
        except VastError:
            return  # keep what we knew; one failed look proves nothing
        finally:
            await client.aclose()
        if inst is None or inst.get("actual_status") in DEAD_STATES:
            self.external = None
            return
        offer = json.loads(row["offer_json"] or "{}")
        self.external = {"instance_id": row["vast_instance_id"], "label": row["label"], "created_at": row["created_at"],
                         "rate": float(inst.get("dph_total") or row["dph_total"] or 0), "offer": offer,
                         "state": str(inst.get("actual_status") or "starting")}

    # ---- orphans --------------------------------------------------------------------------------

    async def orphans(self) -> list[dict[str, Any]]:
        """Instances this app created (by label) that are not the active rental. Never anything else."""
        client = self._client()
        try:
            mine = [i for i in await client.list_instances() if str(i.get("label") or "").startswith(self.cfg.vast.instance_label + "-")]
        finally:
            await client.aclose()
        shown = {self.active.instance_id if self.active else None, (self.external or {}).get("instance_id")}
        return [{k: i.get(k) for k in ("id", "label", "actual_status", "gpu_name", "dph_total", "start_date", "machine_id")}
                for i in mine if i.get("id") not in shown]

    async def _mine(self, instance_id: int) -> bool:
        client = self._client()
        try:
            return any(i.get("id") == instance_id and str(i.get("label") or "").startswith(self.cfg.vast.instance_label + "-")
                       for i in await client.list_instances())
        finally:
            await client.aclose()

    async def destroy_orphan(self, instance_id: int) -> None:
        if (self.active and self.active.instance_id == instance_id) or not await self._mine(instance_id):
            raise RentalRefused("that instance was not created by this app (label mismatch) or is the active rental")
        client = self._client()
        try:
            await client.destroy_instance(instance_id)
        finally:
            await client.aclose()
        with self._db() as db:
            db.execute("UPDATE rentals SET status='destroyed', end_reason='orphan_cleanup', ended_at=? WHERE vast_instance_id=?",
                       (_now(), instance_id))
        if (self.external or {}).get("instance_id") == instance_id:
            self.external = None

    # ---- status for the HUD ---------------------------------------------------------------------

    def status(self) -> dict[str, Any]:
        a, life = self.active, self.cfg.lifecycle
        out: dict[str, Any] = {"phase": self.phase, "message": self.message, "dry_run": self.dry_run,
                               "attempts": self.attempts, "logs": list(self.logs)[-80:], "rental": None}
        if a:
            cost = a.cost(self.cfg.vast.disk_gb)
            out["rental"] = {
                "instance_id": a.instance_id, "label": a.label, "gpu_name": a.offer.get("gpu_name"),
                "geolocation": a.offer.get("geolocation"), "type": offer_logic.offer_type(a.offer), "rate": a.rate,
                "elapsed_s": round(a.hours() * 3600, 1), "cost": {k: round(v, 4) for k, v in cost.items()},
                "projected_hour_usd": round(a.rate + self.cfg.vast.disk_gb * float(a.offer.get("storage_cost") or 0) / 730, 4),
                "budget_cap_usd": life.budget_cap_usd, "budget_remaining_usd": round(life.budget_cap_usd - cost["total"], 4),
                "download_usd_gb": a.offer.get("inet_down_cost"), "upload_usd_gb": a.offer.get("inet_up_cost"),
                "gpu": a.gpu, "speed": a.speed, "watchdog": a.watchdog, "idle_action": life.idle_action,
                "idle_remaining_s": None if (r := self.idle_remaining_s()) is None else round(r, 1),
            }
        elif self.external:
            x = self.external
            started = datetime.fromisoformat(x["created_at"].replace("Z", "+00:00"))
            elapsed = max(0.0, (datetime.now(timezone.utc) - started).total_seconds())
            spent = round(x["rate"] * elapsed / 3600, 4)
            out["rental"] = {
                "instance_id": x["instance_id"], "label": x["label"], "gpu_name": x["offer"].get("gpu_name"),
                "geolocation": x["offer"].get("geolocation"), "type": offer_logic.offer_type(x["offer"]) if x["offer"] else "on_demand",
                "rate": x["rate"], "elapsed_s": round(elapsed, 1), "cost": {"compute": spent, "download": 0.0, "storage": 0.0, "total": spent}, "projected_hour_usd": x["rate"],
                "budget_cap_usd": life.budget_cap_usd, "budget_remaining_usd": round(life.budget_cap_usd - spent, 4),
                "download_usd_gb": x["offer"].get("inet_down_cost"), "upload_usd_gb": x["offer"].get("inet_up_cost"),
                "gpu": None, "speed": None, "watchdog": None, "idle_action": life.idle_action, "idle_remaining_s": None,
                "external": True, "state": x["state"],
            }
        return out
