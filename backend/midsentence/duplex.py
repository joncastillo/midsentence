"""Which full-duplex voice model a companion may run: the choice only (duplex_live.py starts it).

The owner's rule (2026-12-11): the size is an argument on the companion's command line, by default the largest the graphics
card can hold, and never above the ceiling set on the site (`companion.max_duplex` in the site's settings, which the
companion is told each time it registers).
"""

from __future__ import annotations

import subprocess

# Smallest first. `need_gb` is the graphics memory the model itself takes, from docs/REFERENCE.md: the 4B build fills a
# 24 GB card, the 4-bit 29B build is said to fit 32 GB (never run here), the full 29B build held 85 GB at --thinker-mem 0.78.
# `tight_gb` (user, 2026-12-22: "can all now fit to 4090"): what the 4B build needs with its thinker's share cut to one
# conversation (remote/duplex.sh, cards of 24 GB). From its own start-up log on the PC: thinker 8.67 GiB + 1.41 of cache,
# talker 4.80, code2wav 1.68 = 16.6 GiB reserved, against 6.4 measured for the face. Never run: only on a rented machine
# (`tight=True`), and hearing then runs on the processor (companion.py).
SIZES: dict[str, dict] = {
    "small": {"model": "adventists-ai/Sophon-Realtime-4B-Flash", "need_gb": 22, "tight_gb": 15.5},
    "mid": {"model": "adventists-ai/Sophon-Realtime-v2-29B-4bit", "need_gb": 30},
    "large": {"model": "adventists-ai/Sophon-Realtime-v2-29B", "need_gb": 85},
}
ORDER = ["none", *SIZES]          # none < small < mid < large
CHOICES = ["auto", *ORDER]
FACE_GB = 8                       # her face shares the card with the model


def gpu_total_gb() -> float | None:
    """The first graphics card's memory, or None where there is no NVIDIA card or driver."""
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=10, check=True).stdout
        return float(out.strip().splitlines()[0]) / 1024
    except (OSError, subprocess.SubprocessError, ValueError, IndexError):
        return None


def choose(wanted: str, total_gb: float | None, cap: str | None = None, with_face: bool = True, tight: bool = False) -> dict:
    """What to run and why. `wanted`: auto, none or a size. `cap`: the site's ceiling, None when the site has not said.
    `tight`: a size may also be taken in its tight setting (rented machines only)."""
    if wanted not in CHOICES:
        raise ValueError(f"duplex must be one of {', '.join(CHOICES)}")
    room = (total_gb or 0) - (FACE_GB if with_face else 0)
    fits = [name for name, s in SIZES.items() if s["need_gb"] <= room or (tight and s.get("tight_gb", 1e9) <= room)]
    largest = fits[-1] if fits else "none"
    if wanted == "auto":
        chosen, why = largest, f"the largest that fits this card ({total_gb:.0f} GB)" if total_gb else "no NVIDIA graphics card was found"
        if with_face and total_gb and chosen != "none":
            why += f", leaving {FACE_GB} GB for the face"
    elif wanted != "none" and wanted not in fits:
        chosen, why = "none", f"{wanted} does not fit this card ({total_gb:.0f} GB)" if total_gb else "no NVIDIA graphics card was found"
    else:
        chosen, why = wanted, "asked for on the command line"
    if cap in ORDER and ORDER.index(chosen) > ORDER.index(cap):
        chosen, why = cap, f"capped by the site's setting ({cap})"
    is_tight = chosen in SIZES and SIZES[chosen]["need_gb"] > room
    if is_tight:
        why += "; in its tight setting (one conversation, hearing on the processor)"
    return {"wanted": wanted, "chosen": chosen, "why": why, "cap": cap, "fits": largest, "tight": is_tight,
            "model": SIZES[chosen]["model"] if chosen in SIZES else None}


if __name__ == "__main__":
    # remote/companion.sh, before any of the app's packages are installed (standard library only):
    #   python duplex.py <wanted> <site ceiling>   ->   "<size> <card GB>"
    import sys
    gb = gpu_total_gb()
    pick = choose(sys.argv[1] if len(sys.argv) > 1 else "auto", gb, sys.argv[2] if len(sys.argv) > 2 else None, tight=True)
    print(pick["chosen"], round(gb or 0))
