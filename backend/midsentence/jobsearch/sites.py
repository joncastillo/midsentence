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
        page.wait_for_timeout(2500)
        for ats, slug in detect(page.content() + "\n" + "\n".join(seen)):
            if verify(ats, slug) > 0:
                return (ats, slug), []
    return None, [r for r in page.evaluate(APPLY_JS, recipe["link_selector"]) if r["title"] and r["href"]]


def _due(recipe: dict, today: date) -> bool:
    try:
        return (today - date.fromisoformat(str(recipe.get("relearned") or ""))).days >= RELEARN_DAYS
    except ValueError:
        return True


def visit(page: Any, company: dict, verify: Callable[[str, str], int], ask: Callable[[str, str], str] | None,
          log: Callable[[str], None]) -> dict:
    """One careers site. Returns {feed: (ats, slug) | None, recipe: dict | None, roles: [{title, url, card}], note}."""
    url = company.get("careers_url") or ""
    seen: list[str] = []
    page.on("request", lambda r: seen.append(r.url))
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=30000)
        page.wait_for_timeout(2500)
    except Exception as e:  # noqa: BLE001
        return dict(feed=None, recipe=None, roles=[], note=f"careers page did not open ({type(e).__name__})")
    text = page.content() + "\n" + "\n".join(seen)
    for ats, slug in detect(text):
        if verify(ats, slug) > 0:
            return dict(feed=(ats, slug), recipe=None, roles=[], note=f"job feed found: {ats} {slug.split('|')[-1]}")
    # the member's own recipe, else the one the repository has for this employer (recipes.py)
    recipe = recipe_of(company.get("site_how") or "") or recipes.known(company)
    kept = recipe is not None   # learned at an earlier scan, so it may have gone stale
    if recipe is None and ask is not None:
        try:
            recipe = _learn(page, company, ask)
            if recipe:
                recipes.remember(company, recipe)
                log(f"{company.get('name')}: learned how to list its jobs")
        except Exception as e:  # noqa: BLE001 - a failed lesson leaves the site for the next scan
            if type(e).__name__ == "Stopped":
                raise
            return dict(feed=None, recipe=None, roles=[], note=f"could not learn the site ({type(e).__name__})")
    if recipe is None:
        return dict(feed=None, recipe=None, roles=[], note="no job list found")
    feed, roles, failed = None, [], ""
    try:
        feed, roles = _listed(page, recipe, seen, verify)
    except Exception as e:  # noqa: BLE001
        failed = type(e).__name__
    if feed:
        return dict(feed=feed, recipe=recipe, roles=[], note=f"job feed found: {feed[0]} {feed[1].split('|')[-1]}")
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
                    log(f"{company.get('name')}: its site changed, learned again how to list its jobs")
        except Exception as e:  # noqa: BLE001 - the old recipe stays; tried again after RELEARN_DAYS
            if type(e).__name__ == "Stopped":
                raise
    if failed and not roles:
        return dict(feed=None, recipe=recipe, roles=[], note=f"recipe failed ({failed})")
    return dict(feed=None, recipe=recipe, roles=roles, note=f"{len(roles)} roles listed")


def pick_batch(companies: list[dict], n: int, first: list[str]) -> list[dict]:
    """Careers sites to visit this scan: named ones first, then never visited, then oldest visit; Sydney employers first."""
    pool = [c for c in companies if not c.get("ats") and c.get("careers_url")]
    order = {s: i for i, s in enumerate(first)}
    pool.sort(key=lambda c: (order.get(c.get("slug"), 99), c.get("site_checked") or "", 0 if c.get("sydney") else 1))
    return pool[:n]
