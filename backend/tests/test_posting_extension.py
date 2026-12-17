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
                  document.addEventListener(id,e=>window.result=e.detail,{once:true})
                  document.dispatchEvent(new CustomEvent('ms-read-posting',{cancelable:true,detail:JSON.stringify({id,url:window.url})}))
                }</script>""")
            selector = 'id="job-details"' if 'linkedin.com' in route.request.url else 'data-automation="jobAdDetails"'
            route.fulfill(content_type="text/html", body=f"""<div>Unrelated site navigation</div><section {selector}></section>
              <script>setTimeout(()=>document.querySelector('section').textContent='Build systems. '.repeat(10),650)</script>""")

        ctx.route("**/*", fixture)
        page = ctx.new_page()
        for url in ["https://www.linkedin.com/jobs/view/example-123/", "https://www.seek.com.au/job/456"]:
            page.goto("https://midsentence.joncastillo.dev/")
            page.evaluate("url=>window.url=url", url)
            with ctx.expect_page() as opened:
                page.get_by_role("button").click()
            page.wait_for_function("window.result !== undefined")
            assert page.evaluate("window.result") == ("Build systems. " * 10).strip()
            assert opened.value.url == url and not opened.value.is_closed()
            page.bring_to_front()
        ctx.close()
