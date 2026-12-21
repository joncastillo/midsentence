"""Run the unpacked extension against local fixtures, without visiting real job sites."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from queue import Queue
from urllib.parse import urlsplit

import pytest
from starlette.requests import Request

from midsentence.jobsearch import browser, profile_scan, runner


def test_missing_profile_never_falls_back(monkeypatch):
    monkeypatch.setattr(browser, "chrome_profiles", lambda: [])
    with pytest.raises(RuntimeError, match="available Chrome profile"):
        runner.run({"model": "codex", "my_chrome": True}, None, print, print)


def test_extension(tmp_path, monkeypatch):
    pw = pytest.importorskip("playwright.sync_api")
    extension = Path(__file__).resolve().parents[2] / "chrome-jobs"
    launched = Queue()
    monkeypatch.setattr(browser, "open_chrome_profile", lambda name, url: launched.put((name, url)) or True)
    monkeypatch.setattr(browser, "chrome_profiles", lambda: [{"dir": "Profile 2"}])
    session = profile_scan.Session("Profile 2", None)

    def route(r):
        req = r.request
        url = urlsplit(req.url)
        if url.hostname == "127.0.0.1":
            headers = dict(req.all_headers(), host=url.netloc)
            headers["content-length"] = str(len(req.post_data_buffer or b""))
            async def receive():
                return {"type": "http.request", "body": req.post_data_buffer or b""}
            request = Request(dict(type="http", client=("127.0.0.1", 1234), method=req.method,
                                   headers=[(k.encode(), v.encode()) for k, v in headers.items()]), receive)
            response = pool.submit(asyncio.run, profile_scan.connect(request)).result()
            r.fulfill(status=response.status_code, headers=dict(response.headers), body=response.body)
            return
        if url.hostname == "www.seek.com.au":
            r.fulfill(content_type="text/html", body="<script>location.replace(location.href.replace('www.seek.com.au','au.seek.com'))</script>")
            return
        if url.hostname not in (*profile_scan.HOSTS.values(), "au.seek.com"):
            r.abort()
            return
        path = {"www.linkedin.com": "/jobs/view/123/", "au.seek.com": "/job/456",
                "www.glassdoor.com.au": "/job-listing/test.htm?jl=789"}[url.hostname]
        if url.hostname == "www.linkedin.com":
            if "keywords=keyed" in url.query:
                r.fulfill(content_type="text/html", body="".join(f"""
                    <div role="button" componentkey="job-card-component-ref-{job_id}">
                    <p>Selected, Engineer (Verified job)Engineer</p><p>{company}</p><p>Sydney</p>
                    <button aria-label="Dismiss Engineer job"></button></div>""" for job_id, company in
                    [(123, "Example"), (456, "Another")]))
                return
            if "keywords=buttons" in url.query:
                r.fulfill(content_type="text/html", body="""
                    <div role="button" aria-pressed="true" onclick="show(123)">
                      <p>Engineer</p><p>Example</p><p>Sydney</p><button aria-label="Dismiss Engineer job">×</button></div>
                    <div role="button" onclick="show(456)">
                      <p>Engineer</p><p>Another</p><p>Melbourne</p><button aria-label="Dismiss Engineer job">×</button></div>
                    <section><a href="/company/example/life/">Example</a><a id="posting">Engineer</a></section>
                    <script>function show(id) {history.replaceState({}, '', '?keywords=buttons&currentJobId='+id);
                    document.getElementById('posting').href='/jobs/view/'+id+'/'} show(123)</script>""")
                return
            if "keywords=cards" in url.query:
                r.fulfill(content_type="text/html", body="".join(f"""
                    <div role="listitem"><a href="?currentJobId={job_id}">Engineer {job_id}</a>
                    <span data-view-name="job-card-company-name">Fixture</span></div>""" for job_id in (123, 456)))
                return
            if url.path in ("/jobs/search/", path):
                r.fulfill(content_type="text/html", body="<script>location.replace('/jobs/search-results/?currentJobId=123')</script>")
                return
            html = ('<iframe src="/fixture-pane"></iframe>' if url.path != "/fixture-pane" else """
                <section><a href="/company/fixture/life/" aria-label="Company, Fixture."></a>
                <a href="/jobs/view/123/">Software Engineer</a></section>
                <section data-view-name="job-details-description">Fixture description</section>""")
        else:
            html = '<div id="job-details">Fixture description</div>' if req.url.endswith(path) else f"""
        <article><a href="{path}" data-automation="jobTitle" data-test="job-title">Software Engineer</a>
        <span data-automation="jobCompany">Fixture</span><span data-automation="jobLocation">Sydney</span></article>"""
        r.fulfill(content_type="text/html", body=html if "fixture=yes" in (req.header_value("cookie") or "") else "Sign in")

    def scan():
        try:
            for kind in profile_scan.HOSTS:
                rows = session.search(kind, "developer", "All Sydney NSW", "Sydney", 7, lambda *_: True)
                assert rows[0]["company"] == "Fixture"
                assert urlsplit(rows[0]["url"]).hostname == profile_scan.HOSTS[kind]
                assert session.read(rows[0]["url"], True)["description"] == "Fixture description"
                if kind == "linkedin":
                    keyed = session.search(kind, "keyed", "", "Sydney", 7, lambda *_: True)
                    assert [(row["company"], row["url"]) for row in keyed] == [
                        ("Example", "https://www.linkedin.com/jobs/view/123/"),
                        ("Another", "https://www.linkedin.com/jobs/view/456/")]
                    cards = session.search(kind, "cards", "", "Sydney", 7, lambda *_: True)
                    assert [row["url"] for row in cards] == [f"https://www.linkedin.com/jobs/view/{i}/" for i in (123, 456)]
                    buttons = session.search(kind, "buttons", "", "Sydney", 7, lambda *_: True)
                    assert [(row["company"], row["location"], row["url"]) for row in buttons] == [
                        ("Example", "Sydney", "https://www.linkedin.com/jobs/view/123/"),
                        ("Another", "Melbourne", "https://www.linkedin.com/jobs/view/456/")]
        finally:
            session.close()

    with pw.sync_playwright() as p, ThreadPoolExecutor(2) as pool:
        exe = Path(p.chromium.executable_path)
        if not exe.exists():
            exe = next(exe.parents[2].glob("chromium-*/chrome-win64/chrome.exe"), exe)
        if not exe.exists():
            pytest.skip("Chromium not installed")
        ctx = p.chromium.launch_persistent_context(tmp_path, executable_path=exe, channel="chromium", headless=True,
            args=["--host-resolver-rules=MAP * ~NOTFOUND", f"--disable-extensions-except={extension}", f"--load-extension={extension}"])
        ctx.add_cookies([dict(name="fixture", value="yes", url="https://" + host) for host in (*profile_scan.HOSTS.values(), "au.seek.com")])
        ctx.route("**/*", route)
        future = pool.submit(scan)
        name, url = launched.get(timeout=5)
        assert name == "Profile 2"
        page = ctx.new_page()
        page.goto(url)
        for _ in range(300):
            page.wait_for_timeout(100)
            if future.done():
                break
        if not future.done():
            session.result = {"error": True}
            session.ready.set()
            pytest.fail(page.locator("p").inner_text())
        future.result()
        assert not [tab.url for tab in ctx.pages if "seek.com" in tab.url]
        ctx.close()

@pytest.mark.parametrize("model", ["codex:gpt-5", "sonnet"])
def test_personal_scan_uses_shared_extension(monkeypatch, model):
    calls = []
    monkeypatch.setattr(browser, "chrome_profiles", lambda: [{"dir": "Default"}])
    monkeypatch.setattr(browser, "Browser", lambda *a, **kw: pytest.fail("Unexpected browser"))

    def read(self, url, detail=False):
        calls.append((self.profile, url, detail))
        if detail:
            return {"description": "Python Java C++ software development"}
        return {"jobs": [{"company": "Example", "title": "Software Engineer", "location": "Sydney",
                          "url": "https://www.linkedin.com/jobs/view/123/"}]}

    monkeypatch.setattr(profile_scan.Session, "read", read)
    result = runner.run({"model": model, "my_chrome": True, "my_chrome_profile": "Default",
                         "resume": "Python Java C++", "keywords": ["developer"],
                         "sources": {k: False for k in ["feeds", "seek", "glassdoor", "apsjobs", "iworkfornsw", "sites"]}},
                        None, lambda *_: None, lambda *_: None)
    assert [c[2] for c in calls] == [False, True]
    assert calls[0][1].startswith("https://www.linkedin.com/jobs/search/")
    assert len(result["jobs"]) == 1
    assert "chrome:Default:linkedin:developer" in result["progress"]["read"]


@pytest.mark.parametrize("fails_on", ["search", "detail"])
def test_chrome_closing_mid_scan_keeps_what_was_found(monkeypatch, fails_on):
    monkeypatch.setattr(browser, "chrome_profiles", lambda: [{"dir": "Default"}])
    searches = []

    def read(self, url, detail=False):
        if detail or (fails_on == "search" and searches):
            raise RuntimeError("Chrome did not respond.")
        searches.append(url)
        return {"jobs": [{"company": "Example", "title": "Software Engineer", "location": "Sydney",
                          "url": "https://www.linkedin.com/jobs/view/123/", "description": "Python"}]}

    monkeypatch.setattr(profile_scan.Session, "read", read)
    payload = {"my_chrome": True, "my_chrome_profile": "Default", "resume": "Python", "keywords": ["a", "b"], "min_pre": 0,
               "sources": {k: False for k in ["feeds", "seek", "glassdoor", "apsjobs", "iworkfornsw", "sites"]}}
    result = runner.run(payload, None, lambda *_: None, lambda *_: None)
    assert [j["title"] for j in result["jobs"]] == ["Software Engineer"]
    assert result["progress"]["remaining"] == (1 if fails_on == "search" else 0)

    monkeypatch.setattr(profile_scan.Session, "read", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("Chrome did not respond.")))
    with pytest.raises(RuntimeError, match="did not respond"):
        runner.run(payload, None, lambda *_: None, lambda *_: None)


def test_interview_report_uses_only_role_and_company(monkeypatch):
    import json
    from midsentence.jobsearch import finder

    payload = dict(company="Example", title="Engineer", model="codex", resume="private")
    def search(instructions, prompt):
        sent = json.loads(prompt)
        sites = sent.pop("sources", "")
        assert sent == {"company": "Example", "title": "Engineer"}
        if not sites:
            assert all(term in instructions for term in ("Glassdoor Interviews", "Glassdoor Community", "Fishbowl", "LinkedIn", "Reddit"))
            return "No public matches."
        return "@coverage | Glassdoor | blocked"

    result = finder.interview(payload, search, lambda _: None, None)
    assert result["text"].startswith("No public matches.") and "- Glassdoor : blocked" in result["text"] and result["by"] == "codex"
    monkeypatch.setattr(finder, "ask_web", lambda prompt, model, stop, timeout_s, rules, **_k: search(rules, prompt))
    assert finder.interview(dict(payload, model="opus"), None, lambda _: None, None)["by"] == "opus"


def test_every_reported_question_reaches_the_report():
    """The question searches run beside the briefing; code, not a model, puts every question in (user, 2026-12-18)."""
    import json
    from midsentence.jobsearch import finder

    g, r = "https://glassdoor.com/i/1", "https://reddit.com/r/2"
    def search(_rules, prompt):
        sites = json.loads(prompt).get("sources", "")
        if not sites:
            return ("# Format\nTwo rounds.\n# Reported questions\n"
                    f"@question | behavioural | Tell me about a conflict you resolved. | Engineer, onsite, 2025 | {g}\nRumours differ.\n# Offers, rejections and feedback\nNone.")
        if "Glassdoor" in sites:
            return (f"@question | behavioral | Tell me about a conflict you resolved | Engineer | {g}\n"
                    f"- @question | coding | Reverse a linked list in groups of k | OA, 2024 | {g}\n@question | technical | No source here | x | none\n@coverage | Glassdoor | read")
        raise TimeoutError("too long")

    text = finder.interview(dict(company="A", title="B", model="codex"), search, lambda _: None, None)["text"]
    lines = [line for line in text.splitlines() if line.startswith("@question")]
    assert len(lines) == 2 and "2 questions found" in text
    assert text.index("# Reported questions") < text.index("@question | behavioural") < text.index("@question | coding") < text.index("Rumours differ.") < text.index("# Offers")
    assert "Question search 2 of 2 did not finish" in text

    def only_questions(_rules, prompt):
        if "sources" not in json.loads(prompt):
            raise TimeoutError("too long")
        return f"@question | design | Design a rate limiter | Senior, 2025 | {r}"
    assert "Design a rate limiter" in finder.interview(dict(company="A", title="B", model="codex"), only_questions, lambda _: None, None)["text"]

    many = [(k, f"Question {i} of kind {k} " + "word " * 40, "Engineer", g) for k in ("coding", "design") for i in range(600)]
    cut = finder.with_questions("# Pay", many, [])
    assert len(cut) < 200_000 and cut.startswith("# Pay") and "1200 questions found" in cut
    assert abs(cut.count("@question | coding") - cut.count("@question | design")) <= 1 and cut.count("@question") > 300
    assert finder.distinct([("coding", "Sort a list", "x", g), ("design", "Design a cache", "y", g), ("design", "design a cache.", "z", r)])[0][2] == "y, reported by 2 sources"

    def nothing(*_):
        raise TimeoutError("too long")
    with pytest.raises(TimeoutError):
        finder.interview(dict(company="A", title="B", model="codex"), nothing, lambda _: None, None)
