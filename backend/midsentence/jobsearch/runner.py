"""One scan, as a background job: feeds, boards and careers sites in code, then the model for the shortlist only."""
from __future__ import annotations

import re
import secrets
import threading
import time
from datetime import date, datetime, timezone
from typing import Any, Callable

import json

from ..config import REPO_ROOT
from . import boards, browser, chrome_agent, rules, scoring, sites
from .feeds import Feeds

Ask = Callable[[str, str], str]
DEFAULT_KEYWORDS = ["software engineer", "senior software engineer", "c++ developer", "java developer", "python developer", "embedded software engineer"]


def unit_key(u: tuple[str, str]) -> str:
    return f"{u[0]}:{u[1]}"


def next_units(units: list[tuple[str, str]], done: set[str], cap: int) -> tuple[list[tuple[str, str]], set[str]]:
    """The units this scan does: those not yet done, at most `cap` (0: all of them). When every unit has been done a new
    round starts from the beginning. Returns them with the done set to count from."""
    todo = [u for u in units if unit_key(u) not in done]
    if units and not todo:
        done, todo = set(), list(units)
    return (todo[:cap] if cap > 0 else todo), done


def company_slug(name: str) -> str:
    """Same rule as slugOf in hosted/src/jobs.ts."""
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:80]


def run(payload: dict, ask: Ask | None, progress: Callable[..., None], log: Callable[[str], None]) -> dict:
    raw_progress = progress

    def progress(m: str, done: int | None = None, total: int | None = None) -> None:  # noqa: F811 - the caller's may take only the message
        try:
            raw_progress(m, done, total)
        except TypeError:
            raw_progress(m)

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

    # Individual companies: at most companies_per_scan a scan (feeds and careers pages together), those not looked at for longest
    # first, so pressing Scan again carries on with the next ones and every company gets its turn.
    feed_days = int(payload.get("feed_days") or 30)   # a feed lists only roles still open, so it may reach further back than a board
    touched = lambda c: max(c.get("last_checked") or "", c.get("site_checked") or "")  # noqa: E731
    pool = sorted((c for c in companies if (c.get("ats") and c.get("ats_slug")) or c.get("careers_url")), key=lambda c: (touched(c), c.get("name") or ""))
    per = int(payload.get("companies_per_scan") if payload.get("companies_per_scan") is not None else (payload.get("feeds_per_scan") or 150))
    take = pool[:per] if per > 0 else pool
    feed_cos = [c for c in take if c.get("ats") and c.get("ats_slug")]
    site_cos = [c for c in take if not (c.get("ats") and c.get("ats_slug")) and c.get("careers_url")]
    if want("feeds"):
        progress(f"Reading job feeds: 0 of {len(feed_cos)} companies", 0, len(feed_cos))
        roles, status = feeds.scan(feed_cos, keep_tl, feed_days, progress)
        found += roles
        ok = [x for x in status if x["ok"]]
        for c in feed_cos:   # every one tried counts as looked at, so a feed that keeps failing does not hold up the next scan
            update(c, last_checked=today.isoformat())
        stats["feeds"] = {"companies": len(status), "answered": len(ok), "roles": len(roles)}
        log(f"Job feeds: {len(ok)} of {len(status)} companies answered, {len(roles)} roles passed the rules")

    area = str(payload.get("area") or "").strip()
    seek_area = ("" if area.lower().startswith("all ") else "All ") + area.replace(",", " ") if area else str(payload.get("seek_where") or "All Sydney NSW")
    linkedin_area = area or str(payload.get("linkedin_where") or "Sydney, New South Wales, Australia")

    my_chrome = bool(payload.get("my_chrome"))  # their own Chrome reads every site that needs a browser: none is opened here
    # The work is cut into units (a search on a board, a government listing, a careers site) so a scan can pause after a
    # few and the next click carries on with the rest (user, 2026-12-16): pause_items units or pause_minutes, whichever comes first.
    cmap = {c["slug"]: c for c in companies if c.get("slug")}
    units: list[tuple[str, str]] = []
    for k in ("seek", "linkedin"):
        if want(k):
            units += [(k, kw) for kw in keywords]
    units += [(k, "") for k in ("iworkfornsw", "apsjobs") if want(k)]
    if want("sites"):
        units += [("site", c["slug"]) for c in site_cos]
    # A search read within the last reread_days (default 3) is left alone: nothing new is likely, and the boards are slow
    reread = float(payload.get("reread_days") if payload.get("reread_days") is not None else 3)
    read_at = payload.get("read") if isinstance(payload.get("read"), dict) else {}
    now = time.time()

    def read_lately(u: tuple[str, str]) -> bool:
        t = read_at.get(unit_key(u))
        try:
            return reread > 0 and isinstance(t, str) and now - datetime.fromisoformat(t.replace("Z", "+00:00")).timestamp() < reread * 86400
        except ValueError:
            return False

    lately = [u for u in units if read_lately(u)]
    if lately:
        log(f"Left {len(lately)} of {len(units)} searches alone: each was read in the last {reread:g} days.")
        units = [u for u in units if not read_lately(u)]
    done_before = {d for d in payload.get("done") or [] if isinstance(d, str)}
    todo, done_before = next_units(units, done_before, int(payload.get("pause_items") or 0))
    budget = float(payload.get("pause_minutes") or 0) * 60
    t0 = time.time()
    out_of_time = lambda: budget > 0 and time.time() - t0 > budget  # noqa: E731
    ran: list[str] = []
    use_browser = not my_chrome and bool(todo)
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
            visited = feeds_found = learned = 0
            try:
                page = b.page()
                for n_done, (kind, arg) in enumerate(todo):
                    if out_of_time():
                        log(f"Paused after {int(budget // 60)} minutes: the rest carries on at the next Scan now.")
                        break
                    try:
                        if kind == "seek":
                            progress(f"Reading SEEK: {arg} ({n_done + 1} of {len(todo)})", n_done, len(todo))
                            found += boards.seek(page, [arg], seek_area, s.days, keep, log)
                        elif kind == "linkedin":
                            progress(f"Reading LinkedIn: {arg} ({n_done + 1} of {len(todo)})", n_done, len(todo))
                            found += boards.linkedin(b.open().request, [arg], linkedin_area, s.days, keep, log)
                        elif kind == "iworkfornsw":
                            progress(f"Reading I Work for NSW ({n_done + 1} of {len(todo)})", n_done, len(todo))
                            found += boards.iworkfornsw(page, ["software", "developer", "engineer"], keep, log)
                        elif kind == "apsjobs":
                            progress(f"Reading APSJobs ({n_done + 1} of {len(todo)})", n_done, len(todo))
                            found += boards.apsjobs(page, ["software", "developer", "engineer"], s.days, keep, log)
                        elif kind == "site" and arg in cmap:
                            c = cmap[arg]
                            progress(f"Reading careers page: {c['name']} ({n_done + 1} of {len(todo)})", n_done, len(todo))
                            p = b.page()
                            try:
                                v = sites.visit(p, c, feeds.verify, ask if payload.get("learn", True) else None, log)
                            finally:
                                p.close()
                            visited += 1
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
                    except Stopped:
                        raise
                    except Exception as e:  # noqa: BLE001 - one board failing must not stop the scan
                        log(f"{kind} {arg} failed: {type(e).__name__}: {str(e)[:120]}")
                    ran.append(unit_key((kind, arg)))
                if visited:
                    stats["sites"] = {"visited": visited, "feeds_found": feeds_found, "learned": learned}
                    log(f"Careers sites: {visited} visited, {feeds_found} job feeds found, {learned} recipes learned")
            finally:
                b.close()
                browser.lock(name).release()

    if my_chrome and todo:
        places = ", ".join(s.places) if getattr(s, "places", None) else "Sydney NSW"
        model, prof = str(payload.get("my_chrome_model") or "sonnet"), str(payload.get("my_chrome_profile") or "")
        for i in range(0, len(todo), 3):   # three at a time, so a pause or a stop loses little
            if out_of_time():
                log(f"Paused after {int(budget // 60)} minutes: the rest carries on at the next Scan now.")
                break
            chunk = todo[i:i + 3]
            names = "; ".join((cmap.get(a, {}).get("name") or (f"{k} {a}".strip())) for k, a in chunk)
            progress(f"Reading in your own Chrome: {names} ({i + 1} to {i + len(chunk)} of {len(todo)})", i, len(todo))
            lines = [chrome_agent.describe(k, a, cmap.get(a, {}).get("careers_url", "")) for k, a in chunk]
            found += chrome_agent.scan(lines, places, s.days, model, log, profile=prof if i == 0 else "", stop=payload.get("_stop"))
            ran += [unit_key(u) for u in chunk]

    progress("Checking and scoring the roles found")
    terms = rules.terms_in(resume)
    unique: dict[str, dict] = {}
    ckey = {rules.company_key(c["name"]): c for c in companies if c.get("name")}
    for r in found:   # a search page is not a posting: no address, so the role is known by company and title; the employer is the one already listed
        if rules.is_search_link(str(r.get("url") or "")):
            r["url"] = ""
        known_co = ckey.get(rules.company_key(str(r.get("company") or "")))
        if known_co and known_co.get("slug") and not r.get("company_slug"):
            r["company_slug"] = known_co["slug"]
    for r in found:
        if not r.get("title") or not r.get("company") or not rules.employer_ok(r["company"], s) or not rules.fresh(r.get("posted") or "", today, feed_days if r.get("direct") else s.days):
            continue
        k = rules.job_key(r.get("url") or "", r["company"], r["title"])
        if k in known:
            continue
        r["pre_score"] = rules.pre_score(terms, r["title"], r.get("description") or "")
        if k not in unique or (r.get("direct") and not unique[k].get("direct")):  # the employer's own copy wins
            unique[k] = r
    new_cos = 0
    for r in unique.values():   # every employer seen in a scan joins the member's list (a few dozen a scan), to be watched from then on
        slug = company_slug(r["company"])
        if slug and slug not in cmap and slug not in updates and rules.company_key(r["company"]) not in ckey and new_cos < 60:
            ckey[rules.company_key(r["company"])] = dict(slug=slug)
            loc = str(r.get("location") or "").lower()
            update(dict(slug=slug, name=r["company"][:200], sector="", size="", sydney=int(any(p in loc for p in (s.places or []))), remote=int("remote" in loc),
                        careers_url="", ats="", ats_slug="", site_how="", notes=f"Found in a scan on {today.isoformat()} ({r.get('source') or 'a job board'})"))
            new_cos += 1
    for r in unique.values():   # how the role is worked and a pay range, as the posting states them, when the board gave none
        if not r.get("work_mode"):
            r["work_mode"] = rules.work_mode_of(str(r.get("location") or ""), str(r.get("description") or ""))
        if not r.get("salary"):
            r["salary"] = rules.salary_in_text(str(r.get("description") or ""))
    best: dict[tuple[str, str, str], dict] = {}   # the same role from several searches or boards (other addresses): the best copy
    for k, r in list(unique.items()):
        g = (rules.company_key(r["company"]), str(r["title"]).lower().strip(), str(r.get("location") or "").lower().strip())
        rank = lambda x: (bool(x.get("url")), bool(x.get("direct")), len(str(x.get("description") or "")), bool(x.get("salary")))  # noqa: E731
        if g in best and rank(best[g]) >= rank(r):
            unique.pop(k)
        elif g in best:
            unique.pop(next(kk for kk, vv in unique.items() if vv is best[g]))
            best[g] = r
        else:
            best[g] = r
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
    done_all = done_before | set(ran)
    left = [u for u in units if unit_key(u) not in done_all]
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    prog = {"done": sorted(done_all) if left else [], "total": len(units), "ran": len(ran), "remaining": len(left),
            "skipped": len(lately), "read": {k: stamp for k in ran}}
    return {"jobs": keep_roles, "companies": list(updates.values()), "stats": stats, "progress": prog}


class Stopped(Exception):
    """The person pressed Stop scanning."""


LAST = REPO_ROOT / "data" / "jobsearch" / "last_scan.json"


class Scans:
    """The companion's scans: one at a time. A finished one is kept (also on disk, so a restart keeps it) until a page
    collects it: the scan goes on whether or not a page is open."""

    def __init__(self, work: Callable[..., dict] | None = None, last: Any = None) -> None:
        self.work, self.last = work, last
        self.jobs: dict[str, dict] = {}
        self.stops: dict[str, threading.Event] = {}
        try:
            old = json.loads((self.last or LAST).read_text(encoding="utf-8"))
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
            f = self.last or LAST
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(json.dumps({"id": jid, **job}), encoding="utf-8")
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

        def step(m: str, done: int | None = None, total: int | None = None) -> None:
            if stop.is_set():
                raise Stopped()
            job["step"] = m
            if total is not None:   # "3 of 12": what has been read and what there is to read, for the page's bar
                job["done"], job["total"] = done or 0, total

        def work() -> None:
            try:
                payload["_stop"] = stop
                job["result"] = (self.work or run)(payload, ask, step, lambda m: job["log"].append(m))
                job["status"] = "done"
            except Stopped:
                job["status"] = "stopped"
                job["log"].append("Stopped by you. Nothing from this scan was kept.")
            except Exception as e:  # noqa: BLE001 - reported to the page
                job["status"], job["error"] = "failed", f"{type(e).__name__}: {e}"[:300]
            finally:
                job["step"] = ""
                job.pop("done", None)
                job.pop("total", None)
                self._save(jid, job)

        threading.Thread(target=work, daemon=True).start()
        return self.state(jid)

    def state(self, jid: str) -> dict:
        job = self.jobs.get(jid)
        if not job:
            raise KeyError(jid)
        out = {"id": jid, "seconds": int(time.time() - job["started"]), **{k: v for k, v in job.items() if k not in ("started",)}}
        return out
