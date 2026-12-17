"""Exercise the extension in an isolated browser. Every page is local fixture HTML."""
from pathlib import Path

import pytest


def test_application_fill(tmp_path):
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
        ctx.route("**/*", lambda r: r.fulfill(content_type="text/html", body="""
        <form onsubmit="window.sent=true;return false">
          <label>First name *<input id="first"></label><input name="lastName" value="existing">
          <input name="email" type="email"><input name="phone" hidden>
          <label>Salary<input name="phone"></label><input name="gender">
          <input type="file" name="resume"><input type="file" name="coverLetter">
          <button>Submit</button>
        </form>"""))
        page = ctx.new_page()
        page.goto("https://midsentence.joncastillo.dev/")
        packet = dict(id="fixture", role="Example", url="https://www.seek.com.au/mock",
                      fields={"First name":"Sam","Last name":"Test","Email":"a@example.org","Phone":"1234"},
                      files={"resume":"YWJj"})
        with ctx.expect_page(timeout=5000) as new:
            assert page.evaluate("""packet => new Promise(resolve=>{
                document.addEventListener(packet.id,e=>resolve(e.detail))
                document.dispatchEvent(new CustomEvent('ms-prepare',{detail:JSON.stringify(packet)}))
            })""", packet)
        form = new.value
        form.wait_for_load_state()
        worker = ctx.service_workers[0]
        saved = worker.evaluate("async()=>Object.values(await chrome.storage.session.get())[0]")
        assert saved["role"] == packet["role"]
        assert form.locator("#first").input_value() == ""
        form.add_script_tag(path=extension / "fields.js")
        assert form.evaluate("p=>fillApplication(p,'https://other.example/')", saved) == -1
        assert form.evaluate("p=>fillApplication({...p,expires:0},location.href)", saved) == -1
        assert form.evaluate("p=>fillApplication(p,location.href)", saved) == 3
        assert form.evaluate("p=>fillApplication(p,location.href)", saved) == 0
        assert form.evaluate("Array.from(document.querySelectorAll('input:not([type=file])'),e=>e.value)") == [
            "Sam","existing","a@example.org","","",""]
        assert form.evaluate("document.querySelector('[name=resume]').files[0].name") == "Resume.docx"
        assert not form.evaluate("window.sent")
        form.close()
        page.wait_for_timeout(250)
        assert worker.evaluate("async()=>Object.keys(await chrome.storage.session.get()).length") == 0
        ctx.close()

