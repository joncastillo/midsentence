"""Writes cases for hosted/test/offers.test.mjs: real recorded offers, varied limits, and what the Python limit code says.

The hosted Worker has its own copy of the limits (hosted/src/offers.ts); the test there replays these cases.
Run after changing backend/midsentence/vast/offers.py:  uv run --project backend python scripts/export_offer_cases.py
"""
import json
import random
from pathlib import Path

from midsentence.config import load_config
from midsentence.vast import offers as L

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ["gpu_names", "min_gpu_ram_gb", "num_gpus", "pricing_mode", "max_dph_total", "bid_margin", "max_bid_dph", "max_storage_cost_gb_month",
          "max_download_cost_gb", "max_upload_cost_gb", "disk_gb", "min_reliability", "min_cuda", "min_host_inet_down_mbps", "preferred_regions",
          "verified_only", "planned_hours", "weights_gb"]


def main() -> None:
    rng = random.Random(11)
    base = load_config().vast
    offers = []
    for kind, tag in (("ondemand", "on_demand"), ("bid", "interruptible")):
        for o in json.loads((ROOT / "backend/tests/fixtures/vast" / f"offers_{kind}.json").read_text(encoding="utf-8"))["offers"]:
            offers.append({**o, "_type": tag})
    cases = []
    for n in range(40):
        cfg = base.model_copy(deep=True)
        cfg.pricing_mode = rng.choice(["on_demand", "interruptible"])
        cfg.max_dph_total = rng.choice([0.5, 0.9, 1.2, 3.0]); cfg.max_bid_dph = rng.choice([0.3, 0.6, 0.7])
        cfg.min_reliability = rng.choice([0.9, 0.94, 0.97, 0.995]); cfg.verified_only = rng.random() < 0.6
        cfg.max_download_cost_gb = rng.choice([0.001, 0.01, 0.05]); cfg.max_upload_cost_gb = rng.choice([0.004, 0.01, 0.05])
        cfg.max_storage_cost_gb_month = rng.choice([0.1, 0.3, 1.0]); cfg.disk_gb = rng.choice([100, 150, 600])
        cfg.min_host_inet_down_mbps = rng.choice([0, 500, 2000]); cfg.min_cuda = rng.choice([12.0, 13.0, 13.2])
        cfg.preferred_regions = rng.choice([[], [], ["US", "se"], ["JP", "AU", "DE"]]); cfg.planned_hours = rng.choice([0.5, 1.0, 3.0])
        cfg.weights_gb = rng.choice([42, 57]); cfg.gpu_names = rng.choice([base.gpu_names, base.gpu_names[:1]])
        picked = []
        for o in rng.sample(offers, 30):
            o = dict(o)
            for field in ("storage_cost", "inet_down_cost", "inet_up_cost", "reliability2", "disk_space", "cuda_max_good", "inet_down", "geolocode", "dph_total"):
                if rng.random() < 0.04: o[field] = None
            if rng.random() < 0.05: o["geolocode"] = rng.choice(["us", "SE", "xyz"])
            if rng.random() < 0.3: o["rentable"] = rng.choice([True, False])
            picked.append(o)
        block = {o["machine_id"] for o in picked if rng.random() < 0.1}
        cases.append({
            "limits": {k: getattr(cfg, k) for k in FIELDS}, "blocklist": sorted(block), "offers": picked,
            "rejections": [[r.limit for r in L.evaluate(o, cfg, block)] for o in picked],
            "cost": [None if L.hourly_rate(o) == float("inf") else round(L.estimated_session_cost(o, cfg), 9) for o in picked],
            "order": [L.offer_key(o) + "/" + str(o["machine_id"]) for o in L.rank(picked, cfg)],
            "annotated": [{k: v for k, v in L.annotate(o, cfg, block).items() if k in ("key", "type", "country", "eligible", "reliability")} for o in picked],
        })
    out = ROOT / "hosted" / "test" / "offer_cases.json"
    out.write_text(json.dumps(cases), encoding="utf-8")
    print(f"{len(cases)} limit sets x 30 offers -> {out} ({out.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
