"""Check updates (user, 2026-12-22): only what is new since the research or the last check, with stand-in searches."""
import json
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import urlsplit

import pytest

from midsentence.jobsearch import updates

G, R = "https://www.glassdoor.com/Interview/a.htm", "https://www.reddit.com/r/cscareer/1/"
TODAY = date.today()
def ago(n):
    return (TODAY - timedelta(days=n)).isoformat()


def payload(**more):
    return dict(company="Example", title="Engineer", model="codex", since=ago(10), resume="private", **more)


def test_a_check_keeps_only_what_is_new_and_sourced():
    sent = []
    def search(rules, prompt):
        assert "@update | kind" in rules and "Glassdoor" in json.dumps(updates.SOURCES)
        got = json.loads(prompt)
        sent.append(got)
        if "Reddit" in got["sources"]:
            return "\n".join([
                f"@update | hired | {ago(2)} | Accepted a senior offer after five rounds | Paraphrased: the team was kind | Senior, Sydney | {R}",
                f"@update | hired | {ago(2)} | Accepted the senior offer after five rounds | none | Senior | https://old.reddit.com/r/cscareer/1?x=1",
                f"@update | rejected | {ago(300)} | Turned down after the phone screen last year | none | unknown | {R}",
                f"@update | rejected | {ago(5)} | Turned down at the final round without a reason | 'Six weeks and then a template email' | Engineer | {R}",
                f"@update | rejected | {ago(4)} | No address was given for this one | none | Engineer | none",
                f"@update | offer | {ago(12)} | An offer the research has already, 180k base | none | Engineer | https://blind.example/known",
                f"@update | offer | {ago(12)} | An offer posted just before the research was saved | none | Engineer | https://blind.example/late",
                f"@update | salary | {ago(3)} | Shown at the last check already, 190k base in Sydney | none | Engineer | {G}",
                f"@question | coding | Merge overlapping calendar bookings | OA, 2026 | {R}",
                f"@question | coding | Reverse a linked list in groups of k | OA, 2026 | {R}",
                "@coverage | Reddit | read"])
        return f"- @update | news | unknown | A hiring freeze was announced for the Sydney office | none | none | https://news.example/x\n@coverage | Glassdoor Interviews | blocked"

    seen = [f"{ago(3)} | Shown at the last check already, 190k base in Sydney | {G}"]
    out = updates.check(payload(seen=seen, urls=["https://blind.example/known"], questions=["Reverse a linked list in groups of k"]), search, lambda _: None, None)
    u = out["updates"]
    assert [(i["kind"], i["what"][:20]) for i in u["items"]] == [
        ("hired", "Accepted a senior of"), ("rejected", "Turned down at the f"), ("offer", "An offer posted just"), ("news", "A hiring freeze was ")]
    assert [q["text"] for q in u["questions"]] == ["Merge overlapping calendar bookings"]
    assert u["complete"] and u["since"] == ago(10) and "Glassdoor Interviews: blocked" in u["coverage"]
    # The member's own text never goes to a search: only the job, the dates and what was shown before
    assert all(set(s) == {"company", "title", "since", "today", "already_reported", "sources"} for s in sent) and sent[0]["since"] == ago(17)
    text = out["text"]
    assert text.startswith("# Updates since ") and "4 new reports and 1 new question." in text
    assert text.index("## Hired") < text.index("## Offers") < text.index("## Rejected") < text.index("## Company news")
    assert "> Comment: 'Six weeks and then a template email'" in text and "- Date not shown: A hiring freeze" in text
    assert "@question | coding | Merge overlapping calendar bookings | OA, 2026 | " + R in text
    # What was just shown is not found again
    again = updates.check(payload(seen=seen + u["seen"], urls=["https://blind.example/known"], questions=["Reverse a linked list in groups of k", "Merge overlapping calendar bookings"]), search, lambda _: None, None)
    assert not again["updates"]["items"] and not again["updates"]["questions"]


def test_dates():
    today = date(2026, 12, 22)
    assert updates.when("2026-12", today)[1:] == (date(2026, 12, 1), date(2026, 12, 31))
    assert updates.when("2027-03-01", today) is None and updates.when("2026-13-01", today) is None and updates.when("unknown", today) is None
    # Only the month is shown: it may be after the research, so it is kept
    item = dict(kind="hired", date="2026-12", what="Joined as a graduate engineer", url=G)
    assert updates.fresh([item], date(2026, 12, 20), today, [], [G]) == [item]
    assert updates.fresh([dict(item, date="2026-10")], date(2026, 12, 20), today, [], []) == []


def test_an_unfinished_check_says_so():
    def half(_rules, prompt):
        if "Reddit" in json.loads(prompt)["sources"]:
            raise TimeoutError("too long")
        return "@coverage | Glassdoor Interviews | no relevant result"
    u = updates.check(payload(), half, lambda _: None, None)["updates"]
    assert not u["complete"] and not u["items"] and "did not finish" in u["coverage"][-1]

    def none(*_):
        raise TimeoutError("too long")
    with pytest.raises(TimeoutError):
        updates.check(payload(), none, lambda _: None, None)
    with pytest.raises(RuntimeError, match="no usable answer"):
        updates.check(payload(), lambda *_: "Sorry, no web access.", lambda _: None, None)


def test_check_updates_in_the_page(tmp_path):
    """The built page against made-up answers: findings shown, added to the research, and a check with nothing new."""
    pw = pytest.importorskip("playwright.sync_api")
    dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if not (dist / "index.html").exists():
        pytest.skip("Build the frontend before running this browser test")
    app = dict(id=1, title="Engineer", company="Example", applied_at="", job_description="Build things", jd_chars=12,
               context="# Format\nTwo rounds.\n# Offers, rejections and feedback\nNone.", context_chars=60, context_file=None, notes="", resume="", resume_name="",
               cover_letter="", letter_chars=0, documents_json="[]", url="", status="shortlisted", fit=80, pre_score=None, updated_at="2026-12-08T00:00:00.000Z")
    found = dict(since="2026-12-08", checked="2026-12-22T01:00:00Z", complete=True, seen=["x"], coverage=["Glassdoor Interviews: snippet only", "Reddit: read"],
                 questions=[dict(kind="coding", text="Merge overlapping calendar bookings", where="OA, 2026", url=R)],
                 items=[dict(kind="rejected", date="2026-12-20", what="Turned down at the final round without a reason.", comment="Six weeks and then a template email.", role="Engineer, Sydney", url=R),
                        dict(kind="hired", date="2026-12", what="Accepted a senior offer after five rounds.", comment="", role="", url=G),
                        dict(kind="offer", date="2026-12-15", what="Offer of AUD 185,000 base plus super and equity.", comment="They moved by 10k when asked.", role="Senior, Sydney", url=G)])
    report = {"id": "0123456789abcdef", "status": "running"}
    asked, marked, uploads = [], [], []

    def route(r):
        req, u = r.request, urlsplit(r.request.url)
        if u.scheme not in ("http", "https"):
            return r.continue_()
        if u.hostname != "midsentence.joncastillo.dev":
            return r.abort()
        if u.path.startswith("/api/companion/jobsearch/research"):
            if req.method == "POST":
                asked.append(req.post_data_json)
            return r.fulfill(json=report)
        if u.path.endswith("/research-updates"):
            if req.method == "POST":
                marked.append(req.post_data_json)
                return r.fulfill(json={"ok": True})
            return r.fulfill(json={"since": "2026-12-22T01:00:00Z", "from": "check"} if marked else {"since": "2026-12-08T00:00:00Z", "from": "research"})
        if u.path == "/api/applications/1/file" and req.method == "POST":
            uploads.append(req.post_data_buffer)
            return r.fulfill(json=dict(ok=True, chars=1, file_kept=True))
        if u.path.startswith("/api/applications/1"):
            return r.fulfill(json=dict(application=app, versions=[], entries=[], turns=[]))
        if u.path.startswith("/api/") and not u.path.startswith(("/api/jobs", "/api/applications", "/api/auth/me", "/api/health", "/api/tailor")):
            return r.fulfill(status=503, json={"detail": "Unavailable in fixture"})
        if u.path.startswith("/api/"):
            return r.fulfill(json=dict(id=1, name="Demo", hosted=True, applications=[app], jobs=[], companies=[], active=0, read={}, settings={}, versions=[],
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

        def open_research():
            page.locator('button[aria-label="Shortlisted"]:visible').first.click()
            page.locator(".job-row").first.click()
            page.get_by_role("navigation", name="Job details").get_by_role("button", name="Research", exact=True).click()

        open_research()
        page.get_by_text("since the last research on 8 Dec 2026").wait_for()
        page.get_by_role("button", name="Check updates").click()
        page.get_by_role("button", name="Checking updates...").wait_for()
        assert asked[0]["updates"] is True and asked[0]["id"] == 1
        # A reload still knows it is a check, not a whole search
        page.reload()
        open_research()
        page.get_by_role("button", name="Checking updates...").wait_for()
        report.update(status="done", result={"text": "# Updates since 8 Dec 2026\nNew things.", "by": "sonnet", "updates": found})
        page.get_by_text("3 new reports and 1 new question since 8 Dec 2026").wait_for()
        page.get_by_text("Updates to review").wait_for()
        page.get_by_text("Six weeks and then a template email.").wait_for()
        page.locator(".research-updates").scroll_into_view_if_needed()
        page.wait_for_timeout(1200)
        page.screenshot(path=str(tmp_path / "updates.png"))
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(600)
        page.screenshot(path=str(tmp_path / "updates_phone.png"))
        page.set_viewport_size({"width": 1500, "height": 950})
        page.get_by_role("button", name="Add to research").click()
        page.locator(".research-updates").wait_for(state="detached")
        assert marked == [{"seen": ["x"], "at": "2026-12-22T01:00:00Z"}]
        sent = uploads[0].decode("latin-1").replace("\r\n", "\n")
        assert "Two rounds.\n\n# Updates since 8 Dec 2026\nNew things.\n\n# Offers, rejections" in sent and "Added updates: 3 new reports and 1 new question" in sent
        page.get_by_text("since the last check on 22 Dec 2026").wait_for()
        # Nothing new: said, with where it looked, and counted as a check without a click
        report.update(result={"text": "# Updates", "by": "sonnet", "updates": dict(found, items=[], questions=[], seen=[])})
        page.get_by_role("button", name="Check updates").click()
        page.get_by_text("Nothing new found").wait_for()
        page.get_by_text("Glassdoor Interviews: snippet only").wait_for()
        assert len(marked) == 2 and not page.get_by_text("to review").count()
        page.screenshot(path=str(tmp_path / "nothing.png"))
        browser.close()
