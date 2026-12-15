"""One scan, as a background job: feeds, boards and careers sites in code, then the model for the shortlist only."""
from __future__ import annotations

import secrets
import threading
import time
from datetime import date
from typing import Any, Callable

import json

from ..config import REPO_ROOT
from . import boards, browser, chrome_agent, rules, scoring, sites
from .feeds import Feeds

Ask = Callable[[str, str], str]
DEFAULT_KEYWORDS = ["software engineer", "senior software engineer", "c++ developer", "java developer", "python developer", "embedded software engineer"]


def run(payload: dict, ask: Ask | None, progress: Callable[[str], None], log: Callable[[str], None]) -> dict:
    s = rules.Search.of(payload.get("search"))
    src = {k: bool(v) for k, v in (payload.get("sources") or {}).items()}
    want = lambda k: src.get(k, True)  # noqa: E731 - every source unless the page turned it off
    keywords = [k for k in (payload.get("keywords") or DEFAULT_KEYWORDS) if isinstance(k, str) and k.strip()][:10]
    companies: list[dict] = [c for c in payload.get("companies") or [] if isinstance(c, dict) and c.get("name")]
    resume, context = str(payload.get("resume") or ""), str(payload.get("context") or "")
    known = set(payload.get("known") or [])
    today = date.today()
    keep_tl = lambda t, loc: rules.title_ok(t, s) and rules.place_ok(loc, s)  # noqa: E731
    keep = lambda t, loc, co: keep_tl(t, loc) and rules.employer_ok(co, s)  # noqa: E731
    feeds = Feeds()
    found: list[dict] = []
    updates: dict[str, dict] = {}
    stats: dict[str, Any] = {}

    def update(c: dict, **fields: Any) -> None:
        u = updates.setdefault(c["slug"], {k: c.get(k) for k in ("slug", "name", "sector", "size", "sydney", "remote", "careers_url", "ats", "ats_slug", "site_how", "notes")})
        u.update(fields)

    if want("feeds"):
        progress("Reading job feeds")
        roles, status = feeds.scan(companies, keep_tl, s.days, progress)
        found += roles
        ok = [x for x in status if x["ok"]]
        for c in companies:
            if any(x["slug"] == c["slug"] for x in ok):
                update(c, last_checked=today.isoformat())
        stats["feeds"] = {"companies": len(status), "answered": len(ok), "roles": len(roles)}
        log(f"Job feeds: {len(ok)} of {len(status)} companies answered, {len(roles)} roles passed the rules")

    area = str(payload.get("area") or "").strip()
    seek_area = ("" if area.lower().startswith("all ") else "All ") + area.replace(",", " ") if area else str(payload.get("seek_where") or "All Sydney NSW")
    linkedin_area = area or str(payload.get("linkedin_where") or "Sydney, New South Wales, Australia")

    my_chrome = bool(payload.get("my_chrome"))  # their own Chrome reads every site that needs a browser: none is opened here
    use_browser = not my_chrome and any(want(k) for k in ("seek", "linkedin", "iworkfornsw", "apsjobs", "sites"))
    missing = browser.available() if use_browser else None
    if use_browser and missing:
        log(missing + " Boards and careers sites were skipped.")
    elif use_browser:
        name = str(payload.get("profile") or "Default")
        browser.create(name)
        if not browser.lock(name).acquire(timeout=5):
            log(f"The Chrome profile {name} is in use (a sign-in window or another scan): boards and careers sites were skipped.")
        else:
            b = browser.Browser(name, headless=bool(payload.get("headless", True)))
            try:
                page = b.page()
                for key, label, fn in [
                    ("seek", "SEEK", lambda: boards.seek(page, keywords, seek_area, s.days, keep, log)),
                    ("linkedin", "LinkedIn", lambda: boards.linkedin(b.open().request, keywords, linkedin_area, s.days, keep, log)),
                    ("iworkfornsw", "I Work for NSW", lambda: boards.iworkfornsw(page, ["software", "developer", "engineer"], keep, log)),
                    ("apsjobs", "APSJobs", lambda: boards.apsjobs(page, ["software", "developer", "engineer"], s.days, keep, log)),
                ]:
                    if want(key):
                        progress(f"Reading {label}")
                        try:
                            found += fn()
                        except Exception as e:  # noqa: BLE001 - one board failing must not stop the scan
                            log(f"{label} failed: {type(e).__name__}: {str(e)[:120]}")
                if want("sites"):
                    batch = sites.pick_batch(companies, int(payload.get("sites_per_scan") or 40), list(payload.get("first_sites") or []))
                    feeds_found = learned = 0
                    for i, c in enumerate(batch):
                        progress(f"Careers sites: {i + 1} of {len(batch)} ({c['name']})")
                        p = b.page()
                        try:
                            v = sites.visit(p, c, feeds.verify, ask if payload.get("learn", True) else None, log)
                        finally:
                            p.close()
                        fields: dict[str, Any] = {"site_checked": today.isoformat(), "notes": f"{today.isoformat()}: {v['note']}"}
                        if v["feed"]:
                            fields["ats"], fields["ats_slug"] = v["feed"]
                            feeds_found += 1
                            roles, _ = feeds.scan([{**c, "ats": v["feed"][0], "ats_slug": v["feed"][1]}], keep_tl, s.days)
                            found += roles
                        if v["recipe"] and v["recipe"] != sites.recipe_of(c.get("site_how") or ""):
                            fields["site_how"] = json.dumps(v["recipe"])
                            learned += 1
                        for r in v["roles"]:
                            card = r.get("card") or ""
                            if rules.title_ok(r["title"], s) and (rules.place_ok(card, s) or not card):
                                found.append(dict(company=c["name"], company_slug=c["slug"], title=r["title"], location="", url=r["href"], posted="",
                                                  description=card, source=f"{c['name']} careers site", direct=True))
                        update(c, **fields)
                    stats["sites"] = {"visited": len(batch), "feeds_found": feeds_found, "learned": learned}
                    log(f"Careers sites: {len(batch)} visited, {feeds_found} job feeds found, {learned} recipes learned")
            finally:
                b.close()
                browser.lock(name).release()

    if my_chrome:
        progress("Reading in your own Chrome (a Claude in Chrome tab group)")
        pages = [u for k, u in (("seek", "https://www.seek.com.au"), ("linkedin", "https://www.linkedin.com/jobs"),
                                ("iworkfornsw", "https://iworkfor.nsw.gov.au"), ("apsjobs", "https://www.apsjobs.gov.au")) if want(k)]
        if want("sites"):
            pages += [c["careers_url"] for c in companies if str(c.get("careers_url") or "").startswith("http")][:6]
        found += chrome_agent.scan(keywords, ", ".join(s.places) if getattr(s, "places", None) else "Sydney NSW", s.days, pages,
                                   str(payload.get("my_chrome_model") or "sonnet"), log, profile=str(payload.get("my_chrome_profile") or ""), stop=payload.get("_stop"))

    progress("Checking and scoring")
    terms = rules.terms_in(resume)
    unique: dict[str, dict] = {}
    for r in found:
        if not r.get("title") or not r.get("company") or not rules.employer_ok(r["company"], s) or not rules.fresh(r.get("posted") or "", today, s.days):
            continue
        k = rules.job_key(r.get("url") or "", r["company"], r["title"])
        if k in known:
            continue
        r["pre_score"] = rules.pre_score(terms, r["title"], r.get("description") or "")
        if k not in unique or (r.get("direct") and not unique[k].get("direct")):  # the employer's own copy wins
            unique[k] = r
    roles = sorted(unique.values(), key=lambda r: -r["pre_score"])
    min_pre, max_ai, min_fit = float(payload.get("min_pre") or 35), int(payload.get("max_ai") or 25), int(payload.get("min_fit") or 60)
    short = [r for r in roles if r["pre_score"] >= min_pre][:max_ai]
    calls = scoring.score(short, resume, context, ask, log=log) if ask and short else 0
    if calls:
        keep_roles = [r for r in short if (r.get("fit") or 0) >= min_fit]
    else:
        keep_roles = short  # no model: the pre-score decides, and the page shows them as not scored
    for r in keep_roles:
        r["direct"] = bool(r.get("direct"))
        if any(w in str(r.get("commitment") or "").lower() for w in ("contract", "temporary", "fixed")):
            r["employment_type"] = "contract"
    stats.update(found=len(found), new=len(unique), shortlisted=len(short), model_calls=calls, kept=len(keep_roles))
    log(f"{len(unique)} new roles passed the rules; {len(short)} shortlisted by the pre-score; {calls} model calls; {len(keep_roles)} kept")
    return {"jobs": keep_roles, "companies": list(updates.values()), "stats": stats}


class Stopped(Exception):
    """The person pressed Stop scanning."""


LAST = REPO_ROOT / "data" / "jobsearch" / "last_scan.json"


class Scans:
    """The companion's scans: one at a time. A finished one is kept (also on disk, so a restart keeps it) until a page
    collects it: the scan goes on whether or not a page is open."""

    def __init__(self) -> None:
        self.jobs: dict[str, dict] = {}
        self.stops: dict[str, threading.Event] = {}
        try:
            old = json.loads(LAST.read_text(encoding="utf-8"))
            if isinstance(old, dict) and old.get("id") and old.get("status") in ("done", "failed", "stopped"):
                self.jobs[old["id"]] = {k: v for k, v in old.items() if k != "id"}
        except (OSError, ValueError):
            pass

    def latest(self) -> dict | None:
        if not self.jobs:
            return None
        jid = max(self.jobs, key=lambda k: self.jobs[k]["started"])
        return self.state(jid)

    def stop(self, jid: str) -> dict:
        job = self.jobs.get(jid)
        if not job:
            raise KeyError(jid)
        if job["status"] == "running" and jid in self.stops:
            self.stops[jid].set()
            job["step"] = "Stopping"
        return self.state(jid)

    def _save(self, jid: str, job: dict) -> None:
        try:
            LAST.parent.mkdir(parents=True, exist_ok=True)
            LAST.write_text(json.dumps({"id": jid, **job}), encoding="utf-8")
        except OSError:
            pass

    def start(self, payload: dict, ask: Ask | None) -> dict:
        if any(j["status"] == "running" for j in self.jobs.values()):
            raise RuntimeError("A scan is already running. Wait for it to finish.")
        for old in [k for k, j in self.jobs.items() if j["status"] != "running" and time.time() - j["started"] > 3600]:
            self.jobs.pop(old, None)
        jid = secrets.token_hex(8)
        job: dict[str, Any] = {"status": "running", "step": "Starting", "log": [], "started": time.time(), "result": None, "error": ""}
        self.jobs[jid] = job
        stop = self.stops[jid] = threading.Event()

        def step(m: str) -> None:
            if stop.is_set():
                raise Stopped()
            job["step"] = m

        def work() -> None:
            try:
                payload["_stop"] = stop
                job["result"] = run(payload, ask, step, lambda m: job["log"].append(m))
                job["status"] = "done"
            except Stopped:
                job["status"] = "stopped"
                job["log"].append("Stopped by you. Nothing from this scan was kept.")
            except Exception as e:  # noqa: BLE001 - reported to the page
                job["status"], job["error"] = "failed", f"{type(e).__name__}: {e}"[:300]
            finally:
                job["step"] = ""
                self._save(jid, job)

        threading.Thread(target=work, daemon=True).start()
        return self.state(jid)

    def state(self, jid: str) -> dict:
        job = self.jobs.get(jid)
        if not job:
            raise KeyError(jid)
        out = {"id": jid, "seconds": int(time.time() - job["started"]), **{k: v for k, v in job.items() if k not in ("started",)}}
        return out
