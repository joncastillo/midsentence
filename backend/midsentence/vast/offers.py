"""Pure offer logic: hard-limit evaluation, cost estimate, ranking. No I/O, fully unit-tested.

Every code path that rents or keeps an instance alive goes through `evaluate` (see manager.assert_rentable).
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

from ..config import VastCfg

HOURS_PER_MONTH = 730


@dataclass(frozen=True)
class Rejection:
    limit: str       # config key that excluded the offer
    actual: Any
    allowed: Any

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def offer_type(offer: dict[str, Any]) -> str:
    # Vast reports is_bid=false on bid-search results too, and the same offer id appears in both searches at
    # different prices. The client tags every offer with the search it came from; that tag is the only truth.
    return "interruptible" if offer.get("_type") == "interruptible" else "on_demand"


def hourly_rate(offer: dict[str, Any]) -> float:
    """USD/hour we would pay. dph_total already reflects the search type (asking price, or minimum bid plus host fees)."""
    return float(offer.get("dph_total") or float("inf"))


def offer_key(offer: dict[str, Any]) -> str:
    return f"{offer_type(offer)}:{offer['id']}"


def reliability(offer: dict[str, Any]) -> float:
    return float(offer.get("reliability2") or offer.get("reliability") or 0.0)


BLOCKED_COUNTRIES = frozenset({"CN"})


def country(offer: dict[str, Any]) -> str:
    code = offer.get("geolocode")
    geo = str(offer.get("geolocation") or "")
    if isinstance(code, str) and len(code) == 2:
        return code.upper()
    return geo.rsplit(",", 1)[-1].strip().upper() if geo else ""


def evaluate(offer: dict[str, Any], cfg: VastCfg, blocklist: set[int] | frozenset[int] = frozenset()) -> list[Rejection]:
    """Return every limit this offer violates. Empty list means rentable under the current config."""
    out: list[Rejection] = []

    def need(ok: bool, limit: str, actual: Any, allowed: Any) -> None:
        if not ok:
            out.append(Rejection(limit, actual, allowed))

    # Vast lists machines that cannot be rented at the moment ("rentable": false); a create on one fails with
    # "no_such_ask". This, not only stale ids, was behind the failed rentals of 2026-12-10 and 12-11.
    need(offer.get("rentable", True) is not False, "rentable", offer.get("rentable"), True)
    rate = hourly_rate(offer)
    need(offer.get("gpu_name") in cfg.gpu_names, "gpu_names", offer.get("gpu_name"), cfg.gpu_names)
    # REST reports gpu_ram in MB; 96 GB cards report ~97-98k. Decimal GB keeps the check honest for 90.
    need((offer.get("gpu_ram") or 0) >= cfg.min_gpu_ram_gb * 1000, "min_gpu_ram_gb",
         round((offer.get("gpu_ram") or 0) / 1000, 1), cfg.min_gpu_ram_gb)
    need(offer.get("num_gpus") == cfg.num_gpus, "num_gpus", offer.get("num_gpus"), cfg.num_gpus)
    wanted = "interruptible" if cfg.pricing_mode == "interruptible" else "on_demand"
    need(offer_type(offer) == wanted, "pricing_mode", offer_type(offer), wanted)
    need(rate <= cfg.max_dph_total, "max_dph_total", rate, cfg.max_dph_total)
    if offer_type(offer) == "interruptible":
        need(rate <= cfg.max_bid_dph, "max_bid_dph", rate, cfg.max_bid_dph)
    sc = offer.get("storage_cost")
    need(sc is not None and sc <= cfg.max_storage_cost_gb_month, "max_storage_cost_gb_month", sc, cfg.max_storage_cost_gb_month)
    dc = offer.get("inet_down_cost")
    need(dc is not None and dc <= cfg.max_download_cost_gb, "max_download_cost_gb", dc, cfg.max_download_cost_gb)
    uc = offer.get("inet_up_cost")
    need(uc is not None and uc <= cfg.max_upload_cost_gb, "max_upload_cost_gb", uc, cfg.max_upload_cost_gb)
    need((offer.get("disk_space") or 0) >= cfg.disk_gb, "disk_gb", offer.get("disk_space"), cfg.disk_gb)
    need(reliability(offer) >= cfg.min_reliability, "min_reliability", round(reliability(offer), 4), cfg.min_reliability)
    need((offer.get("cuda_max_good") or 0) >= cfg.min_cuda, "min_cuda", offer.get("cuda_max_good"), cfg.min_cuda)
    need((offer.get("inet_down") or 0) >= cfg.min_host_inet_down_mbps, "min_host_inet_down_mbps",
         offer.get("inet_down"), cfg.min_host_inet_down_mbps)
    if cfg.preferred_regions:
        regions = [r.upper() for r in cfg.preferred_regions]
        need(country(offer) in regions, "preferred_regions", country(offer), regions)
    # Mainland China hosts cannot reach Hugging Face and reach GitHub only now and then (user, 2026-12-12: a Beijing
    # RTX 5090 sat on "installing" for 25 minutes, its git clone of the app timing out). Never rented, whatever the limits.
    need(country(offer) not in BLOCKED_COUNTRIES, "blocked_country", country(offer), "not " + ", ".join(sorted(BLOCKED_COUNTRIES)))
    if cfg.verified_only:
        need(offer.get("verification") == "verified", "verified_only", offer.get("verification"), "verified")
    if offer.get("machine_id") in blocklist:
        out.append(Rejection("blocklist", offer.get("machine_id"), "failed an earlier speed test"))
    return out


def estimated_session_cost(offer: dict[str, Any], cfg: VastCfg) -> float:
    """dph * hours + weights download + disk storage for the session, in USD."""
    rate = hourly_rate(offer)
    down = cfg.weights_gb * float(offer.get("inet_down_cost") or 0)
    storage = cfg.disk_gb * float(offer.get("storage_cost") or 0) / HOURS_PER_MONTH * cfg.planned_hours
    return rate * cfg.planned_hours + down + storage


def rank(offers: list[dict[str, Any]], cfg: VastCfg) -> list[dict[str, Any]]:
    """Cheapest estimated session first; ties broken by reliability, preferred-region order, then download speed."""
    regions = [r.upper() for r in cfg.preferred_regions]

    def region_rank(o: dict[str, Any]) -> int:
        c = country(o)
        return regions.index(c) if c in regions else len(regions)

    return sorted(offers, key=lambda o: (round(estimated_session_cost(o, cfg), 3), -reliability(o), region_rank(o),
                                         -(o.get("inet_down") or 0)))


def annotate(offer: dict[str, Any], cfg: VastCfg, blocklist: set[int] | frozenset[int] = frozenset()) -> dict[str, Any]:
    """Trimmed offer for the UI, with eligibility and cost attached."""
    rej = evaluate(offer, cfg, blocklist)
    keys = ("id", "machine_id", "host_id", "gpu_name", "gpu_ram", "num_gpus", "dph_total", "min_bid", "storage_cost",
            "inet_down_cost", "inet_up_cost", "inet_down", "inet_up", "cuda_max_good", "disk_space", "geolocation",
            "verification", "driver_version", "cpu_name", "cpu_cores_effective", "cpu_ram", "direct_port_count")
    out = {k: offer.get(k) for k in keys}
    out.update(key=offer_key(offer), type=offer_type(offer), rate=hourly_rate(offer), reliability=reliability(offer), country=country(offer),
               est_session_cost=round(estimated_session_cost(offer, cfg), 4), eligible=not rej,
               rejections=[r.as_dict() for r in rej])
    return out
