"""Speed-test verdict from per-second byte samples. Pure; the sampling itself runs on the instance."""

from __future__ import annotations

import statistics
from dataclasses import asdict, dataclass

from ..config import SpeedtestCfg


@dataclass(frozen=True)
class SpeedResult:
    passed: bool
    median_mbps: float
    p10_mbps: float
    samples: int
    reason: str

    def as_dict(self) -> dict:
        return asdict(self)


def percentile(values: list[float], pct: float) -> float:
    """Linear-interpolated percentile (pct in 0..100)."""
    if not values:
        return 0.0
    s = sorted(values)
    k = (len(s) - 1) * pct / 100
    lo = int(k)
    hi = min(lo + 1, len(s) - 1)
    return s[lo] + (s[hi] - s[lo]) * (k - lo)


def evaluate_samples(bytes_per_second: list[float], cfg: SpeedtestCfg) -> SpeedResult:
    """Drop the warm-up, then pass iff median >= min and p10 >= min / 2."""
    kept = bytes_per_second[cfg.warmup_s:]
    if len(kept) < 5:
        return SpeedResult(False, 0.0, 0.0, len(kept), f"only {len(kept)} samples after warm-up")
    mbps = [b * 8 / 1e6 for b in kept]
    med, p10 = statistics.median(mbps), percentile(mbps, 10)
    if med < cfg.min_sustained_mbps:
        reason = f"median {med:.0f} Mb/s is below {cfg.min_sustained_mbps:.0f}"
    elif p10 < cfg.min_sustained_mbps / 2:
        reason = f"10th percentile {p10:.0f} Mb/s is below {cfg.min_sustained_mbps / 2:.0f}"
    else:
        reason = "ok"
    return SpeedResult(reason == "ok", round(med, 1), round(p10, 1), len(kept), reason)
