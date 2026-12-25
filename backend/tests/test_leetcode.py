"""LeetCode problems from a signed-in tab to the coding room (user, 2026-12-25): the real extension and the built page, with
made-up answers in place of LeetCode, the site, the writer and the compiler service. Python, JavaScript and TypeScript
really run."""
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from test_technical_turns import VOICE

ROOT = Path(__file__).resolve().parents[2]
HTML = ("<p>Return the <em>sum</em> of the two.</p><script>window.hacked=1</script><img src='https://elsewhere.example/x.png' onerror='window.hacked=1'>"
        "<p><strong>Example 1:</strong></p><pre><strong>Input:</strong> a = 1, b = 2\n<strong>Output:</strong> 3\n</pre>"
        "<p><strong>Example 2:</strong></p><pre><strong>Input:</strong> a = 5, b = 5\n<strong>Output:</strong> 10\n</pre><p><strong>Constraints:</strong></p>")
META = json.dumps(dict(name="add", params=[dict(name="a", type="integer"), dict(name="b", type="integer")], **{"return": dict(type="integer")}))
CODE = [dict(langSlug="python3", code="class Solution:\n    def add(self, a: int, b: int) -> int:\n        "),
        dict(langSlug="javascript", code="var add = function(a, b) {\n    \n};"), dict(langSlug="cpp", code="class Solution {\npublic:\n    int add(int a, int b) {\n    }\n};")]


def test_from_leetcode_to_the_coding_room(tmp_path):
    pw = pytest.importorskip("playwright.sync_api")
    dist = ROOT / "frontend" / "dist"
    if not (dist / "index.html").exists():
        pytest.skip("Build the frontend before running this browser test")
    account = dict(isSignedIn=False, isPremium=False)
    asked: list[dict] = []
    kept: dict = {}
    here: list[str] = []
    asked_leetcode: list[str] = []
    compiled: list[dict] = []
    saved: list[dict] = []  # submissions, newest first
    stamps: list[int] = []
    job = dict(id=1, title="Python Engineer", company="Example Pty Ltd", applied_at="", job_description="Python required", context="", notes="",
               resume="", cover_letter="", documents_json="[]", url="https://jobs.example/1", updated_at="2026-12-25T00:00:00Z")

    def leetcode(r):
        if r.request.method != "POST":
            return r.fulfill(content_type="text/html", body="<title>Problems</title>")
        b = r.request.post_data_json
        q, v = b["query"], b["variables"]
        asked_leetcode.append(q)
        if "userStatus" in q:
            return r.fulfill(json=dict(data=dict(userStatus=account)))
        if "companyTags" in q:
            return r.fulfill(json=dict(data=dict(companyTags=[dict(name="Example Labs", slug="example-labs", questionCount=9), dict(name="Example", slug="example", questionCount=2)])))
        if "favoriteQuestionList" in q:
            row = lambda n, slug, f: dict(questionFrontendId=str(n), title=f"Problem {n}", titleSlug=slug, difficulty="EASY", paidOnly=False, frequency=f, topicTags=[dict(name="Math")])  # noqa: E731
            rows = [row(1, "one", 90.0), row(2, "two", 10.0)] if v["s"] == "example-all" else [row(2, "two", 10.0)] if v["s"] in ("example-six-months", "example-three-months") else []
            return r.fulfill(json=dict(data=dict(favoriteQuestionList=dict(questions=rows, hasMore=False))))
        return r.fulfill(json=dict(data={f"q{i}": dict(content=HTML, exampleTestcaseList=["1\n2", "5\n5"], metaData=META, hints=["Use plus."], codeSnippets=CODE) for i in range(len(v))}))

    def route(r):
        req, u = r.request, urlsplit(r.request.url)
        if u.hostname == "leetcode.com":
            return leetcode(r)
        if u.scheme not in ("http", "https"):
            return r.continue_()
        if u.hostname == "godbolt.org":
            if req.method != "POST":
                return r.fulfill(status=204, headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"})
            compiled.append(dict(path=u.path, headers=req.headers, **req.post_data_json))
            source, cors = compiled[-1]["source"], {"Access-Control-Allow-Origin": "*"}
            if "nope" in source:
                said = [dict(text="\x1b[1msolution.cpp:4:16: \x1b[31merror: \x1b[0m'nope' was not declared in this scope")]
                return r.fulfill(headers=cors, json=dict(code=-1, didExecute=False, stdout=[], stderr=[dict(text="Build failed")], buildResult=dict(code=1, stdout=[], stderr=said)))
            out = ["", "@@ms 0 3", "", "@@ms 1 10" if "a + b" in source else "@@ms 1 0"]
            return r.fulfill(headers=cors, json=dict(code=0, didExecute=True, stdout=[dict(text=t) for t in out], stderr=[], buildResult=dict(code=0, stdout=[], stderr=[])))
        if u.hostname != "midsentence.joncastillo.dev":
            return r.abort()
        if u.path == "/api/applications/1/leetcode":
            if req.method == "PUT":
                kept.update(name=u.query, body=req.post_data_buffer)
                here.append("example")
                return r.fulfill(json=dict(ok=True))
            if req.method == "POST":
                kept.update(taken=u.query)
                return r.fulfill(json=dict(ok=True))
            if "info" in u.query:
                return r.fulfill(json=dict(kept=dict(name="Example, 2 problems", at="2026-12-25T00:00:00Z") if kept else None, here=here))
            return r.fulfill(body=kept["body"], content_type="application/octet-stream")
        if u.path == "/api/practice/course":
            return r.fulfill(json=dict(course=dict(pass_average=4, max_attempts=3, sections=[]), progress={}, stale=[], profile=dict(resume="", resume_name="", job_description="x", job_description_name=""),
                                       technical=dict(id=1, signature="s", company="Example Pty Ltd", title="Python Engineer", description="Python required", leetcode=dict(name="Example, 2 problems", at="") if kept else None,
                                                      rounds=[dict(kind="coding", label="Coding", minutes=45, evidence="Not confirmed.", general=True)])))
        if u.path == "/api/practice/coding":
            if req.method == "POST":
                b = req.post_data_json
                assert b["problem"] == "one"
                same = next((i for i, s in enumerate(saved) if (s["code"], s["language"]) == (b["code"], b["language"])), None)
                if same is not None:
                    b = {**saved.pop(same), **{k: v for k, v in b.items() if k == "review" or b["total"]}}
                stamps.append(1)
                saved.insert(0, dict(b, at=f"2026-12-26T00:00:{len(stamps):02}.000Z"))
            if req.method == "GET" and "problem=" not in u.query:
                return r.fulfill(json=dict(problems=dict(one=dict(tries=len(saved), solved=any(s["total"] and s["passed"] == s["total"] for s in saved))) if saved else {}))
            return r.fulfill(json=dict(items=saved if "problem=one" in u.query or req.method == "POST" else []))
        if u.path == "/api/practice/technical":
            b = req.post_data_json
            asked.append(b)
            if b["review"]:
                return r.fulfill(json=dict(scores=[3, 3, 3, 3, 2], notes=["Seen."] * 5, summary="Clear reasoning.", next="Name the edge cases.", criteria=["A", "B", "C", "D", "E"], writer="Claude Code", visual=False))
            return r.fulfill(json=dict(speech="Do you think that line adds them?" if b["cut"] else "Hmm, what have you tried?", advance=False, writer="Claude Code", visual=False))
        if u.path.startswith("/api/") and not u.path.startswith(("/api/jobs", "/api/applications", "/api/auth/me", "/api/health")):
            return r.fulfill(status=503, json=dict(detail="Unavailable in fixture"))
        if u.path.startswith("/api/"):
            return r.fulfill(json=dict(id=1, name="Demo", hosted=True, applications=[job], application=job, jobs=[], companies=[], active=0, read={}, settings={}, versions=[], entries=[], writers=[], order=[], models=[], tailored=None, scan=None, runs=[]))
        f = dist / (u.path.strip("/") or "index.html")
        return r.fulfill(path=f) if f.is_file() and f.resolve().is_relative_to(dist.resolve()) else r.abort()

    with pw.sync_playwright() as p:
        exe = Path(p.chromium.executable_path)
        if not exe.exists():
            exe = next(exe.parents[2].glob("chromium-*/chrome-win64/chrome.exe"), exe)
        if not exe.exists():
            pytest.skip("Chromium not installed")
        extension = ROOT / "chrome-jobs"
        ctx = p.chromium.launch_persistent_context(tmp_path / "profile", executable_path=exe, channel="chromium", headless=True, viewport={"width": 1600, "height": 950},
            args=["--host-resolver-rules=MAP * ~NOTFOUND", f"--disable-extensions-except={extension}", f"--load-extension={extension}",
                  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"])
        ctx.set_default_timeout(25000)
        ctx.route("**/*", route)
        page = ctx.new_page()
        page.add_init_script(VOICE)
        page.on("dialog", lambda d: d.accept())
        page.goto("https://midsentence.joncastillo.dev/")
        page.locator('button[aria-label="Shortlisted"]:visible').first.click()
        page.get_by_role("button", name="Research", exact=True).first.click()
        collect = page.get_by_role("button", name="Get LeetCode problems")
        collect.click()
        page.get_by_text("LeetCode is not signed in.").wait_for()
        account["isSignedIn"] = True
        page.bring_to_front()
        collect.click()
        page.get_by_role("button", name="Collect again").wait_for()
        assert kept["name"] == "company=example&name=Example%2C%202%20problems"
        # The site has this company's problems now: asked again, LeetCode only says whether the account may see them
        asked_leetcode.clear()
        page.wait_for_timeout(500)
        page.get_by_role("button", name="Collect again").click()
        page.wait_for_function("() => !document.body.innerText.includes('already collected')")
        page.get_by_role("button", name="Collect again").wait_for()
        for _ in range(40):
            if "taken" in kept:
                break
            page.wait_for_timeout(250)
        assert kept["taken"] == "company=example" and len(asked_leetcode) == 3
        page.screenshot(path=str(tmp_path / "research.png"))

        page.locator('button[aria-label="Bespoke Questions"]:visible').first.click()
        page.wait_for_timeout(1500)
        page.screenshot(path=str(tmp_path / "bespoke.png"))
        page.get_by_role("button", name="LeetCode problems").click()
        rows = page.locator(".leet-list button")
        rows.first.wait_for()
        assert rows.first.locator(".q-text").text_content() == "2. Problem 2"  # asked lately comes first
        page.get_by_label("Asked").select_option("30 days")
        assert rows.count() == 0
        page.get_by_label("Asked").select_option("")
        page.wait_for_timeout(1000)
        page.screenshot(path=str(tmp_path / "list.png"))
        rows.nth(1).click()
        page.get_by_role("button", name="Turn by turn").click()
        page.get_by_label("Interviewer replies").select_option("ask")
        page.wait_for_timeout(500)
        page.screenshot(path=str(tmp_path / "lobby.png"))
        page.get_by_role("button", name="Start interview").click()
        page.get_by_role("log").get_by_text("Today's problem is Problem 1.").wait_for()
        assert page.locator(".tech-statement em").inner_text() == "sum"
        assert page.locator(".tech-statement img, .tech-statement script").count() == 0 and page.evaluate("window.hacked") is None

        # Three wrong versions at three pauses in the typing, in real Python: the interviewer cuts in by itself
        editor, report = page.get_by_label("Solution editor"), page.locator(".tech-editor pre")
        editor.click()
        page.keyboard.press("Control+End")
        for body in ("return a - b", " - 1", " - 2"):
            page.keyboard.type(body)
            report.get_by_text("0 / 2 examples passed").wait_for(timeout=60000)
        page.get_by_role("log").get_by_text("Do you think that line adds them?").wait_for()
        cut = asked[-1]
        assert cut["cut"] == "mistake" and "Expected 3, received -4" in cut["mistake"] and cut["stuck"]["failed"] == 3
        assert cut["brief"]["privateHints"] == ["Use plus."] and "tests" not in cut["brief"]
        page.screenshot(path=str(tmp_path / "room.png"))
        # A clue asked for: how much of one is earned goes with it
        page.get_by_label("Type a clarification").fill("Can you give me a clue?")
        page.get_by_role("button", name="Send").click()
        page.get_by_role("log").get_by_text("Hmm, what have you tried?").wait_for()
        assert asked[-1]["cut"] == ""
        assert {k: asked[-1]["stuck"][k] for k in ("level", "failed", "asked")} == dict(level=0, failed=3, asked=1)
        editor.click()
        page.keyboard.press("Control+a")
        page.keyboard.type("class Solution:\ndef add(self, a, b):\nreturn sum(Counter([a, b]).elements())")
        report.get_by_text("2 / 2 examples passed").wait_for()
        # A loop without an end is stopped, and Python starts again for the next run
        page.keyboard.press("Control+a")
        page.keyboard.type("class Solution:\ndef add(self, a, b):\nwhile True: pass")
        report.get_by_text("it may never end").wait_for()
        page.keyboard.press("Control+a")
        page.keyboard.type("class Solution:\ndef add(self, a, b):\nreturn a + b")
        report.get_by_text("2 / 2 examples passed").wait_for()
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(300)
        page.screenshot(path=str(tmp_path / "phone.png"))
        page.set_viewport_size({"width": 1600, "height": 950})
        page.get_by_role("button", name="Leave interview").click()

        # JavaScript
        rows.nth(1).click()
        page.get_by_label("Language").select_option("JavaScript")
        page.get_by_role("button", name="Start interview").click()
        page.get_by_role("log").get_by_text("Today's problem is Problem 1.").wait_for()
        editor.click()
        page.keyboard.press("Control+a")
        page.keyboard.type("const add = (a, b) => a + b")
        report.get_by_text("2 / 2 examples passed").wait_for()
        page.keyboard.press("Control+a")
        page.keyboard.type("const add = (a, b) => a + c")
        report.get_by_text("is not defined").wait_for()

        # TypeScript in the same room: its own starting code, its types taken off
        language = page.get_by_label("Programming language")
        language.select_option("TypeScript")
        assert "function add(a: number, b: number): number" in editor.inner_text()
        editor.click()
        page.keyboard.press("Control+a")
        page.keyboard.type("const add = (a: number, b: number): number => a + b")
        report.get_by_text("2 / 2 examples passed").wait_for()

        # C++: sent to the compiler service with the examples, and only when asked or after a longer rest
        language.select_option("C++")
        page.get_by_text("Compiled and run by Compiler Explorer (godbolt.org), which receives this code.").wait_for()
        assert "int add(int a, int b)" in editor.inner_text() and not compiled
        run = page.get_by_role("button", name="Compile and run")
        for body, says in (("return nope;", "'nope' was not declared in this scope (line 4)"), ("return a * b + 1;", "Expected 10, received 0"), ("return a + b;", "2 / 2 examples passed")):
            editor.click()
            page.keyboard.press("Control+a")
            page.keyboard.insert_text("class Solution {\npublic:\n    int add(int a, int b) {\n        " + body + "\n    }\n};")
            run.click()
            report.get_by_text(says).wait_for()
        # Every run asked for is a submission, and an older one goes back into the editor
        page.get_by_text(re.compile(r"Submissions \(\d+\)")).click()
        entries = page.locator(".tech-history li")
        page.wait_for_function("() => document.querySelector('.tech-history li summary').innerText.includes('Passed')")
        assert [(s["language"], s["passed"]) for s in saved[:3]] == [("C++", 2), ("C++", 1), ("C++", 0)] and saved[2]["kind"] == "syntax"
        assert all(s["code"].strip() and s["company"] == "Example Pty Ltd" for s in saved)
        entries.nth(1).locator("summary").click()
        page.screenshot(path=str(tmp_path / "cpp.png"))
        entries.nth(1).get_by_role("button", name="Use this code").click()
        assert "return a * b + 1;" in editor.inner_text()
        assert len(compiled) == 3 and compiled[0]["path"] == "/api/compiler/g162/compile" and compiled[0]["allowStoreCodeDebug"] is False
        assert "referer" not in compiled[0]["headers"] and "cookie" not in compiled[0]["headers"]
        assert "Example" not in compiled[0]["source"]
        # Back to TypeScript: what was written there is still there
        language.select_option("TypeScript")
        assert "=> a + b" in editor.inner_text()
        # Every language has starting code
        for name in language.locator("option").all_inner_texts():
            language.select_option(name)
            assert name == "Other" or re.search("add", editor.inner_text(), re.I), name
        assert len(compiled) == 3
        # The end of the round is kept with its assessment, and the list says the problem is solved
        language.select_option("TypeScript")
        before = len(saved)
        page.get_by_role("button", name="Finish").click()
        page.locator(".tech-results").get_by_text("Clear reasoning.").first.wait_for()
        page.wait_for_timeout(500)
        assert saved[0]["language"] == "TypeScript" and saved[0]["review"] == dict(score=14, summary="Clear reasoning.", next="Name the edge cases.") and len(saved) == before and saved[0]["passed"] == 2
        page.get_by_role("button", name="Leave interview").click()
        rows.nth(1).get_by_text("Solved").wait_for()
        # Another round can start from it
        rows.nth(1).click()
        page.get_by_text(re.compile(r"Submissions \(\d+\)")).click()
        entries.first.locator("summary").click()
        entries.first.get_by_role("button", name="Use this code").click()
        page.screenshot(path=str(tmp_path / "again.png"))
        page.get_by_role("button", name="Start interview").click()
        page.get_by_role("log").get_by_text("Today's problem is Problem 1.").wait_for()
        assert "=> a + b" in editor.inner_text()
        ctx.close()
