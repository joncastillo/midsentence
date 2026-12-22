"""Check updates (user, 2026-12-22): what is new about a job's interviews since its research, or since the last check: who was
hired, offers and pay, rejections and what those people said, new interview accounts, company news. Two web searches read the
sites; this code, not the model, drops what is old, repeated or has no source. It sends the company, the title and the reports
already shown, never the research itself, which may hold the member's own notes."""
from __future__ import annotations

import calendar
import json
import re
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

from . import finder

SOURCES = (
    "Glassdoor Interviews, Glassdoor Salaries, Glassdoor Reviews, Glassdoor Community (Bowls), Fishbowl, Blind, Levels.fyi, Indeed company reviews, "
    "AmbitionBox",
    "Reddit, LinkedIn posts, LeetCode Discuss, 1point3acres, Whirlpool and other local forums, Medium and personal blogs, YouTube interview accounts, "
    "news sites and the employer's own careers and news pages",
)
KINDS = {"hired": "Hired", "offer": "Offers", "rejected": "Rejected", "interview": "New interview accounts", "salary": "Pay", "news": "Company news"}
LINE = re.compile(r"^[\s>*-]*@update\s*\|(.+)$", re.I)
COVERAGE = re.compile(r"^[\s>*-]*@coverage\s*\|(.+)$", re.I | re.M)
OVERLAP = 7   # days before "since" still looked at: sites and search engines show a post days after it was written
ITEMS, QUESTIONS = 60, 40
SAID = 200   # characters of a report that are remembered, and so compared


def when(text: str, today: date) -> tuple[str, date, date] | None:
    """A posted date as (text, first day, last day it can mean). None when there is none, or it is in the future."""
    m = re.search(r"\b(20\d\d)-(\d\d)(?:-(\d\d))?\b", text)
    if not m:
        return None
    try:
        first = date(int(m[1]), int(m[2]), int(m[3] or 1))
    except ValueError:
        return None
    last = first if m[3] else first.replace(day=calendar.monthrange(first.year, first.month)[1])
    return None if first > today + timedelta(days=1) else (m[0], first, last)


def address(url: str) -> str:
    """One page, however it is linked to."""
    return re.sub(r"^https?://(?:www\.|old\.|new\.)?", "", re.sub(r"[?#].*$", "", url.strip()), flags=re.I).rstrip("/").lower()


def words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9+#]+", text.lower()))


def alike(a: set[str], b: set[str]) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def said(items: list[dict]) -> list[str]:
    """The items as the lines the site remembers ("date | what | address")."""
    return [f"{i['date'] or 'unknown'} | {i['what'][:SAID]} | {i['url']}" for i in items]


def reports(text: str, today: date) -> list[dict]:
    """The @update lines of an answer. One without a source or a known kind is left out."""
    out = []
    for line in text.splitlines():
        m = LINE.match(line)
        parts = [" ".join(p.split()).strip("* ") for p in m.group(1).strip().strip("|").split("|")] if m else []
        if len(parts) < 6:
            continue
        kind, url = parts[0].lower(), re.search(r"https?://[^\s|)\]>]+", parts[-1])
        what, comment, role = " ".join(parts[2:-3]), parts[-3], parts[-2]
        if kind not in KINDS or not url or len(what) < 8:
            continue
        posted = when(parts[1], today)
        out.append({"kind": kind, "date": posted[0] if posted else "", "what": what[:700], "url": url.group(0)[:600], "role": "" if role.lower() in ("unknown", "none") else role[:200],
                    "comment": "" if re.fullmatch(r"(?:none|unknown|n/?a|-)?\.?", comment, re.I) else comment[:500]})
    return out


def fresh(found: list[dict], since: date, today: date, seen: list[str], urls: list[str]) -> list[dict]:
    """The items that are new, the latest first and those with no date last. A post dated before "since" but within the overlap
    counts only when its page is not already in the research, and so does one with no date."""
    known_pages = {address(u) for u in urls}
    before = [(words(s.split("|")[1]) if s.count("|") >= 2 else words(s), address(s.rsplit("|", 1)[-1]), s.split("|")[0].strip()) for s in seen]
    kept: list[dict] = []
    for i in found:
        posted, page, w = when(i["date"], today), address(i["url"]), words(i["what"][:SAID])
        if posted and posted[2] < since - timedelta(days=OVERLAP):
            continue
        if (not posted or posted[2] < since) and page in known_pages:
            continue
        others = [*before, *((words(k["what"][:SAID]), address(k["url"]), k["date"] or "unknown") for k in kept)]
        if any(alike(w, o) >= (0.3 if (p, d) == (page, i["date"] or "unknown") else 0.6) for o, p, d in others):
            continue
        kept.append(i)
    return sorted(kept, key=lambda i: i["date"] or "0", reverse=True)[:ITEMS]


def day(iso: str) -> str:
    """2026-12-20 as 20 Dec 2026, 2026-12 as Dec 2026."""
    d = date.fromisoformat(iso if len(iso) == 10 else iso + "-01")
    return (f"{d.day} " if len(iso) == 10 else "") + f"{calendar.month_abbr[d.month]} {d.year}"


def counted(n: int, one: str) -> str:
    return f"{n} {one}" + ("" if n == 1 else "s")


def section(items: list[dict], questions: list[tuple[str, str, str, str]], coverage: list[str], since: str, today: str) -> str:
    """The part added to the research, in the marks its PDF is drawn from."""
    out = [f"# Updates since {day(since)}", f"Checked on {day(today)}: {counted(len(items), 'new report')} and {counted(len(questions), 'new question')}."]
    for kind, title in KINDS.items():
        mine = [i for i in items if i["kind"] == kind]
        out += ["", f"## {title}"] if mine else []
        for i in mine:
            out.append(f"- {day(i['date']) if i['date'] else 'Date not shown'}: {i['what']}" + (f" ({i['role']})" if i["role"] else ""))
            out += [f"> Comment: {i['comment']}"] if i["comment"] else []
            out.append(i["url"])
    if questions:
        out += ["", "## New questions", *(f"@question | {k} | {q} | {w} | {s}" for k, q, w, s in questions)]
    if coverage:
        out += ["", "## Where updates were looked for", *(f"- {c}" for c in coverage)]
    return "\n".join(out)


def _texts(value: Any, most: int, size: int) -> list[str]:
    return [v[:size] for v in value if isinstance(v, str)][:most] if isinstance(value, list) else []


def check(payload: dict, ask: Callable[[str, str], str] | None, step: Callable[..., None], _log: Any) -> dict:
    """payload: company, title, model, since (YYYY-MM-DD), and what is known already: seen (lines from said), urls and
    questions (both from the research; used here only, not sent to the model)."""
    rules = (Path(__file__).resolve().parents[3] / "config" / "interview-updates.txt").read_text(encoding="utf-8-sig")
    started = datetime.now(timezone.utc)
    today, since = date.today(), date.fromisoformat(payload["since"])
    seen = _texts(payload.get("seen"), 80, 900)
    job = {**{k: payload[k] for k in ("company", "title")}, "since": (since - timedelta(days=OVERLAP)).isoformat(), "today": today.isoformat(), "already_reported": seen}
    answers = [""] * len(SOURCES)
    errors: list[Exception | None] = [None] * len(SOURCES)

    def one(i: int) -> None:
        prompt = json.dumps({**job, "sources": SOURCES[i]})
        try:
            answers[i] = (ask(rules, prompt) if ask else finder.ask_web(prompt, payload["model"], payload.get("_stop"), finder.RESEARCH_S, rules, **finder._metered(payload))).strip()
        except Exception as e:  # noqa: BLE001 - the other search still counts
            errors[i] = e

    threads = [threading.Thread(target=one, args=(i,), daemon=True) for i in range(len(SOURCES))]
    for t in threads:
        t.start()
    while any(t.is_alive() for t in threads):
        step(f"Checking for updates: {sum(not t.is_alive() for t in threads)} of {len(threads)} searches finished")
        for t in threads:
            t.join(0.3)
    if not any(answers):
        raise next((e for e in errors if e), None) or RuntimeError("The selected model returned nothing.")
    items = fresh([r for a in answers for r in reports(a, today)], since, today, seen, _texts(payload.get("urls"), 3000, 600))
    known = [words(q) for q in _texts(payload.get("questions"), 2000, 1200)]
    questions = [q for q in finder.distinct([q for a in answers for q in finder.reported(a)]) if not any(alike(words(q[1]), k) >= 0.85 for k in known)][:QUESTIONS]
    coverage = [": ".join(" ".join(p.split()) for p in m.group(1).split("|") if p.strip()) for a in answers for m in COVERAGE.finditer(a)]
    # An answer with none of the lines asked for (a refusal, an apology) is not a finished search: nothing was checked
    complete = all(any(LINE.match(x) or COVERAGE.match(x) for x in a.splitlines()) for a in answers)
    if not complete and not items and not questions and not coverage:
        raise RuntimeError("The searches gave no usable answer. Try again, or choose another model.")
    if not complete:
        coverage.append("One of the two searches did not finish, so some sites were not read.")
    return {"text": section(items, questions, coverage, since.isoformat(), today.isoformat()), "by": payload["model"],
            "updates": {"since": since.isoformat(), "checked": started.isoformat(timespec="seconds").replace("+00:00", "Z"), "complete": complete,
                        "items": items, "seen": said(items), "coverage": coverage,
                        "questions": [{"kind": k, "text": q, "where": w, "url": s} for k, q, w, s in questions]}}
