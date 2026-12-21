"""Local, per-scan channel to the MidSentence Jobs extension."""
import secrets
import threading
from datetime import date
from urllib.parse import urlencode, urlsplit

from fastapi.responses import HTMLResponse, JSONResponse

from . import boards, browser

PATH = "/jobsearch/connect"
ORIGIN = "http://127.0.0.1:8766"
HOSTS = {"seek": "www.seek.com.au", "linkedin": "www.linkedin.com", "glassdoor": "www.glassdoor.com.au"}
active = {}


async def connect(request):
    if not request.client or request.client.host != "127.0.0.1" or request.headers.get("host") != ORIGIN[7:]:
        return JSONResponse({}, 403)
    if request.method == "GET":
        return HTMLResponse("""<!doctype html><title>MidSentence Jobs</title><h1>MidSentence Jobs</h1>
        <p>Waiting for the MidSentence Jobs extension. If this message stays here, load the extension in this profile and retry the scan.</p>""",
                            headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
                                     "Content-Security-Policy": "default-src 'none'; connect-src 'self'; frame-ancestors 'none'"})
    if request.method != "POST" or request.headers.get("origin") != ORIGIN:
        return JSONResponse({}, 403)
    session = active.get(request.headers.get("x-ms-scan", ""))
    if not session:
        return JSONResponse({"finished": True})
    if int(request.headers.get("content-length") or 999999) > 250000:
        return JSONResponse({}, 413)
    data = await request.json()
    with session.lock:
        if session.command and data.get("seq") == session.command["seq"]:
            session.result = data.get("result")
            session.command = None
            session.ready.set()
        return JSONResponse(session.command or {})


class Session:
    def __init__(self, profile, stop):
        self.profile, self.stop = profile, stop
        self.key = secrets.token_urlsafe(32)
        self.lock = threading.Lock()
        self.ready = threading.Event()
        self.seq = 0
        self.command = None
        self.links = set()

    def close(self):
        active.pop(self.key, None)

    def read(self, url, detail=False):
        with self.lock:
            self.seq += 1
            self.ready.clear()
            self.command = dict(seq=self.seq, url=url, detail=detail)
        if self.seq == 1:
            active[self.key] = self
            if not browser.open_chrome_profile(self.profile, ORIGIN + PATH + "#" + self.key):
                raise RuntimeError("Choose an available Chrome profile in Jobs.")
        for _ in range(90):
            if self.stop and self.stop.is_set():
                from .runner import Stopped
                raise Stopped()
            if self.ready.wait(.5):
                if not isinstance(self.result, dict) or self.result.get("error"):
                    reasons = {
                        "signin": "The board opened a sign-in page in the selected profile.",
                        "redirect": "The board redirected away from the requested search or vacancy.",
                        "access": "MidSentence Jobs needs site access in the selected profile.",
                        "results": "The extension could not identify job listings on the search page.",
                        "description": "The extension could not identify the selected job description.",
                    }
                    code = self.result.get("error") if isinstance(self.result, dict) else None
                    raise boards.BoardUnavailable(reasons.get(str(code), "The extension could not read the job board page."))
                return self.result
        raise RuntimeError("Chrome did not respond. Load MidSentence Jobs in the selected profile and retry.")

    def search(self, kind, keyword, seek_area, area, days, keep):
        base = "https://" + HOSTS[kind]
        path = {
            "seek": f"/{boards._slug(keyword)}-jobs/in-{boards._slug(seek_area)}?" + urlencode(dict(daterange=days, sortmode="ListedDate")),
            "linkedin": "/jobs/search/?" + urlencode(dict(keywords=keyword, location=area, f_TPR=f"r{days * 86400}")),
            "glassdoor": "/Job/jobs.htm?" + urlencode({"sc.keyword": keyword, "locKeyword": area, "fromAge": days}),
        }[kind]
        rows = []
        for item in self.read(base + path)["jobs"][:40]:
            # SEEK redirects to au.seek.com. Keep the address older rows have, so a job is stored once.
            url = item["url"].replace("https://au.seek.com/", "https://www.seek.com.au/", 1)
            parts = urlsplit(url)
            if parts.scheme != "https" or parts.netloc != HOSTS[kind]:
                continue
            title, location, company = (item[k][:250] for k in ("title", "location", "company"))
            if not keep(title, location, company):
                continue
            self.links.add(url)
            listed = item.get("listed")
            rows.append(dict(title=title, company=company, location=location, url=url, direct=False,
                             source=kind, company_slug="", description=item.get("description", "")[:200000],
                             posted=boards.listed_to_date(listed, date.today()) if listed else ""))
        return rows
