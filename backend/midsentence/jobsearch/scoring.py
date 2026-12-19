"""The fit score, only for roles past the pre-score, a few per request so a scan costs a handful of model calls."""
from __future__ import annotations

import json
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Callable

INSTRUCTIONS = """You screen job listings for one candidate. For each numbered role, score the fit 0-100 against the resume
(languages and domains, seniority, location and work rights) and give two short plain texts, kept apart: "match", one sentence on why it fits, and "gap", one sentence on the main gap
(what the role asks for that the resume does not show; "" when there is none).
Address the reader directly as "you" and "your". Never infer gender or use gendered third-person pronouns.
Describe missing evidence as a gap in what the resume shows, not a claim that the person lacks experience.
Australian English, no em dashes or en dashes. Answer with one JSON object and nothing else:
{"results": [{"n": 1, "fit": 0, "match": "...", "gap": "..."}]}"""


def fit_reason(raw: str) -> str:
    """Use the candidate as a neutral fallback if a writer ignores the direct-address instruction."""
    def neutral(m: re.Match) -> str:
        word = m[0].lower()
        possessive = word in ("his", "hers") or (word == "her" and bool(re.match(
            r"\s+(?!for\b|to\b|in\b|on\b|at\b|with\b|and\b|as\b|a\b|an\b|the\b)\w", raw[m.end():], re.I)))
        label = "the candidate" + ("'s" if possessive else "")
        return label.capitalize() if not raw[:m.start()].strip() or raw[:m.start()].rstrip()[-1] in ".!?" else label
    return re.sub(r"\b(?:he|she|him|her|his|hers)\b", neutral, raw, flags=re.I)[:600]


def parse(reply: str) -> dict[int, tuple[int, str]]:
    m = re.search(r"\{.*\}", reply or "", re.S)
    if not m:
        return {}
    try:
        data = json.loads(m.group(0))
    except ValueError:
        return {}
    out: dict[int, tuple[int, str]] = {}
    for r in data.get("results", []) if isinstance(data, dict) else []:
        try:
            tidy = lambda k: fit_reason(" ".join(str(r.get(k) or "").replace("—", ",").replace("–", "-").split()))  # noqa: E731
            # kept as one text, the gap after a line "Gap: " (the page shows the two apart); "reason" is the older single text
            why, gap = tidy("match") or tidy("reason"), tidy("gap")
            out[int(r["n"])] = (max(0, min(100, int(round(float(r["fit"]))))), (why + ("\nGap: " + gap if gap else ""))[:1000])
        except (KeyError, TypeError, ValueError):
            continue
    return out


def score(roles: list[dict], resume: str, context: str, ask: Callable[[str, str], str], batch: int = 8,
          log: Callable[[str], None] = lambda _m: None, workers: int = 1) -> int:
    """Fills role['fit'] and role['fit_reason'] in place. Returns how many model calls it made. `workers`: how many
    requests go to the model at once (user, 2026-12-19: more threads; an open model on one card takes one at a time)."""

    def one(i: int) -> int:
        part = roles[i:i + batch]
        listing = "\n\n".join(f"Role {n + 1}: {r['title']} at {r['company']} ({r.get('location') or 'location not given'})\n"
                              f"{(r.get('description') or '(no description)')[:8000]}" for n, r in enumerate(part))
        prompt = f"Candidate's resume:\n{resume[:6000]}\n\n{'Candidate notes: ' + context[:1500] + chr(10) * 2 if context else ''}Roles:\n\n{listing}"
        try:
            got = parse(ask(INSTRUCTIONS, prompt))
        except Exception as e:  # noqa: BLE001 - unscored roles keep their pre-score; the page shows them as not scored
            log(f"The model could not score roles {i + 1}-{i + len(part)}: {e}"[:200])
            return 0
        for n, r in enumerate(part):
            if n + 1 in got:
                r["fit"], r["fit_reason"] = got[n + 1]
        return 1

    starts = list(range(0, len(roles), batch))
    if workers > 1 and len(starts) > 1:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            return sum(pool.map(one, starts))
    return sum(one(i) for i in starts)
