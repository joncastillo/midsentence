"""One scan, as a background job: feeds, boards and careers sites in code, then the model for the shortlist only."""
from __future__ import annotations

import collections
import re
import secrets
import threading
import time
from datetime import date, datetime, timezone
from typing import Any, Callable

import json

from ..config import REPO_ROOT
from . import boards, browser, elsewhere as elsewhere_seen, profile_scan, recipes, rules, scoring, sites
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


def scored_by(model: object) -> str:
    """The scan's writer as the page names writers: "Claude Code (sonnet)", "Codex (gpt-5)"."""
    kind, _, name = str(model or "").partition(":")
    if kind == "ollama":
        return f"Ollama ({name})" if name else "Ollama"
    if kind == "codex":
        return f"Codex ({name})" if name else "Codex"
    name = name if kind == "code" else kind
    return f"Claude Code ({name})" if name else "Claude Code"


SITE_READS = 20
# How many careers sites a scan reads at once (user, 2026-12-19: "increase job search threads"; Search settings), and how
# many scoring requests go to the writer together. Each site reader is a hidden Chrome of its own in its own thread
# (Playwright's pages belong to the thread that opened them), each on a different employer, so no site sees a burst.
SITE_THREADS, MOST_SITE_THREADS, SCORE_THREADS = 4, 8, 3   # postings opened and read on one careers site in a scan


def count(n: int, thing: str) -> str:
    """"1 role", "3 roles": a number with its word, for the lines a person reads."""
    return f"{n} {thing}" + ("" if n == 1 else "s")


def judge(payload: dict) -> object:
    """The model that scores and learns recipes in this scan: Search settings' open model when one is chosen, else the writer."""
    return "ollama:" + str(payload["open_model"]) if payload.get("open_model") else payload.get("model")


def run(payload: dict, ask: Ask | None, progress: Callable[..., None], log: Callable[[str], None]) -> dict:
    session = None
    if payload.get("my_chrome") and any((payload.get("sources") or {}).get(k, True) for k in profile_scan.HOSTS):
        profile = payload.get("my_chrome_profile")
        if not profile or profile not in {p["dir"] for p in browser.chrome_profiles()}:
            raise RuntimeError("Choose an available Chrome profile in Jobs.")
        session = profile_scan.Session(profile, payload.get("_stop"))
    try:
        return _run(payload, ask, progress, log, session)
    finally:
        if session:
            session.close()


def _run(payload, ask, progress, log, session):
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

    # The list and the repository's careers_sites.json are brought to the latest of the two before anything is read
    try:
        to_list, to_file = recipes.align(companies)
        for c, fields in to_list:
            c.update(fields)
            update(c, **fields)
        if to_list or to_file:
            saved = [f"used saved instructions for {count(len(to_list), 'careers site')}" if to_list else "",
                     f"saved the instructions for {count(to_file, 'careers site')} to the project files" if to_file else ""]
            log("Before starting: " + " and ".join(x for x in saved if x) + ". These instructions say where each employer lists its open jobs, so nothing has to be worked out twice.")
    except Exception as e:  # noqa: BLE001 - the scan goes on with what the list has
        log(f"The saved careers-site instructions could not be checked ({type(e).__name__}). The scan carries on without them.")

    # Individual companies: at most companies_per_scan a scan (feeds and careers pages together), those not looked at for longest
    # first, so pressing Scan again carries on with the next ones and every company gets its turn.
    feed_days = int(payload.get("feed_days") or 30)   # a feed lists only roles still open, so it may reach further back than a board
    pending = set(payload["pending_employers"]) if isinstance(payload.get("pending_employers"), list) else None
    employer_days = float(payload.get("employer_days", 3))
    cutoff = time.time() - employer_days * 86400

    def eligible(c):
        feed = bool(c.get("ats") and c.get("ats_slug"))
        if not (want("feeds") if feed else want("sites") and c.get("careers_url")):
            return False
        if pending is not None and c.get("slug") not in pending:
            return False
        try:
            stamp = datetime.fromisoformat(c.get("last_checked") or "")
            return employer_days <= 0 or (stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)).timestamp() <= cutoff
        except ValueError:
            return True

    pool = sorted(filter(eligible, companies), key=lambda c: (c.get("last_checked") or "", c.get("name") or ""))
    per = int(payload.get("companies_per_scan") if payload.get("companies_per_scan") is not None else (payload.get("feeds_per_scan") or 150))
    take = pool[:per] if per > 0 else pool
    feed_cos = [c for c in take if c.get("ats") and c.get("ats_slug")]
    site_cos = [c for c in take if not (c.get("ats") and c.get("ats_slug")) and c.get("careers_url")]
    if want("feeds"):
        progress(f"Reading job feeds: 0 of {len(feed_cos)} companies", 0, len(feed_cos))
        roles, status = feeds.scan(feed_cos, keep_tl, feed_days, progress)
        found += roles
        ok = [x for x in status if x["ok"]]
        # Feed requests complete concurrently. Preserve completion order even within one millisecond.
        by_slug = {c["slug"]: c for c in feed_cos}
        finished = time.time_ns() // 1_000_000
        for i, result in enumerate(status):
            c = by_slug.get(result.get("slug"))
            if c:
                when = datetime.fromtimestamp((finished - len(status) + i) / 1000, timezone.utc)
                update(c, last_checked=when.isoformat(timespec="milliseconds"))
        stats["feeds"] = {"companies": len(status), "answered": len(ok), "roles": len(roles)}
        quiet = len(status) - len(ok)
        log(f"Employers with a public job list: read {len(ok)} of {len(status)}" + (f" ({quiet} did not answer)" if quiet else "")
            + f". {count(len(roles), 'role')} fit the search words, places and dates.")

    area = str(payload.get("area") or "").strip()
    seek_area = ("" if area.lower().startswith("all ") else "All ") + area.replace(",", " ") if area else str(payload.get("seek_where") or "All Sydney NSW")
    linkedin_area = area or str(payload.get("linkedin_where") or "Sydney, New South Wales, Australia")

    writer = scored_by(judge(payload)) if payload.get("open_model") else "Codex" if str(payload.get("model")).split(":")[0] == "codex" else "Claude Code"
    source = "the selected Chrome profile" if session else "MidSentence Chrome"
    log(f"Now reading job boards and careers sites in {source}." + (f" {writer} will score how well each role fits the resume." if ask else " No AI model is connected, so roles are not scored."))
    # The work is cut into units (a search on a board, a government listing, a careers site) so a scan can pause after a
    # few and the next click carries on with the rest (user, 2026-12-16): pause_items units or pause_minutes, whichever comes first.
    cmap = {c["slug"]: c for c in companies if c.get("slug")}
    units: list[tuple[str, str]] = []
    prefix = f"chrome:{session.profile}:" if session else ""
    for k in (profile_scan.HOSTS if session else ("seek", "linkedin")):
        if want(k):
            units += [(prefix + k, kw) for kw in keywords]
    units += [(k, "") for k in ("iworkfornsw", "apsjobs") if want(k)]
    if want("sites"):
        units += [("site", c["slug"]) for c in site_cos]
    # A search read within the last reread_days (default 3) is left alone: nothing new is likely, and the boards are slow
    reread = float(payload.get("reread_days") if payload.get("reread_days") is not None else 3)
    read_at = payload.get("read") if isinstance(payload.get("read"), dict) else {}
    now = time.time()

    def read_lately(u: tuple[str, str]) -> bool:
        interval = employer_days if u[0] == "site" else reread
        t = read_at.get(unit_key(u))
        try:
            return interval > 0 and isinstance(t, str) and now - datetime.fromisoformat(t.replace("Z", "+00:00")).timestamp() < interval * 86400
        except ValueError:
            return False

    lately = [u for u in units if read_lately(u)]
    if lately:
        log(f"Skipped {len(lately)} of {len(units)} searches for now: they were read recently and are still within the waiting period from Search settings.")
        units = [u for u in units if not read_lately(u)]
    done_before = set() if pending is not None else {d for d in payload.get("done") or [] if isinstance(d, str)}
    todo, done_before = next_units(units, done_before, int(payload.get("pause_items") or 0))
    budget = float(payload.get("pause_minutes") or 0) * 60
    t0 = time.time()
    out_of_time = lambda: budget > 0 and time.time() - t0 > budget  # noqa: E731
    ran: list[str] = []
    skipped: set[str] = set()
    unavailable: set[str] = set()
    chrome_gone = False
    if session:
        for i, unit in enumerate(todo):
            if not unit[0].startswith(prefix) or out_of_time():
                break
            kind, keyword = unit[0][len(prefix):], unit[1]
            if kind in unavailable:
                skipped.add(unit_key(unit))
                continue
            progress(f"Reading {kind} in Chrome: {keyword}", i, len(todo))
            try:
                rows = session.search(kind, keyword, seek_area, linkedin_area, s.days, keep)
                found.extend(rows)
                log(f"{kind}: {count(len(rows), 'listing')} fit the search")
                ran.append(unit_key(unit))
            except boards.BoardUnavailable as exc:
                log(f"{kind} skipped: {exc}")
                unavailable.add(kind)
                skipped.add(unit_key(unit))
            except RuntimeError as exc:
                if not ran and not found:
                    raise   # nothing to lose yet: the page says what to do
                # Chrome was closed or stopped answering: keep what was found, and leave these searches for the next scan.
                log(f"Stopped reading in Chrome: {exc}")
                chrome_gone = True
                break
        todo = [u for u in todo if not u[0].startswith(prefix)]
    use_browser = bool(todo)
    missing = browser.available() if use_browser else None
    if use_browser and missing:
        log(missing + " Boards and careers sites were skipped.")
    elif use_browser:
        name = str(payload.get("profile") or "Default")
        browser.create(name)
        if not browser.lock(name).acquire(timeout=5):
            log(f"The Chrome profile {name} is already open (a sign-in window or another scan), so job boards and careers sites were skipped this time.")
        else:
            b = browser.Browser(name, headless=bool(payload.get("my_chrome")) or bool(payload.get("headless", True)))
            tally = {"visited": 0, "feeds": 0, "learned": 0, "knew": 0, "taken": 0}
            abroad = elsewhere_seen.Seen(s.places or [], s.country or [], bool(s.remote_ok))
            site_units = collections.deque(u for u in todo if u[0] == "site" and u[1] in cmap)
            boards_n = len(todo) - len(site_units)
            taking = threading.Lock()
            halted: list[BaseException] = []
            paused: list[int] = []

            def read_site(p: Any, c: dict) -> None:
                """One employer's careers site on page p: its list, then each fitting role's posting (the page stays open for those:
                it was closed before the postings were read, so none could be, and roles were kept with a title only)."""
                v = sites.visit(p, c, feeds.verify, ask if payload.get("learn", True) else None, log)
                fields: dict[str, Any] = {"site_checked": today.isoformat(), "last_checked": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
                                          "notes": (str(c.get("notes") or "").split("\nLast scan ")[0][:700] + f"\nLast scan {today.isoformat()}: {v['note']}").strip()}
                if v["feed"]:
                    fields["ats"], fields["ats_slug"] = v["feed"]
                    tally["feeds"] += 1
                    roles, _ = feeds.scan([{**c, "ats": v["feed"][0], "ats_slug": v["feed"][1]}], keep_tl, s.days)
                    found.extend(roles)
                if v["recipe"] and v["recipe"] != sites.recipe_of(c.get("site_how") or ""):
                    fields["site_how"] = json.dumps(v["recipe"])
                    tally["learned"] += 1
                elif v["recipe"]:
                    tally["knew"] += 1
                # A list gives a title and little else (user, 2026-12-19: careers sites yielded no matches: with
                # no description every role scored 30 on the pre-score, under the cut-off). Each role past the
                # title rule is opened and read, a few a site; one whose page names another place is left out.
                reads = unread = later = elsewhere = before = 0
                fitting = [r for r in v["roles"] if rules.title_ok(r["title"], s)]
                for r in fitting:
                    card = r.get("card") or ""
                    key = rules.job_key(r["href"], c["name"], r["title"])
                    if key in known:
                        continue
                    if key in abroad:   # read on an earlier scan and found outside the search area: not opened again
                        before += 1
                        continue
                    text, tried = "", reads < SITE_READS and not out_of_time()
                    if tried:
                        reads += 1
                        progress(f"Reading careers page: {c['name']}, posting {reads} of {min(SITE_READS, len(fitting))}")
                        text = sites.detail(p, r["href"])
                    # the place the posting states decides (user, 2026-12-19: roles abroad were listed); with none stated
                    # the top of the posting must name the member's place or country: a footer of offices does not count
                    where = ""
                    if text:
                        fits, where = rules.posting_place_ok(card, text, s)
                        if not fits:
                            elsewhere += 1
                            abroad.add(key)
                            continue
                    # never kept with no posting (user, 2026-12-19: Arm's roles had an empty job description):
                    # one not read this time is not marked known, so a later scan reads it
                    if not text:
                        unread, later = unread + tried, later + (not tried)
                        continue
                    found.append(dict(company=c["name"], company_slug=c["slug"], title=r["title"], location=where, url=r["href"], posted="",
                                      description=text or card, source=f"{c['name']} careers site", direct=True))
                if unread:
                    log(f"{c['name']}: {count(unread, 'role')} could not be opened and read this time, so they were skipped; a later scan tries again.")
                if elsewhere or before:
                    log(f"{c['name']}: {count(elsewhere + before, 'role')} left out, in a place outside the search area"
                        + (f" ({before} already known from an earlier scan, not opened again)." if before else "."))
                if later:
                    log(f"{c['name']}: {count(later, 'more role')} left for a later scan (a scan reads at most {SITE_READS} postings a site).")
                update(c, **fields)
                with taking:
                    tally["visited"] += 1

            def read_sites(new_page: Callable[[], Any]) -> None:
                """Takes employers off the shared queue until it is empty, the time is up, or the scan is stopped."""
                while not halted:
                    with taking:
                        if not site_units:
                            return
                        if out_of_time():
                            if not paused:
                                paused.append(1)
                                log(f"Paused after {int(budget // 60)} minutes, the limit in Search settings. The next scan carries on with the rest.")
                            return
                        arg = site_units.popleft()[1]
                        n = boards_n + tally["taken"]
                        tally["taken"] += 1
                    c = cmap[arg]
                    try:
                        progress(f"Reading careers page: {c['name']} ({n + 1} of {len(todo)})", n, len(todo))
                        p = new_page()
                        try:
                            read_site(p, c)
                        finally:
                            try:
                                p.close()
                            except Exception:  # noqa: BLE001 - a page that already went with its browser
                                pass
                        ran.append(unit_key(("site", arg)))
                    except Stopped as e:
                        halted.append(e)
                        return
                    except Exception as e:  # noqa: BLE001 - one site failing must not stop the scan
                        skipped.add(unit_key(("site", arg)))
                        update(c, last_checked=datetime.now(timezone.utc).isoformat(timespec="milliseconds"))
                        log(f"site {arg} skipped: {type(e).__name__}")

            def site_reader() -> None:
                """A thread's own hidden Chrome, reading sites until there are none left."""
                try:
                    from playwright.sync_api import sync_playwright

                    with sync_playwright() as pw:
                        try:
                            wb = pw.chromium.launch(channel="chrome", headless=True, args=["--disable-blink-features=AutomationControlled"])
                        except Exception:  # noqa: BLE001 - no Chrome installed: Playwright's own Chromium, if it was downloaded
                            wb = pw.chromium.launch(headless=True)
                        try:
                            ctx = wb.new_context(viewport={"width": 1280, "height": 900})
                            read_sites(ctx.new_page)
                        finally:
                            wb.close()
                except Exception as e:  # noqa: BLE001 - a reader that cannot start leaves its sites to the others
                    log(f"One of the careers-site readers stopped early ({type(e).__name__}); the others carried on.")

            try:
                page = b.page()
                for n_done, (kind, arg) in enumerate(todo):
                    if kind == "site" and arg in cmap:   # read after the boards, several at once
                        continue
                    if out_of_time():
                        log(f"Paused after {int(budget // 60)} minutes, the limit in Search settings. The next scan carries on with the rest.")
                        break
                    if kind in unavailable:
                        skipped.add(unit_key((kind, arg)))
                        continue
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
                    except Stopped:
                        raise
                    except Exception as e:  # noqa: BLE001 - one board failing must not stop the scan
                        skipped.add(unit_key((kind, arg)))
                        if kind == "site" and arg in cmap:
                            update(cmap[arg], last_checked=datetime.now(timezone.utc).isoformat(timespec="milliseconds"))
                        if isinstance(e, boards.BoardUnavailable):
                            unavailable.add(kind)
                        log(f"{kind} {arg} skipped: {e if isinstance(e, boards.BoardUnavailable) else type(e).__name__}")
                        continue
                    ran.append(unit_key((kind, arg)))
                if site_units:
                    threads_n = max(1, min(MOST_SITE_THREADS, int(payload.get("scan_threads") or SITE_THREADS), len(site_units)))
                    if threads_n == 1:
                        read_sites(b.page)
                    else:
                        log(f"Reading {count(len(site_units), 'careers site')}, {threads_n} at a time.")
                        readers = [threading.Thread(target=site_reader, daemon=True) for _ in range(threads_n)]
                        for t in readers:
                            t.start()
                        for t in readers:
                            t.join()
                    if halted:
                        raise halted[0]
                abroad.save()
                visited, feeds_found, learned = tally["visited"], tally["feeds"], tally["learned"]
                if visited:
                    stats["sites"] = {"visited": visited, "feeds_found": feeds_found, "learned": learned}
                    log(f"Careers sites: opened {visited}." + (f" {count(feeds_found, 'employer')} turned out to have a public job list, which is quicker to read from now on." if feeds_found else "")
                        + (f" Worked out where the open jobs are on {count(learned, 'site')}." if learned else "")
                        + (f" Already knew where to look on {count(tally['knew'], 'site')}, so nothing had to be worked out there." if tally["knew"] else ""))
            finally:
                b.close()
                browser.lock(name).release()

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
    # An employer that listed a role past the title and place rules today, new or already known: it offers roles for this
    # search (user, 2026-12-19: one that never does in eight weeks is flagged for removal; last_role in the site's list)
    for slug in {str(r.get("company_slug") or "") for r in found if r.get("title")}:
        if slug in updates:   # only employers this scan read: one merely seen on a job board is left as it is
            updates[slug]["last_role"] = today.isoformat()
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
    if session and not chrome_gone:
        # LinkedIn cards often have only a title. Check details before applying the score cutoff.
        candidates = [r for r in roles if r.get("url") in session.links]
        for role in candidates[:max_ai]:
            if not out_of_time():
                progress("Reading job details in Chrome")
                try:
                    role["description"] = session.read(role["url"], detail=True)["description"]
                    role["pre_score"] = rules.pre_score(terms, role["title"], role["description"])
                    role["salary"] = role.get("salary") or rules.salary_in_text(role["description"])
                    role["work_mode"] = role.get("work_mode") or rules.work_mode_of(role["location"], role["description"])
                except boards.BoardUnavailable:
                    log("One job's full description could not be opened, so its short summary is used.")
                except RuntimeError as exc:
                    log(f"Stopped reading job details: {exc}")
                    break
        roles.sort(key=lambda r: -r["pre_score"])
    short = [r for r in roles if r["pre_score"] >= min_pre][:max_ai]
    # an open model's window is small: three roles a request, not eight
    calls = scoring.score(short, resume, context, ask, log=log, **({"batch": 3} if payload.get("open_model") else {"workers": SCORE_THREADS})) if ask and short else 0
    for r in short:  # which model judged the match, shown as a pill on the role (user, 2026-12-19)
        if r.get("fit") is not None:
            r["scored_by"] = scored_by(judge(payload))
    if calls:
        keep_roles = [r for r in short if (r.get("fit") or 0) >= min_fit]
    else:
        keep_roles = short  # no model: the pre-score decides, and the page shows them as not scored
    for r in keep_roles:
        r["direct"] = bool(r.get("direct"))
        if any(w in str(r.get("commitment") or "").lower() for w in ("contract", "temporary", "fixed")):
            r["employment_type"] = "contract"
    stats.update(found=len(found), new=len(unique), shortlisted=len(short), model_calls=calls, kept=len(keep_roles))
    if not unique:
        log("Result: no new roles this time. Everything found was already on the list, or did not fit the search words and places.")
    elif calls:
        log(f"Result: {count(len(unique), 'new role')} fit the search. The {len(short)} closest to the resume went to the AI model ({count(calls, 'request')}), "
            f"and {len(keep_roles)} scored {min_fit} or more and {'was' if len(keep_roles) == 1 else 'were'} kept as {'a match' if len(keep_roles) == 1 else 'matches'}.")
    else:
        log(f"Result: {count(len(unique), 'new role')} fit the search. {len(keep_roles)} looked close enough to the resume and {'was' if len(keep_roles) == 1 else 'were'} kept, not scored by an AI model.")
    # Move past blocked boards in this round, without stamping them as read for the next round.
    done_all = done_before | set(ran) | skipped
    left = [u for u in units if unit_key(u) not in done_all]
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    read = {key: stamp for key in ran}
    for key in ran:
        if key.startswith("site:"):
            read[key] = updates[key[5:]]["last_checked"]
    prog = {"done": sorted(done_all) if left else [], "total": len(units), "ran": len(ran), "remaining": len(left),
            "skipped": len(lately), "read": read}
    return {"jobs": keep_roles, "companies": list(updates.values()), "stats": stats, "progress": prog}


class Stopped(Exception):
    """The person pressed Stop scanning."""


LAST = REPO_ROOT / "data" / "jobsearch" / "last_scan.json"


class Scans:
    """The companion's scans: one at a time. A finished one is kept (also on disk, so a restart keeps it) until a page
    collects it: the scan goes on whether or not a page is open."""

    def __init__(self, work: Callable[..., dict] | None = None, last: Any = None, *, persist: bool = True) -> None:
        self.persist = persist
        self.work, self.last = work, last
        self.jobs: dict[str, dict] = {}
        self.stops: dict[str, threading.Event] = {}
        self.threads: list[threading.Thread] = []
        if not persist:
            return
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
            # Stopped for the page at once (user, 2026-12-19: Stop waited for the page or model call in hand, and a stop
            # pressed during scoring was not noticed at all). The work itself ends at its next step, in the background.
            self.stops[jid].set()
            job["status"], job["step"] = "stopped", ""
            job.pop("done", None)
            job.pop("total", None)
            job["log"].append("Stopped by you. Nothing from this scan was kept.")
            self._save(jid, job)
        return self.state(jid)

    def _save(self, jid: str, job: dict) -> None:
        if not self.persist:
            return
        try:
            f = self.last or LAST
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(json.dumps({"id": jid, **job}), encoding="utf-8")
        except OSError:
            pass

    def start(self, payload: dict, ask: Ask | None) -> dict:
        if any(j["status"] == "running" for j in self.jobs.values()):
            raise RuntimeError("A scan is already running. Wait for it to finish.")
        if any(t.is_alive() for t in self.threads):
            raise RuntimeError("The stopped scan is still closing. Try again in a few seconds.")
        self.threads.clear()
        for old in [k for k, j in self.jobs.items() if j["status"] != "running" and time.time() - j["started"] > 3600]:
            self.jobs.pop(old, None)
        jid = secrets.token_hex(8)
        # "by": the model this job runs with, for the page's pill (user, 2026-12-19)
        job: dict[str, Any] = {"status": "running", "step": "Starting", "log": [], "started": time.time(), "result": None, "error": "",
                               "by": scored_by(judge(payload)) if ask or payload.get("model") else ""}
        self.jobs[jid] = job
        stop = self.stops[jid] = threading.Event()

        def step(m: str, done: int | None = None, total: int | None = None) -> None:
            if stop.is_set():
                raise Stopped()
            job["step"] = m
            if total is not None:   # "3 of 12": what has been read and what there is to read, for the page's bar
                job["done"], job["total"] = done or 0, total

        # Tokens and cost so far (user, 2026-12-19: "token count and estimated cost"): exact where the writer reports them
        # (Claude Code's own figures, at list prices; Ollama's counts, free), else about four characters a token and no cost.
        usage = job["usage"] = {"calls": 0, "tokens_in": 0, "tokens_out": 0, "usd": 0.0, "estimated": False}
        counting = threading.Lock()

        def meter(u: dict | None, said: str = "", heard: str = "") -> None:
            with counting:
                usage["calls"] += 1
                if u:
                    usage["tokens_in"] += int(u.get("tokens_in") or 0)
                    usage["tokens_out"] += int(u.get("tokens_out") or 0)
                    usage["usd"] = round(usage["usd"] + float(u.get("usd") or 0), 4)
                else:
                    usage["tokens_in"] += len(said) // 4
                    usage["tokens_out"] += len(heard) // 4
                    usage["estimated"] = True

        payload["_meter"] = meter

        def asking(instructions: str, prompt: str) -> str:
            if stop.is_set():   # no new model call once stopped; one already running is left to end
                raise Stopped()
            reply = ask(instructions, prompt)  # type: ignore[misc]
            take = getattr(ask, "take_usage", None)
            meter(take() if take else None, instructions + prompt, reply)
            return reply

        def work() -> None:
            try:
                payload["_stop"] = stop
                result = (self.work or run)(payload, asking if ask else None, step, lambda m: None if stop.is_set() else job["log"].append(m))
                if stop.is_set():   # stop() already told the page; what was found is not kept
                    return
                job["result"] = result
                job["status"] = "done"
            except Stopped:
                pass
            except Exception as e:  # noqa: BLE001 - reported to the page
                if not stop.is_set():
                    job["status"], job["error"] = "failed", f"{type(e).__name__}: {e}"[:300]
            finally:
                if not stop.is_set():
                    job["step"] = ""
                    job.pop("done", None)
                    job.pop("total", None)
                    self._save(jid, job)

        thread = threading.Thread(target=work, daemon=True)
        self.threads.append(thread)
        thread.start()
        return self.state(jid)

    def state(self, jid: str) -> dict:
        job = self.jobs.get(jid)
        if not job:
            raise KeyError(jid)
        out = {"id": jid, "seconds": int(time.time() - job["started"]), **{k: v for k, v in job.items() if k not in ("started",)}}
        return out
