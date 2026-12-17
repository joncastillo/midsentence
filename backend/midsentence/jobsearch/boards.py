"""Job boards read in a MidSentence Chrome profile: SEEK, LinkedIn, I Work for NSW, APSJobs. Code only: each board's
list is read from its page (or its own JSON), filtered by the rules, and only shortlisted roles are opened for the text.
A board that fails, asks for a CAPTCHA or "verify your browser" is skipped and named in the log; nothing gets around it."""
from __future__ import annotations

import html
import re
from datetime import date, datetime, timedelta
from typing import Any, Callable
from urllib.parse import quote

Keep = Callable[[str, str, str], bool]  # (title, location, company) -> passes the rules
Log = Callable[[str], None]
CHECK = re.compile(r"attention required!|verify you are human|verify your browser|security check|captcha|unusual traffic", re.I)


class BoardUnavailable(RuntimeError):
    """The scan must leave this search available for retry."""


def _blocked(page: Any) -> bool:
    try:
        return bool(CHECK.search(page.title() + " " + page.inner_text("body")[:2000]))
    except Exception:  # noqa: BLE001
        return False


def _slug(words: str) -> str:
    return re.sub(r"[^a-z0-9+]+", "-", words.lower()).strip("-").replace("+", "%2B")


SEEK_JS = """async ([paths, days]) => {
  const out = {};
  for (const path of paths) for (const pg of [1, 2]) {
    const response = await fetch(`${path}?daterange=${days}&sortmode=ListedDate&page=${pg}`);
    if (!response.ok) return {blocked: response.status};
    const h = await response.text();
    const d = new DOMParser().parseFromString(h, 'text/html');
    d.querySelectorAll('article').forEach(a => {
      const g = s => { const e = a.querySelector(`[data-automation="${s}"]`); return e ? e.innerText.trim() : '' };
      const t = a.querySelector('[data-automation="jobTitle"]'); if (!t) return;
      const id = (t.getAttribute('href') || '').split('?')[0].replace('/job/', '');
      out[id] = { id, title: t.innerText.trim(), company: g('jobCompany'), location: g('jobLocation'), listed: g('jobListingDate'), contract: /Contract/.test(a.innerText) };
    });
  }
  return Object.values(out);
}"""
SEEK_DETAIL_JS = """async (ids) => {
  const out = {};
  for (const id of ids) {
    const d = new DOMParser().parseFromString(await fetch('/job/' + id).then(r => r.text()), 'text/html');
    const g = s => { const e = d.querySelector(`[data-automation="${s}"]`); return e ? e.innerText.replace(/\\s+/g, ' ').trim() : '' };
    out[id] = { salary: g('job-detail-salary'), type: g('job-detail-work-type'), location: g('job-detail-location'), desc: g('jobAdDetails') };
  }
  return out;
}"""


def listed_to_date(listed: str, today: date) -> str:
    """SEEK's "3h ago", "2d ago", "1m ago" as a date."""
    m = re.search(r"(\d+)\s*([mhd])", listed or "")
    if not m:
        return today.isoformat()
    n, unit = int(m.group(1)), m.group(2)
    return (today - timedelta(days=n if unit == "d" else 0)).isoformat() if unit != "m" or n < 60 else today.isoformat()


def seek(page: Any, keywords: list[str], where: str, days: int, keep: Keep, log: Log, limit: int = 40) -> list[dict]:
    response = page.goto("https://www.seek.com.au/", wait_until="domcontentloaded")
    if (response and not response.ok) or _blocked(page):
        raise BoardUnavailable("SEEK denied access. Check the site in the selected Chrome profile.")
    paths = [f"/{_slug(k)}-jobs/in-{_slug(where)}" for k in keywords]
    cards = page.evaluate(SEEK_JS, [paths, days])
    if isinstance(cards, dict) and "blocked" in cards:
        raise BoardUnavailable(f"SEEK returned HTTP {cards['blocked']}. Try again later.")
    today = date.today()
    short = [c for c in cards if keep(c["title"], c["location"], c["company"])][:limit]
    detail = page.evaluate(SEEK_DETAIL_JS, [c["id"] for c in short]) if short else {}
    out = []
    for c in short:
        d = detail.get(c["id"], {})
        out.append(dict(company=c["company"], title=c["title"], location=d.get("location") or c["location"], url=f"https://www.seek.com.au/job/{c['id']}",
                        posted=listed_to_date(c["listed"], today), salary=d.get("salary", ""), commitment="contract" if c["contract"] or "Contract" in d.get("type", "") else "",
                        description=d.get("desc", ""), source="SEEK", direct=False))
    log(f"SEEK: {len(cards)} listed, {len(out)} passed the rules")
    return out


LI_CARD = re.compile(r'data-entity-urn="urn:li:jobPosting:(\d+)".*?base-search-card__title">\s*([^<]+?)\s*<.*?base-search-card__subtitle">.*?>\s*([^<]+?)\s*<.*?'
                     r'job-search-card__location">\s*([^<]+?)\s*<.*?(?:datetime="(\d{4}-\d{2}-\d{2})")?', re.S)


def linkedin_cards(text: str) -> list[dict]:
    out = []
    for li in text.split("<li")[1:]:
        m = LI_CARD.search(li)
        if m:
            d = re.search(r'datetime="(\d{4}-\d{2}-\d{2})"', li)
            out.append(dict(id=m.group(1), title=html.unescape(m.group(2)), company=html.unescape(m.group(3)), location=html.unescape(m.group(4)), posted=d.group(1) if d else ""))
    return out


def linkedin(request: Any, keywords: list[str], where: str, days: int, keep: Keep, log: Log, limit: int = 40) -> list[dict]:
    """LinkedIn's public job search pages, read with the profile's cookies (`request` is the context's request client)."""
    seen: dict[str, dict] = {}
    for k in keywords:
        for start in (0, 25):
            r = request.get(f"https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords={quote(k)}&location={quote(where)}"
                            f"&f_TPR=r{days * 86400}&start={start}", timeout=20000)
            if not r.ok:
                if not seen:
                    raise BoardUnavailable(f"LinkedIn returned HTTP {r.status}. Try again later.")
                log(f"LinkedIn answered {r.status}: skipped the rest")
                break
            for c in linkedin_cards(r.text()):
                seen[c["id"]] = c
    short = [c for c in seen.values() if keep(c["title"], c["location"], c["company"])][:limit]
    out = []
    for c in short:
        desc = ""
        r = request.get(f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{c['id']}", timeout=20000)
        if r.ok:
            m = re.search(r'show-more-less-html__markup[^>]*>(.*?)</div>', r.text(), re.S)
            desc = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", m.group(1)))).strip() if m else ""
        out.append(dict(company=c["company"], title=c["title"], location=c["location"], url=f"https://www.linkedin.com/jobs/view/{c['id']}/",
                        posted=c["posted"], description=desc, source="LinkedIn", direct=False))
    log(f"LinkedIn: {len(seen)} listed, {len(out)} passed the rules")
    return out


IWFN_JS = """() => [...document.querySelectorAll('main a[href*="/job/"]')].map(x => {
  let c = x; for (let i = 0; i < 6 && c.parentElement; i++) { c = c.parentElement; if (/Closing date/.test(c.innerText)) break }
  return { href: x.getAttribute('href').split('?')[0], text: c.innerText }
})"""


def iworkfornsw(page: Any, keywords: list[str], keep: Keep, log: Log, limit: int = 20) -> list[dict]:
    """NSW government roles. The site shows no posting date: kept as "date unknown"."""
    seen: dict[str, dict] = {}
    for k in keywords:
        kw = quote(k.split()[0].lower())
        page.goto(f"https://iworkfor.nsw.gov.au/jobs/{kw}/all-agencies/all-organisations-entities/all-categories/all-locations/all-worktypes?keyword={kw}",
                  wait_until="domcontentloaded")
        page.wait_for_timeout(3000)
        if _blocked(page):
            raise BoardUnavailable("I Work for NSW asked for a browser check.")
        for row in page.evaluate(IWFN_JS):
            lines = [x.strip() for x in row["text"].split("\n") if x.strip()]
            if len(lines) < 2 or "Information and Communications Technology" not in row["text"]:
                continue
            get = lambda label: next((lines[i + 1] for i, x in enumerate(lines[:-1]) if x == label), "")  # noqa: E731
            seen[row["href"]] = dict(company=lines[0], title=lines[1], location=get("Location"), salary=get("Salary").replace("-", "") or "",
                                     commitment="contract" if "Temporary" in row["text"] or "Contract" in row["text"] else "", href=row["href"])
    out = []
    for r in [r for r in seen.values() if keep(r["title"], r["location"], r["company"])][:limit]:
        page.goto("https://iworkfor.nsw.gov.au" + r["href"], wait_until="domcontentloaded")
        page.wait_for_timeout(1500)
        desc = re.sub(r"\s+", " ", page.inner_text("main"))
        out.append(dict(company=r["company"], title=r["title"], location=r["location"] or "NSW", salary=r["salary"], commitment=r["commitment"],
                        url="https://iworkfor.nsw.gov.au" + r["href"], posted="", description=desc, source="I Work for NSW", direct=True))
    log(f"I Work for NSW: {len(seen)} technology roles listed, {len(out)} passed the rules")
    return out


APS_JS = """() => { const l = document.body.innerText.split('\\n').map(s => s.trim()).filter(Boolean); const out = [];
  for (let i = 0; i < l.length; i++) if (l[i].startsWith('Posted:')) {
    const at = (k) => { const j = l.indexOf(k, i); return j > 0 && j < i + 14 ? l[j + 1] : '' };
    out.push({ posted: l[i].slice(8), agency: l[i + 1], title: l[i + 2], salary: /\\$/.test(l[i + 3]) ? l[i + 3] : '', type: at('Opportunity Type'), level: at('APS Classification'), location: at('Location'), closes: at('Closing Date') }) }
  return out }"""


def apsjobs(page: Any, keywords: list[str], days: int, keep: Keep, log: Log) -> list[dict]:
    """Federal government roles, newest first, with a posting date."""
    seen: dict[str, dict] = {}
    cutoff = date.today() - timedelta(days=days)
    for k in keywords:
        page.goto(f"https://www.apsjobs.gov.au/s/job-search?searchString={quote(k)}", wait_until="domcontentloaded")
        page.wait_for_timeout(8000)
        if _blocked(page):
            raise BoardUnavailable("APSJobs asked for a browser check.")
        for r in page.evaluate(APS_JS):
            try:
                posted = datetime.strptime(r["posted"], "%d/%m/%Y").date()
            except ValueError:
                continue
            if posted >= cutoff:
                seen[f"{r['agency']}|{r['title']}"] = {**r, "posted": posted.isoformat()}
    out = [dict(company=r["agency"], title=r["title"], location=r["location"], salary=r["salary"], posted=r["posted"],
                commitment="contract" if "Non-Ongoing" in r["type"] and "Ongoing;" not in r["type"] else "",
                description=f"{r['agency']}. {r['level']}. {r['type']}. Closes {r['closes']}.",
                url=f"https://www.apsjobs.gov.au/s/job-search?searchString={quote(r['title'])}", source="APSJobs", direct=True)
           for r in seen.values() if keep(r["title"], r["location"], r["agency"])]
    log(f"APSJobs: {len(seen)} posted in {days} days, {len(out)} passed the rules")
    return out
