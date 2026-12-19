"""Employers' own careers sites (user, 2026-12-15: "our edge"). Code first: the job system behind a careers page is found
from its addresses (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Workday), checked against the feed, and from then
on the company is read through the feed. Only for a site with none of those is a model asked, once, for a recipe (the jobs
list address and a CSS selector for its job links); the recipe is kept with the company and later visits use it in code."""
from __future__ import annotations

import json
import re
from datetime import date
from typing import Any, Callable
from urllib.parse import urljoin

from . import recipes

PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("greenhouse", re.compile(r"(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io/(?:embed/job_board\?for=)?([A-Za-z0-9_-]+)", re.I)),
    ("greenhouse", re.compile(r"boards-api\.greenhouse\.io/v1/boards/([A-Za-z0-9_-]+)", re.I)),
    ("greenhouse", re.compile(r"greenhouse\.io/embed/job_board(?:/js)?\?for=([A-Za-z0-9_-]+)", re.I)),
    ("lever", re.compile(r"jobs\.lever\.co/([A-Za-z0-9_-]+)", re.I)),
    ("lever", re.compile(r"api\.lever\.co/v0/postings/([A-Za-z0-9_-]+)", re.I)),
    ("ashby", re.compile(r"jobs\.ashbyhq\.com/([A-Za-z0-9._-]+)", re.I)),
    ("smartrecruiters", re.compile(r"(?:jobs|careers)\.smartrecruiters\.com/([A-Za-z0-9_-]+)", re.I)),
    ("workable", re.compile(r"apply\.workable\.com/([A-Za-z0-9_-]+)", re.I)),
]
WORKDAY = re.compile(r"([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com/(?:[a-z]{2}-[A-Z]{2}/)?([A-Za-z0-9_-]+)")
NOT_SLUGS = {"embed", "api", "v1", "jobs", "job", "careers", "search", "en", "js", "css", "static", "assets"}


def detect(text: str) -> list[tuple[str, str]]:
    """Every job feed the page's HTML or its requests point at, most likely first, without repeats."""
    found: list[tuple[str, str]] = []
    for m in WORKDAY.finditer(text):
        tenant, wd, site = m.group(1), m.group(2), m.group(3)
        if site.lower() not in NOT_SLUGS and site != "wday":
            found.append(("workday", f"{tenant}.{wd}.myworkdayjobs.com|{tenant}|{site}"))
    for ats, pat in PATTERNS:
        for m in pat.finditer(text):
            if m.group(1).lower() not in NOT_SLUGS:
                found.append((ats, m.group(1)))
    out: list[tuple[str, str]] = []
    for f in found:
        if f not in out:
            out.append(f)
    return out


def recipe_of(site_how: str) -> dict | None:
    """A kept recipe: {jobs_url, link_selector}; site_how may also be plain notes written by a person."""
    try:
        r = json.loads(site_how or "")
        return r if isinstance(r, dict) and r.get("jobs_url") and r.get("link_selector") else None
    except ValueError:
        return None


LINKS_JS = """() => [...document.querySelectorAll('a[href]')].slice(0, 400).map(a => ({ text: a.innerText.replace(/\\s+/g, ' ').trim().slice(0, 90), href: a.href }))
  .filter(a => a.text && /^https?:/.test(a.href))"""
APPLY_JS = """(sel) => [...document.querySelectorAll(sel)].slice(0, 300).map(a => {
  const card = a.closest('li, article, tr, [class*=job], [class*=Job], [class*=position], [class*=opening]') || a;
  return { title: (a.innerText || a.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 200), href: a.href || '', card: card.innerText.replace(/\\s+/g, ' ').trim().slice(0, 300) } })"""
LEARN = """You find job listings on a company's careers website. You get the page's address and its links (text and address).
Answer with one JSON object and nothing else: {"jobs_url": "...", "link_selector": "...", "note": "..."}.
jobs_url: the address of the page that lists the open jobs (the given page itself when it lists them, or the "search jobs" /
"open positions" / "see all roles" link). link_selector: a CSS selector that matches only the links to individual jobs on
that list page, using stable parts of the address, for example a[href*="/job/"] or a[href*="/careers/positions/"].
If the jobs are on a job system (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Workday, iCIMS, SuccessFactors,
PageUp, Taleo), use that system's list page as jobs_url. If you cannot tell, answer {"jobs_url": "", "link_selector": "", "note": "why"}."""


# Finding the job list by code (user, 2026-12-19: careers sites yielded almost nothing; 94 of 132 listed no roles because
# the model saw only the landing page and guessed). The links of the page and of its frames are grouped by the shape of
# their addresses; the group that looks like individual jobs is the list. When the page has none, the links that lead
# to a job list ("View all jobs", a job system's address) are followed, one step.
ALL_LINKS_JS = """() => [...document.querySelectorAll('a[href]')].slice(0, 1500).map(a => ({
  text: (a.innerText || a.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 140), href: a.href }))
  .filter(a => /^https?:/.test(a.href))"""
JOB_PATH = re.compile(r"/(jobs?|job-?details?|positions?|openings?|vacanc(?:y|ies)|roles?|requisitions?|opportunit(?:y|ies)|postings?|careers?|apply|jobdetail|viewjob|jobview|o)(/|$)|[?&](gh_jid|jobid|job_id|jid|reqid|requisitionid|vacancyid|id|p)=", re.I)
JOB_WORDS = re.compile(r"\b(engineer|developer|manager|analyst|specialist|consultant|officer|designer|architect|scientist|administrator|coordinator|"
                       r"associate|director|representative|advis[eo]r|technician|accountant|executive|programmer|lead|head of|senior|junior|graduate|intern|"
                       r"assistant|operator|supervisor|planner|partner|strategist|researcher|recruiter|counsel|lawyer|nurse|teacher|driver|tester|writer|editor|agent|clerk)\b", re.I)
NAV_WORDS = re.compile(r"^(home|about|about us|contact|contact us|privacy|terms|cookies?|login|log in|sign in|sign up|register|careers?|jobs|blog|news|"
                       r"search|menu|apply|apply now|learn more|read more|view all|see all|next|previous|back|benefits|our team|life at .*|faqs?|help|"
                       r"teams?|locations?|students?|graduates?|culture|diversity.*|saved jobs|job alerts?|share|linkedin|facebook|twitter|instagram|youtube|"
                       r"skip to .*|show more|load more|meet our .*|where we.re hiring|partner.*|find a partner|.* jobs \d[\d,]* open jobs)$", re.I)
LIST_LINK = re.compile(r"\b(view|see|search|browse|explore|find|all|open|current|available|our|latest)\b.{0,30}\b(jobs?|roles?|positions?|openings?|vacanc(?:y|ies)|opportunit(?:y|ies))\b|"
                       r"\bjob (search|openings?|board|listings?|opportunities)\b|\b(open|current) (roles|positions|vacancies)\b|^(careers?|jobs|vacancies|work with us|join us|join our team)$", re.I)
ATS_HOSTS = re.compile(r"greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|myworkdayjobs\.com|icims\.com|successfactors|pageuppeople\.com|"
                       r"taleo\.net|teamtailor\.com|bamboohr\.com|jobvite\.com|recruitee\.com|breezy\.hr|livehire\.com|elmotalent|expr3ss|jobadder\.com|"
                       r"applynow\.net\.au|bigredsky\.com|oraclecloud\.com|csod\.com|avature\.net|personio|rippling\.com|dayforcehcm\.com|adp\.com|eightfold\.ai|phenompeople|seek\.com", re.I)


def _shape(href: str) -> tuple[str, str]:
    """(host, the path with the parts that change from job to job taken out): links to jobs on one list share it."""
    from urllib.parse import urlsplit
    u = urlsplit(href)
    parts = [p for p in u.path.split("/") if p]
    fixed = []
    for p in parts:
        if re.search(r"\d{3,}|[0-9a-f]{8}-[0-9a-f]{4}|%", p) or len(p) > 28 or p.count("-") >= 2:
            break
        fixed.append(p.lower())
    if len(fixed) == len(parts) and parts and not u.query:
        fixed = fixed[:-1]   # /careers/senior-engineer: the last part is the job
    return u.netloc.lower(), "/" + "/".join(fixed) + ("/" if fixed else "")


def job_group(links: list[dict]) -> tuple[str, list[dict]] | None:
    """The links that are individual jobs, with a selector that matches them: (selector, links). None when no group looks like one."""
    groups: dict[tuple[str, str, str], dict[str, dict]] = {}
    for a in links:
        text, href = str(a.get("text") or ""), str(a.get("href") or "").split("#")[0]
        if not href or len(text) < 4 or NAV_WORDS.match(text):
            continue
        host, path = _shape(href)
        key = re.search(r"[?&](gh_jid|jobid|job_id|jid|reqid|requisitionid|vacancyid)=", href, re.I)
        groups.setdefault((host, path, key.group(1).lower() if key else ""), {}).setdefault(href, {"text": text, "href": href})
    best: tuple[float, str, list[dict]] | None = None
    for (host, path, key), found in groups.items():
        items = list(found.values())
        if len(items) < 2 or (path == "/" and not key) or re.search(r"partner|blog|news|press|product|solution|event|resource|customer", path):
            continue
        titled = sum(1 for a in items if JOB_WORDS.search(a["text"]) and len(a["text"]) <= 120)
        pathy = bool(JOB_PATH.search(path) or key or ATS_HOSTS.search(host))
        share = titled / len(items)
        if titled < 2 or share < (0.3 if pathy else 0.6):
            continue
        score = titled * (1.5 if pathy else 1.0) * (0.5 + share)
        selector = f'a[href*="{key}="]' if key else f'a[href*="{path}"]'
        if best is None or score > best[0]:
            best = (score, selector, items)
    return (best[1], best[2]) if best else None


def _frames(page: Any) -> list[Any]:
    return list(getattr(page, "frames", None) or [page])


def _everything(page: Any) -> list[dict]:
    """The links of the page and of the frames inside it (many job lists are another site's frame)."""
    out: list[dict] = []
    for f in _frames(page):
        try:
            out += f.evaluate(ALL_LINKS_JS)
        except Exception:  # noqa: BLE001 - a frame that went away or refuses scripts
            continue
    return out


def _settle(page: Any) -> None:
    """Lets a list drawn by script arrive, and scrolls so one that loads as it is reached shows more."""
    page.wait_for_timeout(2500)
    try:
        for _ in range(3):
            page.mouse.wheel(0, 4000)
            page.wait_for_timeout(600)
    except Exception:  # noqa: BLE001
        pass


def explore(page: Any, seen: list[str], verify: Callable[[str, str], int]) -> dict | None:
    """The job list found by code, from the page that is open: {feed} or {recipe, roles}; None when nothing looks like one."""
    def here() -> dict | None:
        frames = "\n".join(str(getattr(f, "url", "")) for f in _frames(page))
        for ats, slug in detect(page.content() + "\n" + frames + "\n" + "\n".join(seen)):
            if verify(ats, slug) > 0:
                return {"feed": (ats, slug)}
        links = _everything(page)
        got = job_group(links)
        if got:
            selector, items = got
            main = getattr(page, "main_frame", page)
            frame_url = next((f.url for f in _frames(page) if f is not main and str(getattr(f, "url", "")).startswith("http")
                              and any(a["href"] == items[0]["href"] for a in _safe(f))), "")
            return {"recipe": {"jobs_url": frame_url or page.url, "link_selector": selector, "note": "found by code from the shape of the links",
                               "learned": date.today().isoformat()},
                    "roles": [{"title": a["text"], "href": a["href"], "card": a["text"]} for a in items[:300]], "links": links}
        return {"links": links}

    first = here() or {}
    if first.get("feed") or first.get("recipe"):
        return first
    start = page.url
    ranked = sorted({a["href"].split("#")[0]: a for a in first.get("links", []) if a["href"].split("#")[0].rstrip("/") != start.rstrip("/")
                     and (LIST_LINK.search(a["text"]) or ATS_HOSTS.search(a["href"]))}.values(),
                    key=lambda a: (0 if ATS_HOSTS.search(a["href"]) else 1, 0 if re.search(r"job|role|position|opening|vacanc", a["text"], re.I) else 1, len(a["href"])))
    for a in ranked[:4]:
        try:
            seen.clear()
            page.goto(a["href"], wait_until="domcontentloaded", timeout=30000)
            _settle(page)
        except Exception:  # noqa: BLE001
            continue
        got = here() or {}
        if got.get("feed") or got.get("recipe"):
            return got
    return None


def _safe(frame: Any) -> list[dict]:
    try:
        return frame.evaluate(ALL_LINKS_JS)
    except Exception:  # noqa: BLE001
        return []


SEARCH_BOX = ("input[type=search], input[name*=keyword i], input[id*=keyword i], input[placeholder*=keyword i], input[name=q], input[name=query], "
              "input[name*=search i], input[id*=search i], input[placeholder*=search i], input[aria-label*=search i], input[placeholder*='job title' i], input[aria-label*=keyword i]")


def search(page: Any, word: str) -> bool:
    """Types a word into the job list's own search box and waits for the results (user, 2026-12-19: big employers open on
    every job in the world; "software" has to be asked for). False when the page has no box to type in."""
    for f in _frames(page):
        try:
            for box in f.locator(SEARCH_BOX).all()[:6]:
                if not box.is_visible() or not box.is_editable():
                    continue
                box.fill(word, timeout=4000)
                box.press("Enter", timeout=4000)
                try:
                    page.wait_for_load_state("domcontentloaded", timeout=8000)
                except Exception:  # noqa: BLE001 - results drawn in place
                    pass
                _settle(page)
                return True
        except Exception:  # noqa: BLE001
            continue
    return False


def listed_now(page: Any, recipe: dict) -> list[dict]:
    """The roles on the page as it stands, by the recipe's selector in every frame, else by the shape of the links."""
    out: list[dict] = []
    for f in _frames(page):
        try:
            out += [r for r in f.evaluate(APPLY_JS, recipe["link_selector"]) if r["title"] and r["href"]]
        except Exception:  # noqa: BLE001
            continue
    if not out:
        got = job_group(_everything(page))
        out = [{"title": a["text"], "href": a["href"], "card": a["text"]} for a in got[1]] if got else []
    seen_href: set[str] = set()
    return [r for r in out if not (r["href"] in seen_href or seen_href.add(r["href"]))]

# The longest of the page's main parts, the whole page when none holds a posting (Arm, 2026-12-19: an empty <main> came
# first and four roles were kept with no description).
DETAIL_JS = """() => { const tidy = (el) => (el.innerText || '').replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').trim();
  let best = '';
  for (const el of document.querySelectorAll('main, article, [role=main], #content, .content')) { const t = tidy(el); if (t.length > best.length) best = t }
  if (best.length < 400 && document.body) best = tidy(document.body);
  return best.slice(0, 12000) }"""
DETAIL_LEAST = 200   # fewer characters than this is not a posting
# A site's refusal is not a posting (user, 2026-12-19: SEEK's "Sorry, you have been blocked" page became a job description)
REFUSED = re.compile(r"you have been blocked|cloudflare ray id|verify(ing)? (that )?you are (a )?human|are you a robot|access denied|"
                     r"unusual (activity|traffic)|enable javascript and cookies|checking your browser|captcha|pardon our interruption|"
                     r"sign in to (view|see|continue|create)|join linkedin|page (was )?not found|no longer (available|accepting)", re.I)


def refused(text: str) -> bool:
    """A page that stood in for the posting: a bot check, a block, a sign-in wall, a closed job. Looked for near the top."""
    return bool(REFUSED.search((text or "")[:1500]))


def detail(page: Any, href: str) -> str:
    """The words of one posting, for the pre-score and the model (a list gives only a title). "" when it cannot be read."""
    try:
        page.goto(href, wait_until="domcontentloaded", timeout=25000)
        best = ""
        for _ in range(5):   # a posting drawn by script arrives late: look again for up to about 8 s
            page.wait_for_timeout(1500)
            best = page.evaluate(DETAIL_JS)
            if not isinstance(best, str) or len(best) < DETAIL_LEAST:
                # only when the page itself holds no posting: an embedded frame's (a consent or chat frame can be longer
                # than the posting, so the frames never win over the page)
                texts = []
                for f in _frames(page):
                    if f is not getattr(page, "main_frame", page):
                        try:
                            texts.append(f.evaluate(DETAIL_JS))
                        except Exception:  # noqa: BLE001 - a frame that went away
                            pass
                best = max((t for t in texts if isinstance(t, str)), key=len, default="")
            if len(best) >= DETAIL_LEAST:
                return "" if refused(best) else best
        return ""
    except Exception:  # noqa: BLE001
        return ""


# LinkedIn shows a posting's words without a sign-in at this address (the job's own page asks to sign in)
LINKEDIN_JOB = re.compile(r"linkedin\.com/(?:comm/)?jobs/view/(?:[^/?#]*-)?(\d{6,})", re.I)
LINKEDIN_WORDS = """() => { const el = document.querySelector('.show-more-less-html__markup, .description__text');
  return el ? (el.innerText || '').replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 12000) : '' }"""


def read_posting(url: str) -> str:
    """One posting's words, read in a hidden browser of its own (the page's "Read the posting again"). "" when unreadable,
    and for a search link, which is a list of other jobs and not a posting."""
    if not re.match(r"https?://", url or "", re.I) or re.search(r"linkedin\.com/jobs/search|seek\.com(\.au)?/[^/]*-jobs", url, re.I):
        return ""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        try:
            b = pw.chromium.launch(channel="chrome", headless=True)
        except Exception:  # noqa: BLE001 - no Chrome installed: Playwright's own Chromium, if it was downloaded
            b = pw.chromium.launch(headless=True)
        try:
            page = b.new_page(viewport={"width": 1280, "height": 900})
            if (m := LINKEDIN_JOB.search(url)):
                page.goto(f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{m.group(1)}", wait_until="domcontentloaded", timeout=25000)
                page.wait_for_timeout(800)
                text = page.evaluate(LINKEDIN_WORDS)
                return text if isinstance(text, str) and len(text) >= DETAIL_LEAST else ""
            return detail(page, url)
        finally:
            b.close()


RELEARN_DAYS = 14   # a recipe that lists nothing is learned again at most this often: a company may simply have no openings


def _learn(page: Any, company: dict, ask: Callable[[str, str], str], failed: dict | None = None) -> dict | None:
    """Asks the model once for the recipe, from the links of the page that is open. `failed`: the recipe that stopped working."""
    links = page.evaluate(LINKS_JS)
    hint = (f"\nAn earlier answer no longer finds any job links (the site may have changed): jobs_url {failed['jobs_url']}, "
            f"link_selector {failed['link_selector']}. Answer afresh from the links below.") if failed else ""
    reply = ask(LEARN, f"Company: {company.get('name')}\nPage: {page.url}{hint}\nLinks:\n" + "\n".join(f"{a['text']} -> {a['href']}" for a in links[:250]))
    m = re.search(r"\{.*\}", reply, re.S)
    r = json.loads(m.group(0)) if m else {}
    if not (r.get("jobs_url") and r.get("link_selector")):
        return None
    return {"jobs_url": urljoin(page.url, r["jobs_url"]), "link_selector": str(r["link_selector"])[:200], "note": str(r.get("note", ""))[:200],
            "learned": date.today().isoformat()}


def _listed(page: Any, recipe: dict, seen: list[str], verify: Callable[[str, str], int]) -> tuple[tuple[str, str] | None, list[dict]]:
    """Follows a recipe: (a job feed found on the list page, or None; the roles its selector matches)."""
    if recipe["jobs_url"].rstrip("/") != page.url.rstrip("/"):
        seen.clear()
        page.goto(recipe["jobs_url"], wait_until="domcontentloaded", timeout=30000)
        _settle(page)
        for ats, slug in detect(page.content() + "\n" + "\n".join(seen)):
            if verify(ats, slug) > 0:
                return (ats, slug), []
    out: list[dict] = []
    for f in _frames(page):   # a list inside another site's frame counts too
        try:
            out += [r for r in f.evaluate(APPLY_JS, recipe["link_selector"]) if r["title"] and r["href"]]
        except Exception:  # noqa: BLE001
            if f is page:
                raise
    return None, out


def _due(recipe: dict, today: date) -> bool:
    try:
        return (today - date.fromisoformat(str(recipe.get("relearned") or ""))).days >= RELEARN_DAYS
    except ValueError:
        return True


def visit(page: Any, company: dict, verify: Callable[[str, str], int], ask: Callable[[str, str], str] | None,
          log: Callable[[str], None], words: tuple[str, ...] = ("software", "developer")) -> dict:
    """One careers site. Returns {feed: (ats, slug) | None, recipe: dict | None, roles: [{title, url, card}], note}."""
    url = company.get("careers_url") or ""
    seen: list[str] = []
    page.on("request", lambda r: seen.append(r.url))
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        _settle(page)
    except Exception as e:  # noqa: BLE001
        return dict(feed=None, recipe=None, roles=[], note=f"careers page did not open ({type(e).__name__})")
    text = page.content() + "\n" + "\n".join(seen)
    for ats, slug in detect(text):
        if verify(ats, slug) > 0:
            return dict(feed=(ats, slug), recipe=None, roles=[], note=f"job feed found: {ats} {slug.split('|')[-1]}")
    # the member's own recipe, else the one the repository has for this employer (recipes.py)
    recipe = recipe_of(company.get("site_how") or "") or recipes.known(company)
    kept = recipe is not None   # learned at an earlier scan, so it may have gone stale
    feed, roles, failed = None, [], ""
    if recipe is not None:
        try:
            feed, roles = _listed(page, recipe, seen, verify)
        except Exception as e:  # noqa: BLE001
            failed = type(e).__name__
        if feed:
            return dict(feed=feed, recipe=recipe, roles=[], note=f"job feed found: {feed[0]} {feed[1].split('|')[-1]}")
    how = ""
    if not roles:
        # By code first (user, 2026-12-19): the job list is found from the shape of the page's links, following
        # "View all jobs" one step; a model is asked only when that finds nothing.
        try:
            if page.url.rstrip("/") != url.rstrip("/"):
                seen.clear()
                page.goto(url, wait_until="domcontentloaded", timeout=30000)
                _settle(page)
            got = explore(page, seen, verify)
        except Exception:  # noqa: BLE001
            got = None
        if got and got.get("feed"):
            feed = got["feed"]
            return dict(feed=feed, recipe=recipe, roles=[], note=f"job feed found: {feed[0]} {feed[1].split('|')[-1]}")
        if got and got.get("recipe"):
            recipe, roles, failed, how = got["recipe"], got["roles"], "", " (list found by code)"
            recipes.remember(company, recipe)
            log(f"{company.get('name')}: found the page that lists its open jobs")
    if recipe is None and ask is not None:
        try:
            seen.clear()
            page.goto(url, wait_until="domcontentloaded", timeout=30000)
            _settle(page)
            recipe = _learn(page, company, ask)
            if recipe:
                feed, roles = _listed(page, recipe, seen, verify)
                if feed:
                    return dict(feed=feed, recipe=recipe, roles=[], note=f"job feed found: {feed[0]} {feed[1].split('|')[-1]}")
                if not roles and recipe["jobs_url"].rstrip("/") != url.rstrip("/"):
                    # the model saw only the first page: asked once more with the links of the list page itself
                    again = _learn(page, company, ask, recipe)
                    if again:
                        feed, more = _listed(page, again, seen, verify)
                        if feed:
                            return dict(feed=feed, recipe=again, roles=[], note=f"job feed found: {feed[0]} {feed[1].split('|')[-1]}")
                        if more:
                            recipe, roles = again, more
                recipes.remember(company, recipe)
                log(f"{company.get('name')}: the AI model worked out where its open jobs are listed")
        except Exception as e:  # noqa: BLE001 - a failed lesson leaves the site for the next scan
            if type(e).__name__ == "Stopped":
                raise
            if recipe is None:
                return dict(feed=None, recipe=None, roles=[], note=f"could not learn the site ({type(e).__name__})")
    if recipe is None:
        # said, or a site that could not be worked out left no line at all (user, 2026-12-19: "i no longer see the logs")
        log(f"{company.get('name')}: could not find where its open jobs are listed" + (", even with the AI model" if ask is not None else "") + ". A later scan tries again.")
        return dict(feed=None, recipe=None, roles=[], note="no job list found")
    # A kept recipe that lists nothing may be out of date (user, 2026-12-19): the site is learned again, at most every
    # RELEARN_DAYS, and the new recipe replaces the old one only when it lists roles.
    today = date.today()
    if kept and not roles and ask is not None and _due(recipe, today):
        old = recipe
        recipe = {**old, "relearned": today.isoformat()}
        try:
            seen.clear()
            page.goto(url, wait_until="domcontentloaded", timeout=30000)
            page.wait_for_timeout(2500)
            fresh = _learn(page, company, ask, old)
            if fresh and (fresh["jobs_url"], fresh["link_selector"]) != (old["jobs_url"], old["link_selector"]):
                feed, again = _listed(page, fresh, seen, verify)
                if feed:
                    return dict(feed=feed, recipe=recipe, roles=[], note=f"job feed found: {feed[0]} {feed[1].split('|')[-1]}")
                if again:
                    recipe, roles, failed = {**fresh, "relearned": today.isoformat()}, again, ""
                    recipes.remember(company, fresh)
                    log(f"{company.get('name')}: its careers site changed, so the AI model found its open jobs again")
        except Exception as e:  # noqa: BLE001 - the old recipe stays; tried again after RELEARN_DAYS
            if type(e).__name__ == "Stopped":
                raise
    if failed and not roles:
        return dict(feed=None, recipe=recipe, roles=[], note=f"recipe failed ({failed})")
    # The list's own search (user, 2026-12-19): a big employer opens on every job in the world, so the search words are
    # typed into its search box and what comes back is added.
    searched = 0
    by_href = {r["href"]: r for r in roles}
    try:
        for w in words[:2]:
            if not search(page, w):
                break
            searched += 1
            for r in listed_now(page, recipe):
                by_href.setdefault(r["href"], r)
    except Exception as e:  # noqa: BLE001 - the plain list stays
        if type(e).__name__ == "Stopped":
            raise
    roles = list(by_href.values())
    return dict(feed=None, recipe=recipe, roles=roles, note=f"{len(roles)} roles listed{how}" + (f", {searched} searches" if searched else ""))


def pick_batch(companies: list[dict], n: int, first: list[str]) -> list[dict]:
    """Careers sites to visit this scan: named ones first, then never visited, then oldest visit; Sydney employers first."""
    pool = [c for c in companies if not c.get("ats") and c.get("careers_url")]
    order = {s: i for i, s in enumerate(first)}
    pool.sort(key=lambda c: (order.get(c.get("slug"), 99), c.get("site_checked") or "", 0 if c.get("sydney") else 1))
    return pool[:n]
