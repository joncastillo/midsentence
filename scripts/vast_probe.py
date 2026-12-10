"""Read-only Vast probe: discovers gpu_name strings and records offer responses as dry-run fixtures.

Costs nothing (search and list only). Never writes account data (user, keys) to disk.

    uv run --project backend python scripts/vast_probe.py
"""

from __future__ import annotations

import collections
import json
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from midsentence.config import Secrets  # noqa: E402

BASE = "https://console.vast.ai/api/v0"
FIX = Path(__file__).resolve().parents[1] / "backend" / "tests" / "fixtures" / "vast"


def main() -> int:
    key = Secrets().vast_api_key
    if not key:
        print("no Vast API key in environment")
        return 1
    c = httpx.Client(base_url=BASE, headers={"Authorization": f"Bearer {key.get_secret_value()}"}, timeout=30)
    FIX.mkdir(parents=True, exist_ok=True)

    for typ in ("ondemand", "bid"):
        # Wide net: every single-GPU offer with >= 90 GB VRAM, verified or not, so we see all name variants.
        body = {"type": typ, "limit": 500, "num_gpus": {"eq": 1}, "gpu_ram": {"gte": 90000},
                "verified": {"in": [True, False]}, "order": [["dph_total", "asc"]]}
        r = c.post("/bundles/", json=body)
        print(typ, "search ->", r.status_code)
        if r.status_code != 200:
            print(r.text[:400])
            continue
        offers = r.json().get("offers", [])
        if isinstance(offers, dict):
            offers = [offers]
        # Fixture: PRO 6000 offers plus a few others for the "wrong GPU" path; host addresses stripped.
        keep = [o for o in offers if "RTX PRO 6000" in (o.get("gpu_name") or "")]
        keep += [o for o in offers if "RTX PRO 6000" not in (o.get("gpu_name") or "")][:6]
        drop = ("public_ipaddr", "hostname", "webpage", "logo", "search", "instance", "bundled_results")
        slim = [{k: v for k, v in o.items() if k not in drop} for o in keep]
        (FIX / f"offers_{typ}.json").write_text(json.dumps({"offers": slim}, indent=0), encoding="utf-8")
        names = collections.Counter((o.get("gpu_name"), round((o.get("gpu_ram") or 0) / 1024)) for o in offers)
        print(f"  {len(offers)} offers; (gpu_name, GB) counts:")
        for (n, gb), k in names.most_common():
            sub = [o for o in offers if o.get("gpu_name") == n]
            print(f"    {n!r:28} {gb:4} GB x{k:3}  dph {min(o['dph_total'] for o in sub):.3f}..{max(o['dph_total'] for o in sub):.3f}"
                  f"  cuda {sorted({o.get('cuda_max_good') for o in sub})}")
        if offers:
            print("  offer keys:", sorted(offers[0].keys()))

    r = c.get("/instances/")
    print("instances ->", r.status_code, "count", len(r.json().get("instances", [])) if r.status_code == 200 else r.text[:200])
    r = c.get("/users/current/")
    if r.status_code == 200:
        u = r.json()
        print("user ok; credit", u.get("credit"), "balance", u.get("balance"), "keys:", sorted(u.keys())[:60])
    else:
        print("user ->", r.status_code, r.text[:200])
    r = c.get("/ssh/")
    print("ssh keys ->", r.status_code, (len(r.json()) if r.status_code == 200 and isinstance(r.json(), list) else r.text[:200]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
