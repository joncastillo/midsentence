"""The fit score, only for roles past the pre-score, a few per request so a scan costs a handful of model calls."""
from __future__ import annotations

import json
import re
from typing import Callable

INSTRUCTIONS = """You screen job listings for one candidate. For each numbered role, score the fit 0-100 against the resume
(languages and domains, seniority, location and work rights) and give one or two plain sentences: why it fits and the main gap.
Australian English, no em dashes or en dashes. Answer with one JSON object and nothing else:
{"results": [{"n": 1, "fit": 0, "reason": "..."}]}"""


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
            out[int(r["n"])] = (max(0, min(100, int(round(float(r["fit"]))))), str(r.get("reason", "")).replace("—", ",").replace("–", "-")[:600])
        except (KeyError, TypeError, ValueError):
            continue
    return out


def score(roles: list[dict], resume: str, context: str, ask: Callable[[str, str], str], batch: int = 8,
          log: Callable[[str], None] = lambda _m: None) -> int:
    """Fills role['fit'] and role['fit_reason'] in place. Returns how many model calls it made."""
    calls = 0
    for i in range(0, len(roles), batch):
        part = roles[i:i + batch]
        listing = "\n\n".join(f"Role {n + 1}: {r['title']} at {r['company']} ({r.get('location') or 'location not given'})\n"
                              f"{(r.get('description') or '(no description)')[:1500]}" for n, r in enumerate(part))
        prompt = f"Candidate's resume:\n{resume[:6000]}\n\n{'Candidate notes: ' + context[:1500] + chr(10) * 2 if context else ''}Roles:\n\n{listing}"
        try:
            got = parse(ask(INSTRUCTIONS, prompt))
            calls += 1
        except Exception as e:  # noqa: BLE001 - unscored roles keep their pre-score; the page shows them as not scored
            log(f"The model could not score roles {i + 1}-{i + len(part)}: {e}"[:200])
            continue
        for n, r in enumerate(part):
            if n + 1 in got:
                r["fit"], r["fit_reason"] = got[n + 1]
    return calls
