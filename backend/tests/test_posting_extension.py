"""Exercise the real extension against rendered fixture pages without visiting job boards."""
from pathlib import Path

import pytest


def test_read_posting(tmp_path):
    pw = pytest.importorskip("playwright.sync_api")
    extension = Path(__file__).resolve().parents[2] / "chrome-jobs"
    with pw.sync_playwright() as p:
        exe = Path(p.chromium.executable_path)
        if not exe.exists():
            exe = next(exe.parents[2].glob("chromium-*/chrome-win64/chrome.exe"), exe)
        if not exe.exists():
            pytest.skip("Chromium not installed")
        ctx = p.chromium.launch_persistent_context(tmp_path, executable_path=exe, channel="chromium", headless=True,
            args=["--host-resolver-rules=MAP * ~NOTFOUND", f"--disable-extensions-except={extension}", f"--load-extension={extension}"])
        ctx.set_default_timeout(8000)

        def fixture(route):
            if route.request.url.startswith("https://midsentence.joncastillo.dev/"):
                return route.fulfill(content_type="text/html", body="""<button onclick="read()">Extract</button>
                <script>function read() {
                  const id='ms-posting-'+crypto.randomUUID()
                  document.addEventListener(id+'-status',e=>window.reason=e.detail)
                  document.addEventListener(id,e=>window.result=e.detail,{once:true})
                  document.dispatchEvent(new CustomEvent('ms-read-posting',{cancelable:true,detail:JSON.stringify({id,url:window.url})}))
                }</script>""")
            if route.request.url.startswith("https://www.seek.com.au/"):
                return route.fulfill(content_type="text/html",
                    body="<script>location.replace(location.href.replace('www.seek.com.au','au.seek.com'))</script>")
            if route.request.url.endswith('/777'):
                return route.fulfill(content_type='text/html',body='<script>location.replace("https://elsewhere.example/job")</script>')
            if route.request.url.endswith('/999'):
                return route.fulfill(content_type='text/html',body='<input type="password">')
            if route.request.url.endswith('/888'):
                return route.fulfill(content_type='text/html',body='<section>Unavailable</section>')
            selector = 'id="job-details"' if 'linkedin.com' in route.request.url else 'data-automation="jobAdDetails"'
            route.fulfill(content_type="text/html", body=f"""<div>Unrelated site navigation</div><section {selector}></section>
              <script>setTimeout(()=>document.querySelector('section').textContent='Build systems. '.repeat(10),650)</script>""")

        ctx.route("**/*", fixture)
        page = ctx.new_page()
        for url in ["https://www.linkedin.com/jobs/view/example-123/", "https://www.seek.com.au/job/456", "https://au.seek.com/job/456"]:
            page.goto("https://midsentence.joncastillo.dev/")
            page.evaluate("url=>window.url=url", url)
            with ctx.expect_page() as opened:
                page.get_by_role("button").click()
            page.wait_for_function("window.result !== undefined")
            assert page.evaluate("window.result") == ("Build systems. " * 10).strip()
            assert opened.value.url == url.replace("www.seek.com.au", "au.seek.com") and not opened.value.is_closed()
            page.bring_to_front()
        for suffix, reason in [('999', 'signin'), ('888', 'missing'), ('777', 'moved')]:
            page.goto("https://midsentence.joncastillo.dev/")
            page.evaluate("url=>window.url=url", "https://www.linkedin.com/jobs/view/"+suffix)
            page.get_by_role("button").click()
            page.wait_for_function("window.result !== undefined",timeout=14000)
            assert page.evaluate("window.result") == ""
            assert page.evaluate("window.reason") == reason
            page.bring_to_front()
        ctx.close()

def test_shortlist_pdf(tmp_path):
    """The production UI and extension use only isolated local responses."""
    from email.parser import BytesParser
    from urllib.parse import urlsplit

    pw = pytest.importorskip("playwright.sync_api")
    root = Path(__file__).resolve().parents[2]
    dist = root / "frontend" / "dist"
    if not (dist / "index.html").exists():
        pytest.skip("Build the frontend before running this browser test")
    extension = root / "chrome-jobs"
    with pw.sync_playwright() as p:
        exe = Path(p.chromium.executable_path)
        if not exe.exists():
            exe = next(exe.parents[2].glob("chromium-*/chrome-win64/chrome.exe"), exe)
        if not exe.exists():
            pytest.skip("Chromium not installed")
        ctx = p.chromium.launch_persistent_context(tmp_path, executable_path=exe, channel="chromium", headless=True,
            args=["--host-resolver-rules=MAP * ~NOTFOUND", f"--disable-extensions-except={extension}", f"--load-extension={extension}"])
        ctx.set_default_timeout(10000)
        job = dict(id=1, title="Engineer", company="Example", applied_at="", job_description="", context="", notes="",
                   resume="", cover_letter="", documents_json="[]", url="https://www.linkedin.com/jobs/view/123/")
        saved = {}

        def route(r):
            req = r.request
            u = urlsplit(req.url)
            if u.hostname == "www.linkedin.com":
                return r.fulfill(content_type="text/html", body="""<section><div><p>About the job</p></div>
                  <ul><li>Build services with a team of engineers.</li><li>Maintain reliable systems for customers.</li></ul></section>""")
            if u.hostname != "midsentence.joncastillo.dev":
                return r.abort()
            if u.path == "/api/applications/1/file":
                if req.method == "POST":
                    msg = BytesParser().parsebytes(("Content-Type: "+req.headers["content-type"]+"\r\n\r\n").encode()+req.post_data_buffer)
                    for part in msg.get_payload():
                        saved[part.get_param("name", header="content-disposition")] = part.get_payload(decode=True)
                    job.update(job_description=saved["text"].decode(), jd_file="Example.pdf", jd_chars=len(saved["text"]))
                    return r.fulfill(json={"ok": True, "file_kept": True})
                return r.fulfill(body=saved["file"],content_type="application/pdf",headers={"Content-Disposition":"attachment; filename=Example.pdf" if "inline" not in u.query else "inline"})
            if u.path.startswith("/api/") and not u.path.startswith(("/api/jobs", "/api/applications", "/api/auth/me", "/api/health", "/api/tailor")):
                return r.fulfill(status=503,json={"detail":"Unavailable in fixture"})
            if u.path.startswith("/api/"):
                return r.fulfill(json=dict(id=1,name="Demo",hosted=True,applications=[job],application=job,jobs=[],companies=[],
                    active=0,read={},settings={},versions=[],entries=[],writers=[],order=[],models=[],tailored=None,master="",sections=[],scan=None))
            file = dist / (u.path.strip("/") or "index.html")
            if file.is_file() and file.resolve().is_relative_to(dist.resolve()):
                return r.fulfill(path=file)
            r.abort()

        ctx.route("**/*",route)
        page = ctx.new_page()
        page.goto("https://midsentence.joncastillo.dev/")
        page.locator('button[aria-label="Shortlisted"]:visible').first.click()
        page.locator(".current-page", has_text="Shortlisted").wait_for()  # the tab changes in a view transition, a moment after the click
        page.locator(".description-card").get_by_role("button",name="Extract job description").click()
        page.get_by_title("Job description PDF").wait_for()
        assert saved["file"].startswith(b"%PDF-")
        assert "Maintain reliable systems" in job["job_description"]
        with page.expect_download() as download:
            page.get_by_text("Download PDF",exact=True).click()
        assert download.value.path().read_bytes() == saved["file"]
        ctx.close()
