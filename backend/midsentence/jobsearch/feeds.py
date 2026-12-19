"""Public ATS job feeds, read over plain HTTP: no browser, no model. Ported from the Job Hunt scanner (jobscan.py)."""
from __future__ import annotations

import concurrent.futures as cf
import html
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import httpx

from .rules import mode_from, pay_text, salary_in_text, work_mode_of

ATS = ("greenhouse", "lever", "ashby", "smartrecruiters", "workable", "workday")
UA = {"User-Agent": "Mozilla/5.0 (MidSentence job search)", "Accept": "application/json"}


def _iso(ts: Any) -> datetime | None:
    if ts is None or ts == "":
        return None
    if isinstance(ts, (int, float)):
        return datetime.fromtimestamp(ts / 1000 if ts > 1e11 else ts, tz=timezone.utc)
    try:
        d = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def workday_posted(text: str | None, now: datetime) -> datetime | None:
    t = (text or "").lower()
    if "today" in t:
        return now
    if "yesterday" in t:
        return now - timedelta(days=1)
    m = re.search(r"(\d+)\+? days? ago", t)
    return now - timedelta(days=int(m.group(1))) if m else None


TAG = re.compile(r"</?[a-zA-Z][^>]*>")


def clean(t: str | None) -> str:
    """A posting's words, whole (never cut: user, 2026-12-16), laid out as the job site has them (user, 2026-12-19: the
    PDF made from one unbroken line was unreadable): a line a paragraph, "## " before a heading, "- " before a list item.
    Code only, so no word is added, dropped or changed."""
    t = t or ""
    if not TAG.search(t) and TAG.search(html.unescape(t)):
        t = html.unescape(t)   # markup that arrived escaped
    if TAG.search(t):
        t = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", t)
        t = re.sub(r"\s+", " ", t)
        # a paragraph that is nothing but bold words is the site's heading
        t = re.sub(r"(?i)<(p|div)\b[^>]*>\s*<(strong|b)\b[^>]*>\s*([^<]{2,80}?)\s*</\2>\s*</\1>", r"\n## \3\n", t)
        t = re.sub(r"(?i)<h[1-6]\b[^>]*>", "\n## ", t)
        t = re.sub(r"(?i)<li\b[^>]*>", "\n- ", t)
        t = re.sub(r"(?i)<br\s*/?>|</(p|div|li|h[1-6]|ul|ol|tr|section|table|blockquote)>|<(p|div|ul|ol|tr|section|blockquote)\b[^>]*>", "\n", t)
        t = re.sub(r"(?i)</t[dh]>", " ", t)
        t = TAG.sub("", t)
    lines = [re.sub(r"[ \t\xa0\u200b]+", " ", line).strip() for line in html.unescape(t).splitlines()]
    out: list[str] = []
    mark = ""
    for line in lines:
        if line in ("-", "##"):   # the marker and its words came on separate lines
            mark = line + " "
            continue
        if line:
            out.append(mark + line if not line.startswith(("- ", "## ")) else line)
            mark = ""
    return "\n".join(out)


class Feeds:
    def __init__(self, client: httpx.Client | None = None):
        self.http = client or httpx.Client(headers=UA, timeout=12, follow_redirects=True)

    def get(self, url: str, data: Any = None) -> Any:
        for attempt in range(2):  # one retry after a 429 (Workday limits bursts)
            r = self.http.post(url, json=data) if data is not None else self.http.get(url)
            if r.status_code == 429 and attempt == 0:
                time.sleep(3)
                continue
            r.raise_for_status()
            return r.json()
        return None

    def fetch(self, ats: str, slug: str, now: datetime, search_text: str = "software engineer") -> list[dict]:
        """Every posting of one board: title, location, url, posted (datetime or None), commitment, desc."""
        out: list[dict] = []
        if ats == "greenhouse":
            d = self.get(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true&pay_transparency=true")
            for j in d.get("jobs", []):
                loc = (j.get("location") or {}).get("name", "")
                offs = [o.get("name", "") for o in (j.get("offices") or []) if o.get("name")]
                if offs and not all(o.lower() in loc.lower() for o in offs):
                    loc = " / ".join(filter(None, [loc] + offs))
                pr = (j.get("pay_input_ranges") or [{}])[0]
                out.append(dict(title=j.get("title"), location=loc, url=j.get("absolute_url"),
                                posted=_iso(j.get("first_published") or j.get("updated_at")), desc=html.unescape(j.get("content") or ""),
                                salary=pay_text((pr.get("min_cents") or 0) / 100 or None, (pr.get("max_cents") or 0) / 100 or None, pr.get("currency_type") or "")))
        elif ats == "lever":
            for j in self.get(f"https://api.lever.co/v0/postings/{slug}?mode=json"):
                c = j.get("categories") or {}
                loc = " / ".join(filter(None, [c.get("location"), ", ".join(c.get("allLocations") or []), j.get("workplaceType")]))
                sr = j.get("salaryRange") or {}
                out.append(dict(title=j.get("text"), location=loc, url=j.get("hostedUrl"), posted=_iso(j.get("createdAt")),
                                commitment=c.get("commitment"), mode=mode_from(j.get("workplaceType")),
                                # the opening, then each of its lists under its own heading, then the closing: the whole posting
                                desc="".join(filter(None, [j.get("description") or j.get("descriptionPlain") or "",
                                                           *(f"<h3>{x.get('text') or ''}</h3><ul>{x.get('content') or ''}</ul>" for x in (j.get("lists") or [])),
                                                           j.get("additional") or j.get("additionalPlain") or ""])),
                                salary=pay_text(sr.get("min"), sr.get("max"), sr.get("currency") or "", {"per-year-salary": "a year", "per-hour-wage": "an hour"}.get(sr.get("interval") or "", ""))))
        elif ats == "ashby":
            for j in self.get(f"https://api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true").get("jobs", []):
                locs = [j.get("location") or ""] + [x.get("location", "") for x in (j.get("secondaryLocations") or [])]
                if j.get("isRemote"):
                    locs.append("Remote")
                out.append(dict(title=j.get("title"), location=" / ".join(filter(None, locs)), url=j.get("jobUrl"),
                                posted=_iso(j.get("publishedAt")), commitment=j.get("employmentType"), desc=j.get("descriptionHtml") or j.get("descriptionPlain") or "",
                                mode=mode_from(j.get("workplaceType")) or ("remote" if j.get("isRemote") else ""),
                                salary=str((j.get("compensation") or {}).get("scrapeableCompensationSalarySummary") or (j.get("compensation") or {}).get("compensationTierSummary") or "")[:120]))
        elif ats == "smartrecruiters":
            offset = 0
            while True:
                d = self.get(f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100&offset={offset}")
                for j in d.get("content", []):
                    lo = j.get("location") or {}
                    loc = ", ".join(filter(None, [lo.get("city"), lo.get("region"), lo.get("country"), "Remote" if lo.get("remote") else ""]))
                    out.append(dict(title=j.get("name"), location=loc, url=f"https://jobs.smartrecruiters.com/{slug}/{j.get('id')}",
                                    mode="hybrid" if lo.get("hybrid") else "remote" if lo.get("remote") else "",
                                    posted=_iso(j.get("releasedDate")), commitment=(j.get("typeOfEmployment") or {}).get("label")))
                offset += 100
                if offset >= d.get("totalFound", 0) or offset >= 1000:
                    break
        elif ats == "workable":
            for j in self.get(f"https://apply.workable.com/api/v1/widget/accounts/{slug}").get("jobs", []):
                loc = ", ".join(filter(None, [j.get("city"), j.get("state"), j.get("country"), "Remote" if j.get("telecommuting") else ""]))
                out.append(dict(title=j.get("title"), location=loc, url=j.get("url") or j.get("shortlink"), mode="remote" if j.get("telecommuting") else "",
                                posted=_iso(j.get("published_on") or j.get("created_at")), commitment=j.get("employment_type")))
        elif ats == "workday":
            host, tenant, site = slug.split("|")
            base = f"https://{host}/wday/cxs/{tenant}/{site}/jobs"
            offset = 0
            while offset < 200:
                posts = (self.get(base, data={"appliedFacets": {}, "limit": 20, "offset": offset, "searchText": search_text}) or {}).get("jobPostings", [])
                for j in posts:
                    out.append(dict(title=j.get("title"), location=j.get("locationsText", ""), url=f"https://{host}/{site}{j.get('externalPath', '')}",
                                    posted=workday_posted(j.get("postedOn"), now), wd_detail=f"https://{host}/wday/cxs/{tenant}/{site}{j.get('externalPath', '')}"))
                offset += 20
                if len(posts) < 20:
                    break
        else:
            raise ValueError(f"unknown job system {ats}")
        return out

    def workday_detail(self, url: str) -> dict:
        info = (self.get(url) or {}).get("jobPostingInfo", {})
        return dict(location=" / ".join(filter(None, [info.get("location")] + list(info.get("additionalLocations") or []))),
                    desc=info.get("jobDescription") or "", commitment=info.get("timeType"))

    def scan(self, companies: list[dict], keep: Callable[[str, str], bool], days: int,
             progress: Callable[..., None] = lambda *_a: None, limit: int = 0) -> tuple[list[dict], list[dict]]:
        """Roles from every company with a feed that `keep(title, location)` accepts and were posted in the last `days`.
        Returns (roles, status per company)."""
        now = datetime.now(timezone.utc)
        cutoff = now - timedelta(days=days)
        cos = [c for c in companies if c.get("ats") in ATS and c.get("ats_slug")]
        if limit > 0 and len(cos) > limit:   # the ones not read for longest first, so every scan covers a different part and all get their turn
            cos = sorted(cos, key=lambda c: c.get("last_checked") or "")[:limit]
        roles: list[dict] = []
        status: list[dict] = []

        wd = threading.Semaphore(2)   # Workday answers 429 to a burst: two at a time

        def one(c: dict) -> tuple[dict, list[dict] | None, str | None]:
            try:
                if c["ats"] == "workday":
                    with wd:
                        return c, self.fetch(c["ats"], c["ats_slug"], now), None
                return c, self.fetch(c["ats"], c["ats_slug"], now), None
            except Exception as e:  # noqa: BLE001 - one company's feed failing must not stop the scan
                return c, None, f"{type(e).__name__}: {e}"[:160]

        done = 0
        with cf.ThreadPoolExecutor(max_workers=32) as ex:
            for fut in cf.as_completed([ex.submit(one, c) for c in cos]):
                c, jobs, err = fut.result()
                done += 1
                if done % 5 == 0 or done == len(cos):
                    progress(f"Reading job feeds: {done} of {len(cos)} companies (last: {c.get('name')})", done, len(cos))
                if err is not None or jobs is None:
                    status.append(dict(slug=c.get("slug"), ok=False, error=err))
                    continue
                kept = 0
                for j in jobs:
                    title, loc, p = j.get("title") or "", j.get("location") or "", j.get("posted")
                    if p is None or p < cutoff or not keep(title, loc if not j.get("wd_detail") else ""):
                        continue
                    if j.get("wd_detail"):  # Workday lists "2 Locations": the posting has the real ones and the text
                        try:
                            j.update({k: v for k, v in self.workday_detail(j["wd_detail"]).items() if v})
                            loc = j.get("location") or loc
                        except Exception:  # noqa: BLE001
                            pass
                        if not keep(title, loc):
                            continue
                    kept += 1
                    roles.append(dict(company=c.get("name"), company_slug=c.get("slug"), title=title, location=loc, url=j.get("url") or "",
                                      posted=p.date().isoformat(), commitment=j.get("commitment") or "", description=clean(j.get("desc")),
                                      salary=j.get("salary") or salary_in_text(j.get("desc") or ""), work_mode=j.get("mode") or work_mode_of(loc, j.get("desc") or ""),
                                      source=f"{c['name']} careers feed", direct=True))
                status.append(dict(slug=c.get("slug"), ok=True, total=len(jobs), kept=kept))
        return roles, status

    def verify(self, ats: str, slug: str) -> int:
        """How many postings a guessed or detected feed has (0 when it does not answer)."""
        try:
            return len(self.fetch(ats, slug, datetime.now(timezone.utc)))
        except Exception:  # noqa: BLE001
            return 0
