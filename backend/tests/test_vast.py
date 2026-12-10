import asyncio
import json
from pathlib import Path

import pytest

from midsentence.config import Secrets, load_config
from midsentence.store.db import connect, init_db
from midsentence.vast import offers as ol
from midsentence.vast.manager import RentalManager, RentalRefused
from midsentence.vast.speedtest import evaluate_samples, percentile

FIX = Path(__file__).parent / "fixtures" / "vast"
NO_LOCAL = Path(__file__).parent / "no-local.yaml"


@pytest.fixture
def cfg():
    return load_config(local_path=NO_LOCAL)


def good_offer(**over):
    o = {"id": 1, "machine_id": 10, "gpu_name": "RTX PRO 6000 WS", "gpu_ram": 97887, "num_gpus": 1, "_type": "on_demand",
         "dph_total": 0.90, "min_bid": 0.30, "storage_cost": 0.15, "inet_down_cost": 0.005, "inet_up_cost": 0.005,
         "disk_space": 400, "reliability2": 0.995, "cuda_max_good": 13.2, "inet_down": 900, "inet_up": 800,
         "geolocation": "Texas, US", "verification": "verified"}
    o.update(over)
    return o


# ---- limits -------------------------------------------------------------------------------------

def test_good_offer_passes(cfg):
    assert ol.evaluate(good_offer(), cfg.vast) == []


@pytest.mark.parametrize("over,limit", [
    ({"dph_total": 1.21}, "max_dph_total"),
    ({"storage_cost": 0.31}, "max_storage_cost_gb_month"),
    ({"inet_down_cost": 0.02}, "max_download_cost_gb"),
    ({"inet_up_cost": 0.02}, "max_upload_cost_gb"),
    ({"inet_down_cost": None}, "max_download_cost_gb"),   # unknown price is never assumed free
    ({"disk_space": 100}, "disk_gb"),
    ({"reliability2": 0.96}, "min_reliability"),
    ({"cuda_max_good": 12.8}, "min_cuda"),
    ({"inet_down": 300}, "min_host_inet_down_mbps"),
    ({"verification": "unverified"}, "verified_only"),
    ({"gpu_name": "RTX 6000Ada", "gpu_ram": 49140}, "gpu_names"),
    ({"gpu_name": "RTX 6000Ada", "gpu_ram": 49140}, "min_gpu_ram_gb"),
    ({"gpu_name": "GB10"}, "gpu_names"),
    ({"num_gpus": 2}, "num_gpus"),
    ({"_type": "interruptible"}, "pricing_mode"),
    ({"is_bid": True}, None),                              # Vast's is_bid flag is ignored on purpose
])
def test_each_limit_excludes(cfg, over, limit):
    got = {r.limit for r in ol.evaluate(good_offer(**over), cfg.vast)}
    assert (limit in got) if limit else not got


def test_exactly_at_cap_is_allowed(cfg):
    assert ol.evaluate(good_offer(dph_total=cfg.vast.max_dph_total), cfg.vast) == []


def test_bid_uses_min_bid_and_bid_cap(cfg):
    v = cfg.vast.model_copy(update={"pricing_mode": "interruptible"})
    assert ol.evaluate(good_offer(_type="interruptible", dph_total=0.59), v) == []
    assert "max_bid_dph" in {r.limit for r in ol.evaluate(good_offer(_type="interruptible", dph_total=0.61), v)}


def test_blocklist_and_regions(cfg):
    assert [r.limit for r in ol.evaluate(good_offer(), cfg.vast, {10})] == ["blocklist"]
    v = cfg.vast.model_copy(update={"preferred_regions": ["AU", "SG"]})
    assert [r.limit for r in ol.evaluate(good_offer(), v)] == ["preferred_regions"]
    assert ol.evaluate(good_offer(geolocation="Sydney, AU"), v) == []


# ---- cost maths ---------------------------------------------------------------------------------

def test_estimated_session_cost_formula(cfg):
    v = cfg.vast.model_copy(update={"planned_hours": 2.0, "weights_gb": 42, "disk_gb": 150})
    o = good_offer(dph_total=1.0, inet_down_cost=0.01, storage_cost=0.20)
    assert ol.estimated_session_cost(o, v) == pytest.approx(1.0 * 2 + 42 * 0.01 + 150 * 0.20 / 730 * 2)


def test_rank_cheapest_then_reliability(cfg):
    a, b, c = good_offer(id=1, dph_total=1.0), good_offer(id=2, dph_total=0.8), good_offer(id=3, dph_total=0.8, reliability2=0.999)
    assert [o["id"] for o in ol.rank([a, b, c], cfg.vast)] == [3, 2, 1]


def test_recorded_offers_annotate(cfg):
    offers = json.loads((FIX / "offers_ondemand.json").read_text(encoding="utf-8"))["offers"]
    assert len(offers) > 20
    for o in offers:
        assert o.get("is_bid") is False                          # recorded fact: the flag carries no information
        a = ol.annotate({**o, "_type": "on_demand"}, cfg.vast)
        assert a["eligible"] == (not a["rejections"])
        if a["eligible"]:
            assert a["rate"] <= cfg.vast.max_dph_total and a["gpu_name"] in cfg.vast.gpu_names


# ---- speed test verdict -------------------------------------------------------------------------

def mbps(*vals):
    return [v * 1e6 / 8 for v in vals]


def test_percentile():
    assert percentile([1, 2, 3, 4, 5], 50) == 3
    assert percentile([10, 20], 10) == pytest.approx(11)


def test_speed_pass_and_warmup_discarded(cfg):
    r = evaluate_samples(mbps(*([5] * 5 + [600] * 40)), cfg.speedtest)   # slow warm-up must not count
    assert r.passed and r.median_mbps == 600 and r.samples == 40


def test_speed_fail_on_median(cfg):
    r = evaluate_samples(mbps(*([900] * 5 + [350] * 40)), cfg.speedtest)  # fast warm-up must not rescue it
    assert not r.passed and "median" in r.reason


def test_speed_fail_on_unstable_p10(cfg):
    r = evaluate_samples(mbps(*([500] * 5 + [500] * 30 + [50] * 10)), cfg.speedtest)
    assert not r.passed and "10th percentile" in r.reason


def test_speed_boundary_and_too_few(cfg):
    assert evaluate_samples(mbps(*([0] * 5 + [400] * 36 + [200] * 4)), cfg.speedtest).passed
    assert not evaluate_samples(mbps(1000, 1000, 1000), cfg.speedtest).passed


# ---- manager in dry-run -------------------------------------------------------------------------

@pytest.fixture
def manager(tmp_path, cfg, monkeypatch):
    monkeypatch.delenv("VAST_API_KEY", raising=False)
    monkeypatch.delenv("APIKEY_VAST_AI", raising=False)
    c = cfg.model_copy(deep=True)
    c.vast.dry_run = True
    c.paths.db_file = str(tmp_path / "t.db")
    init_db(tmp_path / "t.db")
    return RentalManager(lambda: c, Secrets(_env_file=None)), c


async def wait_until(pred, timeout=20):
    for _ in range(int(timeout / 0.05)):
        if pred():
            return
        await asyncio.sleep(0.05)
    raise AssertionError("timed out")


def test_dry_run_rental_fails_first_machine_then_passes(manager):
    m, c = manager

    async def go():
        data = await m.fetch_offers()
        assert data["dry_run"] and any(o["eligible"] for o in data["offers"])
        with pytest.raises(RentalRefused):                       # first rental needs explicit confirmation
            await m.start(None, speedtest_only=False, confirmed=False)
        await m.start(None, speedtest_only=False, confirmed=True)
        await wait_until(lambda: m.phase == "ready")
        assert [a["outcome"] for a in m.attempts] == ["speedtest_failed"]
        s = m.status()
        assert s["rental"]["cost"]["total"] >= 0 and s["rental"]["speed"]["passed"]
        with pytest.raises(RentalRefused):                       # one rental at a time
            await m.start(None, speedtest_only=False, confirmed=True)
        assert await m.orphans() == []                           # the active rental is not an orphan
        await m.shutdown("destroy")
        assert m.active is None and m._dry_state.instances == {}
    asyncio.run(go())
    db = connect(Path(c.paths.db_file).with_name("t.dryrun.db"))
    assert db.execute("SELECT COUNT(*) FROM machine_blocklist").fetchone()[0] == 1
    assert {r["status"] for r in db.execute("SELECT status FROM rentals")} == {"destroyed"}
    db.close()


def test_gate_refuses_offer_over_cap_even_if_requested(manager):
    m, c = manager

    async def go():
        data = await m.fetch_offers()
        bad = next(o for o in data["offers"] if not o["eligible"])
        with pytest.raises(RentalRefused, match="violates limits"):
            await m.start(bad["key"], speedtest_only=True, confirmed=True)
        assert m._dry_state.instances == {}
    asyncio.run(go())


def test_same_id_in_both_searches_stays_distinct(manager):
    m, c = manager

    async def go():
        data = await m.fetch_offers()
        keys = [o["key"] for o in data["offers"]]
        assert len(keys) == len(set(keys))
        ids = [o["id"] for o in data["offers"]]
        dup = next(i for i in ids if ids.count(i) == 2)
        od, bid = (next(o for o in data["offers"] if o["id"] == dup and o["type"] == t) for t in ("on_demand", "interruptible"))
        assert bid["rate"] < od["rate"]
        assert "pricing_mode" in {r["limit"] for r in bid["rejections"]}   # default mode is on_demand
    asyncio.run(go())


def test_budget_cap_destroys(manager):
    m, c = manager

    async def go():
        await m.start(None, speedtest_only=False, confirmed=True)
        await wait_until(lambda: m.phase == "ready")
        m.active.created_mono -= 3600 * 100                      # pretend 100 hours have passed
        await m._tick()
        assert m.active is None and "budget cap" in m.message and m._dry_state.instances == {}
    asyncio.run(go())


def test_idle_timeout_applies_action_and_keepalive_resets(manager):
    m, c = manager

    async def go():
        await m.start(None, speedtest_only=False, confirmed=True)
        await wait_until(lambda: m.phase == "ready")
        m.active.last_activity -= c.lifecycle.idle_minutes * 60 - 90
        assert 0 < m.idle_remaining_s() <= 120                   # inside the 2-minute banner window
        m.touch_activity()
        assert m.idle_remaining_s() > 120
        m.active.last_activity -= c.lifecycle.idle_minutes * 60 + 1
        await m._tick()
        assert m.active is None and "idle" in m.message
    asyncio.run(go())


def test_orphans_only_match_our_label(manager):
    m, c = manager

    async def go():
        m._dry_state.instances[1] = {"id": 1, "label": "midsentence-deadbeef", "actual_status": "running"}
        m._dry_state.instances[2] = {"id": 2, "label": "someone-elses-training-run", "actual_status": "running"}
        m._dry_state.instances[3] = {"id": 3, "label": None, "actual_status": "running"}
        m._dry_state.instances[4] = {"id": 4, "label": "midsentenceX", "actual_status": "running"}
        assert [o["id"] for o in await m.orphans()] == [1]
        with pytest.raises(RentalRefused):
            await m.destroy_orphan(2)
        await m.destroy_orphan(1)
        assert set(m._dry_state.instances) == {2, 3, 4}
    asyncio.run(go())


def test_restart_reattaches_to_ready_rental(manager):
    m, c = manager

    async def go():
        await m.start(None, speedtest_only=False, confirmed=True)
        await wait_until(lambda: m.phase == "ready")
        iid = m.active.instance_id
        m2 = RentalManager(lambda: c, Secrets(_env_file=None))   # a fresh backend process
        m2._dry_state = m._dry_state                             # same simulated Vast account
        await m2.recover()
        assert m2.phase == "ready" and m2.active.instance_id == iid and m2.active.remote is not None
        assert m2.status()["rental"]["elapsed_s"] >= 0
        assert await m2.orphans() == []
        await m2.shutdown("destroy")
        m3 = RentalManager(lambda: c, Secrets(_env_file=None))
        m3._dry_state = m._dry_state
        await m3.recover()
        assert m3.active is None                                  # an ended rental is not adopted
    asyncio.run(go())


def test_stale_offer_id_is_replaced_by_the_machines_current_offer(manager):
    """Offer ids expire within minutes. The rental must use the id Vast lists now, found by machine, not the cached one."""
    m, _ = manager
    created: list[int] = []

    async def go():
        await m.fetch_offers()
        client_cls = type(m._client())
        real_create = client_cls.create_instance

        async def spy(self, offer_id, **kw):
            created.append(offer_id)
            return await real_create(self, offer_id, **kw)

        client_cls.create_instance = spy
        try:
            stale = {k: {**o, "id": o["id"] + 9_000_000} for k, o in m._raw_offers.items()}   # what a long-open page holds
            live_ids = {o["id"] for o in m._raw_offers.values()}
            m._raw_offers = stale
            await m.start(None, speedtest_only=True, confirmed=True)
            await wait_until(lambda: m.phase in ("done", "failed", "ready"))
        finally:
            client_cls.create_instance = real_create
        assert created and set(created) <= live_ids
    asyncio.run(go())


def test_a_machine_that_left_the_market_is_skipped_at_no_cost(manager):
    m, _ = manager

    async def go():
        await m.fetch_offers()
        gone = {**next(iter(m._raw_offers.values())), "machine_id": 987654321}
        assert await m._fresh(gone) is None
    asyncio.run(go())


def test_a_machine_vast_marks_not_rentable_is_excluded(cfg):
    assert [r.limit for r in ol.evaluate(good_offer(rentable=False), cfg.vast)] == ["rentable"]


def test_a_machine_rented_by_another_program_is_shown_and_not_called_left_running(manager):
    """A test script or a second backend on this PC rented it: the header shows it, the warning leaves it out."""
    m, _c = manager

    async def go():
        await m.fetch_offers()
        offer = next(iter(m._raw_offers.values()))
        client = m._client()
        made = await client.create_instance(offer["id"], image="x", disk_gb=10, label="midsentence-other")
        await client.aclose()
        with m._db() as db:
            db.execute("INSERT INTO rentals (vast_instance_id, label, pricing_mode, offer_json, dph_total, status, created_at) VALUES (?,?,?,?,?,?,?)",
                       (made, "midsentence-other", "on_demand", json.dumps(offer), 0.5, "creating", "2026-12-01T00:00:00Z"))
        assert [o["id"] for o in await m.orphans()] == [made]
        await m._look_for_external()
        r = m.status()["rental"]
        assert r["external"] is True and r["instance_id"] == made and r["cost"]["total"] > 0
        assert await m.orphans() == []
        await m.destroy_orphan(made)
        assert m.status()["rental"] is None

    asyncio.run(go())