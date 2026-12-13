"""How an answer was delivered: filler words, pace and pauses. Pure functions over timed words.

Scores are 1-5 like the content rubric so they can sit in the same average.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Any

SOUNDS = {"um", "umm", "uhm", "uh", "uhh", "er", "erm", "ah", "ahh", "eh", "hmm", "hm", "mm", "mhm"}
PHRASES = [("you", "know"), ("i", "mean"), ("sort", "of"), ("kind", "of"), ("so", "yeah"), ("or", "something")]
CRUTCHES = {"basically", "literally", "actually", "honestly", "obviously"}
LONG_PAUSE_S = 2.0
GOOD_WPM = (120, 170)
CADENCE_S = 5.0   # the pace line in the evaluation: words a minute in steps of this many seconds (user, 2026-12-13)


@dataclass
class Word:
    text: str
    start: float
    end: float


def _norm(text: str) -> str:
    return re.sub(r"[^a-z']", "", text.lower())


def analyse(words: list[Word], target_seconds: tuple[int, int] | None = None) -> dict[str, Any]:
    tokens = [_norm(w.text) for w in words]
    fillers: dict[str, int] = {}
    filler_at: list[int] = []   # the word each filler starts at, for its mark on the pace line

    def add(key: str) -> None:
        fillers[key] = fillers.get(key, 0) + 1
        filler_at.append(i)

    skip = -1
    for i, token in enumerate(tokens):
        if i <= skip or not token:
            continue
        if token in SOUNDS:
            add("um" if token.startswith("u") or token in {"er", "erm"} else "ah" if token.startswith(("a", "e")) else "hmm")
        elif i + 1 < len(tokens) and (token, tokens[i + 1]) in PHRASES:
            add(f"{token} {tokens[i + 1]}")
            skip = i + 1
        elif token in CRUTCHES:
            add(token)
        elif token == "like" and _is_filler_like(words, i):
            add("like")

    spoken = [w for w, t in zip(words, tokens) if t]
    duration = (spoken[-1].end - spoken[0].start) if spoken else 0.0
    pauses = [round(b.start - a.end, 2) for a, b in zip(spoken, spoken[1:]) if b.start - a.end >= LONG_PAUSE_S]
    minutes = max(duration, 1.0) / 60.0
    filler_total = sum(fillers.values())
    result: dict[str, Any] = {
        "words": len(spoken),
        "seconds": round(duration, 1),
        "words_per_minute": round(len(spoken) / minutes) if spoken else 0,
        "fillers": dict(sorted(fillers.items(), key=lambda kv: -kv[1])),
        "filler_total": filler_total,
        "fillers_per_minute": round(filler_total / minutes, 1) if spoken else 0.0,
        "long_pauses": len(pauses),
        "longest_pause_seconds": max(pauses, default=0.0),
        "start_delay_seconds": round(spoken[0].start, 1) if spoken else 0.0,
        "length": _length_verdict(duration, target_seconds),
        **_cadence(words, spoken, duration, filler_at),
    }
    result["score"] = score(result)
    result["notes"] = notes(result, target_seconds)
    return result


def _cadence(words: list[Word], spoken: list[Word], duration: float, filler_at: list[int]) -> dict[str, list]:
    """Words a minute in CADENCE_S steps from the first word (the last step counts at least half a step), and when each
    filler came, in seconds from the first word."""
    if not spoken:
        return {"cadence": [], "filler_times": []}
    t0 = spoken[0].start
    n = max(1, math.ceil(duration / CADENCE_S))
    counts = [0] * n
    for w in spoken:
        counts[min(n - 1, max(0, math.floor((w.start - t0) / CADENCE_S)))] += 1
    span = [CADENCE_S] * (n - 1) + [max(duration - CADENCE_S * (n - 1), CADENCE_S / 2)]
    return {"cadence": [round(c * 60 / d) for c, d in zip(counts, span)], "filler_times": [round(words[i].start - t0, 1) for i in filler_at]}


def _is_filler_like(words: list[Word], i: int) -> bool:
    """'like' as a filler is usually set off by commas or pauses; 'I like', 'looks like', 'like a' usually is not."""
    raw = words[i].text.strip()
    before = words[i - 1].text.strip() if i else ""
    set_off = raw.endswith(",") or before.endswith(",")
    paused = (i > 0 and words[i].start - words[i - 1].end > 0.25) or (i + 1 < len(words) and words[i + 1].start - words[i].end > 0.25)
    return set_off or (paused and _norm(before) not in {"i", "would", "looks", "feels", "seems", "felt", "looked", "you", "we", "they"})


def _length_verdict(seconds: float, target: tuple[int, int] | None) -> str:
    if not target or seconds == 0:
        return "ok"
    return "short" if seconds < target[0] * 0.75 else "long" if seconds > target[1] * 1.25 else "ok"


def score(d: dict[str, Any]) -> int:
    if d["words"] < 8:
        return 1
    value = 5.0
    rate = d["fillers_per_minute"]
    value -= 0 if rate <= 2 else 1 if rate <= 5 else 2 if rate <= 9 else 3
    wpm = d["words_per_minute"]
    if wpm < GOOD_WPM[0] - 25 or wpm > GOOD_WPM[1] + 30:
        value -= 1
    elif wpm < GOOD_WPM[0] or wpm > GOOD_WPM[1]:
        value -= 0.5
    if d["long_pauses"] >= 3 or d["longest_pause_seconds"] >= 5:
        value -= 1
    elif d["long_pauses"] >= 1:
        value -= 0.5
    if d["length"] != "ok":
        value -= 0.5
    return max(1, min(5, round(value)))


def notes(d: dict[str, Any], target: tuple[int, int] | None) -> list[str]:
    out: list[str] = []
    if d["filler_total"]:
        top = ", ".join(f'"{k}" x{v}' for k, v in list(d["fillers"].items())[:3])
        out.append(f"{d['filler_total']} filler words ({top}). A silent pause sounds more confident than a filler.")
    else:
        out.append("No filler words. That sounds composed.")
    wpm = d["words_per_minute"]
    if wpm and wpm < GOOD_WPM[0]:
        out.append(f"Pace was {wpm} words a minute, a little slow. Aim for {GOOD_WPM[0]}-{GOOD_WPM[1]}.")
    elif wpm > GOOD_WPM[1]:
        out.append(f"Pace was {wpm} words a minute, a little fast. Aim for {GOOD_WPM[0]}-{GOOD_WPM[1]} and breathe between points.")
    if d["long_pauses"]:
        out.append(f"{d['long_pauses']} long pause(s), the longest {d['longest_pause_seconds']:.0f} seconds.")
    if target and d["length"] == "short":
        out.append(f"The answer ran {d['seconds']:.0f} seconds; {target[0]}-{target[1]} gives you room for specifics.")
    elif target and d["length"] == "long":
        out.append(f"The answer ran {d['seconds']:.0f} seconds; try to land it within {target[1]}.")
    return out


def presence_score(face: dict[str, Any] | None) -> tuple[int, list[str]] | None:
    """Camera summary (computed in the browser) -> a 1-5 score. None when the camera was off."""
    if not face or not face.get("framesAnalysed"):
        return None
    eye = float(face.get("eyeContactPct", 0))
    value = 5 if eye >= 80 else 4 if eye >= 65 else 3 if eye >= 50 else 2 if eye >= 35 else 1
    if float(face.get("longestGazeAwaySeconds", 0)) >= 5 and value > 1:
        value -= 1
    if float(face.get("expressiveness", 0.5)) < 0.12 and value > 1:
        value -= 1
    found = [str(n) for n in face.get("notes", [])][:3]
    if not found:
        found = [f"You looked at the camera {eye:.0f}% of the time."]
    return value, found
