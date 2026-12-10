"""Dry-run mode: recorded Vast responses plus a simulated instance and SSH host. Spends nothing.

Offers come from tests/fixtures/vast (recorded by scripts/vast_probe.py). The cheapest eligible machine is made
to fail the speed test so the destroy -> blocklist -> next-offer path is exercised every time.
"""

from __future__ import annotations

import asyncio
import json
import random
from collections.abc import AsyncIterator
from pathlib import Path

import httpx

FIXTURES = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "vast"


class DryRunState:
    def __init__(self) -> None:
        self.instances: dict[int, dict] = {}
        self.next_id = 9_000_001
        self.polls: dict[int, int] = {}
        self.slow_machines: set[int] = set()
        self.first_rental_done = False


def make_transport(state: DryRunState) -> httpx.MockTransport:
    def offers(kind: str) -> list[dict]:
        # The recording holds many machines Vast marked "rentable": false at that moment. The simulated market rents whatever it
        # lists, so they are all marked rentable here; the real exclusion is tested on its own (offers.evaluate).
        return [{**o, "rentable": True} for o in json.loads((FIXTURES / f"offers_{kind}.json").read_text(encoding="utf-8"))["offers"]]

    def handler(req: httpx.Request) -> httpx.Response:
        path, method = req.url.path.rstrip("/"), req.method
        if path == "/api/v0/bundles":
            body = json.loads(req.content)
            names = set(body.get("gpu_name", {}).get("in", []))
            return httpx.Response(200, json={"offers": [o for o in offers(body.get("type", "ondemand"))
                                                         if not names or o.get("gpu_name") in names]})
        if path.startswith("/api/v0/asks/") and method == "PUT":
            offer_id = int(path.rsplit("/", 1)[-1])
            body = json.loads(req.content)
            offer = next((o for k in ("ondemand", "bid") for o in offers(k) if o["id"] == offer_id), None)
            if offer is None:
                return httpx.Response(404, json={"success": False, "error": "invalid_args", "msg": "no_such_ask"})
            iid, state.next_id = state.next_id, state.next_id + 1
            if not state.first_rental_done:  # first machine rented in a dry run is the slow one
                state.slow_machines.add(offer["machine_id"])
                state.first_rental_done = True
            state.instances[iid] = {"id": iid, "label": body.get("label"), "actual_status": "loading",
                                    "intended_status": "running", "machine_id": offer["machine_id"],
                                    "ssh_host": "dry-run.invalid", "ssh_port": 22, "is_bid": "price" in body,
                                    "dph_total": body.get("price") or offer["dph_total"], "gpu_name": offer["gpu_name"]}
            return httpx.Response(200, json={"success": True, "new_contract": iid})
        if path.startswith("/api/v0/instances/"):
            iid = int(path.rsplit("/", 1)[-1])
            inst = state.instances.get(iid)
            if inst is None:
                return httpx.Response(404, json={"success": False, "error": "not_found"})
            if method == "GET":
                state.polls[iid] = state.polls.get(iid, 0) + 1
                if state.polls[iid] >= 2 and inst["actual_status"] == "loading":
                    inst["actual_status"] = "running"
                return httpx.Response(200, json={"instances": inst})
            if method == "DELETE":
                del state.instances[iid]
                return httpx.Response(200, json={"success": True})
            if method == "PUT":
                wanted = json.loads(req.content).get("state")
                inst["actual_status"] = "exited" if wanted == "stopped" else "running"
                return httpx.Response(200, json={"success": True})
        if path == "/api/v1/instances":
            return httpx.Response(200, json={"success": True, "instances": list(state.instances.values()), "next_token": None})
        if path == "/api/v0/ssh":
            return httpx.Response(200, json=[] if method == "GET" else {"success": True})
        if path == "/api/v0/users/current":
            return httpx.Response(200, json={"credit": 25.0})
        return httpx.Response(404, json={"success": False, "error": f"dry-run: unhandled {method} {path}"})

    return httpx.MockTransport(handler)


class FakeRemote:
    """Stands in for SSH. Speed-test samples are synthetic: ~120 Mb/s on slow machines, ~900 Mb/s otherwise."""

    def __init__(self, slow: bool):
        self.slow = slow

    async def run(self, cmd: str, timeout: float = 30) -> tuple[int, str]:
        if "nvidia-smi" in cmd:
            return 0, f"{random.randint(0, 6)}, {random.randint(400, 900)}, 97887\n"
        return 0, ""

    async def stream(self, cmd: str) -> AsyncIterator[str]:
        duration = int(cmd.split("--duration")[1].split()[0]) if "--duration" in cmd else 10
        base = 120e6 if self.slow else 900e6
        for t in range(duration):
            await asyncio.sleep(0.05)
            ramp = min(1.0, (t + 1) / 4)
            yield json.dumps({"t": t, "bytes": int(base / 8 * ramp * random.uniform(0.85, 1.1))})
        yield json.dumps({"done": True, "target": "dry-run"})

    async def upload(self, local: Path, remote_dir: str) -> None:
        return None
