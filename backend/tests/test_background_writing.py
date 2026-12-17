"""Letters, resumes and research go on when the tab is left (user, 2026-12-17): the built page against made-up answers."""
from pathlib import Path
from urllib.parse import urlsplit

import pytest


def test_generation_survives_leaving_the_tab(tmp_path):
    pw = pytest.importorskip("playwright.sync_api")
    dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if not (dist / "index.html").exists():
        pytest.skip("Build the frontend before running this browser test")
    apps = [dict(id=i, title=f"Engineer {i}", company=f"Example {i}", applied_at="", job_description="Build things", jd_chars=12, context="", context_chars=0,
                 context_file=None, notes="", resume="", resume_name="", cover_letter="", letter_chars=0, documents_json="[]", url="", status="shortlisted",
                 fit=80, pre_score=None, updated_at="1") for i in (1, 2)]
    runs: dict[tuple[str, int], dict] = {}
    started: list[tuple[str, int]] = []
    report: dict[str, object] = {"id": "r1", "status": "running"}
    at = "2026-12-17T10:00:00.000Z"

    def route(r):
        req, u = r.request, urlsplit(r.request.url)
        if u.scheme not in ("http", "https"):
            return r.continue_()  # the browser's own PDF viewer
        if u.hostname != "midsentence.joncastillo.dev":
            return r.abort()
        if u.path == "/api/writing":
            if req.method == "POST":
                b = req.post_data_json
                started.append((b["kind"], b["id"]))
                runs[(b["kind"], b["id"])] = dict(kind=b["kind"], id=b["id"], at=at, status="running", step="Judging draft 1", ended="", error="", note="")
            return r.fulfill(json={"runs": list(runs.values())})
        if u.path == "/api/companion/jobsearch/research":
            return r.fulfill(json=report)
        if u.path.startswith("/api/companion/jobsearch/research/"):
            return r.fulfill(json=report)
        if u.path.startswith("/api/applications/") and u.path.split("/")[3].isdigit():
            a = apps[int(u.path.split("/")[3]) - 1]
            return r.fulfill(json=dict(application=a, versions=[], entries=[], turns=[]))
        if u.path.startswith("/api/") and not u.path.startswith(("/api/jobs", "/api/applications", "/api/auth/me", "/api/health", "/api/tailor")):
            return r.fulfill(status=503, json={"detail": "Unavailable in fixture"})
        if u.path.startswith("/api/"):
            return r.fulfill(json=dict(id=1, name="Demo", hosted=True, applications=apps, jobs=[], companies=[], active=0, read={}, settings={}, versions=[],
                                       entries=[], writers=[], order=[], models=[], tailored=None, master="Name", sections=[], scan=None))
        f = dist / (u.path.strip("/") or "index.html")
        return r.fulfill(path=f) if f.is_file() and f.resolve().is_relative_to(dist.resolve()) else r.abort()

    with pw.sync_playwright() as p:
        exe = Path(p.chromium.executable_path)
        if not exe.exists():
            exe = next(exe.parents[2].glob("chromium-*/chrome-win64/chrome.exe"), exe)
        if not exe.exists():
            pytest.skip("Chromium not installed")
        browser = p.chromium.launch(executable_path=exe, headless=True)
        page = browser.new_page(viewport={"width": 1500, "height": 950})
        page.set_default_timeout(10000)
        page.route("**/*", route)
        page.goto("https://midsentence.joncastillo.dev/")

        def tab(name):
            page.locator(f'button[aria-label="{name}"]:visible').first.click()
            page.locator(".current-page", has_text=name).wait_for()

        def section(name):
            page.get_by_role("navigation", name="Job details").get_by_role("button", name=name, exact=True).click()

        row = lambda i: page.locator(".job-row", has_text=f"Example {i}")  # noqa: E731
        tab("Shortlisted")
        section("Cover Letter")
        page.get_by_role("button", name="Generate cover letter").click()
        page.get_by_text("Judging draft 1").first.wait_for()
        # Another job is not held up by the first one's letter
        row(2).click()
        section("Cover Letter")
        assert page.get_by_role("button", name="Generate cover letter").is_enabled()
        section("Resume")
        page.get_by_role("button", name="Generate custom resume").click()
        row(2).locator(".job-part.making", has_text="Resume").wait_for()
        section("Research")
        page.get_by_role("button", name="Search interview reports").click()
        row(2).locator(".job-part.making", has_text="Research").wait_for()
        page.screenshot(path=str(tmp_path / "running.png"))
        # Away to another tab, where everything finishes
        tab("Profile")
        for x in runs.values():
            x.update(status="done", step="", ended="2026-12-17T10:02:00.000Z", note="Best score 91%")
        apps[0].update(cover_letter="Dear Hiring Team", letter_chars=16, updated_at="2")
        apps[1].update(resume_name="Tailored for Example 2", updated_at="2")
        report.update(status="done", result={"text": "Two interview stages.", "by": "sonnet"})
        page.wait_for_timeout(3500)
        tab("Shortlisted")
        row(1).locator(".job-part.done", has_text="Letter").wait_for()
        row(2).locator(".job-part.done", has_text="Resume").wait_for()
        section("Cover Letter")
        page.get_by_text("Dear Hiring Team").wait_for()
        row(2).get_by_text("Research to review").wait_for()
        row(2).click()
        section("Research")
        # As the PDF it will be saved as, not as text
        frame = page.locator('iframe[title="Interview research: Example 2: Engineer 2"]')
        frame.wait_for()
        assert page.evaluate("async () => (await (await fetch(document.querySelector('iframe.research-pdf').src.split('#')[0])).text()).slice(0, 5)") == "%PDF-"
        assert not page.get_by_text("Two interview stages.").count()
        page.wait_for_timeout(1500)
        page.screenshot(path=str(tmp_path / "done.png"))
        # A reload finds the unsaved report again
        page.reload()
        tab("Shortlisted")
        row(2).get_by_text("Research to review").wait_for()
        assert started == [("letter", 1), ("resume", 2)]
        # A failure is said where it was started
        runs[("letter", 1)].update(status="failed", ended="2026-12-17T10:09:00.000Z", note="", error="All drafts were rejected.")
        page.reload()
        tab("Shortlisted")
        section("Cover Letter")
        page.get_by_text("All drafts were rejected.").wait_for()
        browser.close()
