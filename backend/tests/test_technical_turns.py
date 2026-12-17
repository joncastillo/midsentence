"""Coding and system design turn by turn (user, 2026-12-18): the built page, a made-up microphone and made-up answers."""
import math
import struct
import wave
from pathlib import Path
from urllib.parse import urlsplit

import pytest

# The device voice: says nothing, ends at once
VOICE = """
const said = []; window.said = said
class U { constructor(t) { this.text = t } }
window.SpeechSynthesisUtterance = U
Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => [], cancel() {}, resume() {}, addEventListener() {},
  speak(u) { said.push(u.text); setTimeout(() => u.onstart && u.onstart(), 10); setTimeout(() => u.onend && u.onend(), 300) } } })
"""


def microphone(path: Path) -> None:
    """Two seconds of a voice-like buzz, then seven of silence (Chromium plays it over and over)."""
    rate, out = 48000, bytearray()
    for i in range(rate * 9):
        t = i / rate
        v = 0.0
        if 1 <= t < 3:
            v = 0.35 * (0.55 + 0.45 * math.sin(2 * math.pi * 4 * t)) * sum(math.sin(2 * math.pi * 140 * k * t) / k for k in range(1, 14)) / 1.6
        out += struct.pack("<h", int(max(-1, min(1, v)) * 32000))
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(bytes(out))


@pytest.mark.parametrize("kind,replies", [("coding", "pause"), ("design", "ask")])
def test_turn_by_turn_round_needs_no_live_voice(tmp_path, kind, replies):
    pw = pytest.importorskip("playwright.sync_api")
    dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if not (dist / "index.html").exists():
        pytest.skip("Build the frontend before running this browser test")
    wav = tmp_path / "mic.wav"
    microphone(wav)
    asked: list[dict] = []
    saved: list[dict] = []
    rounds = [dict(kind="coding", label="Coding", minutes=60, evidence="Live coding round, 60 min"),
              dict(kind="design", label="System design", minutes=45, evidence="Not confirmed.", general=True)]

    def route(r):
        req, u = r.request, urlsplit(r.request.url)
        if u.scheme not in ("http", "https"):
            return r.continue_()
        if u.hostname != "midsentence.joncastillo.dev":
            return r.abort()
        if u.path == "/api/practice/course":
            return r.fulfill(json=dict(course=dict(pass_average=4, max_attempts=3, sections=[]), progress={}, stale=[],
                                       profile=dict(resume="", resume_name="", job_description="", job_description_name=""),
                                       technical=dict(id=1, signature="s", company="Example", title="Engineer", description="Python required", rounds=rounds)))
        if u.path == "/api/practice/transcribe":
            return r.fulfill(json=dict(text="I would use a monotonic queue.", words=[]))
        if u.path == "/api/practice/technical":
            b = req.post_data_json
            asked.append(b)
            if b["review"]:
                return r.fulfill(json=dict(criteria=["A", "B", "C", "D", "E"], scores=[3, 3, 2, 2, 3], notes=["n"] * 5, summary="Solid.", next="Test more.", writer="Claude Code", visual=False))
            return r.fulfill(json=dict(speech="What is the complexity?", advance=True, coach="Good choice of structure. State the invariant next.", writer="Claude Code", visual=False))
        if u.path == "/api/saved/interview":
            saved.append(req.post_data_json)
            return r.fulfill(json={"id": 1})
        if u.path in ("/api/auth/me", "/api/health"):
            return r.fulfill(json=dict(ok=True, id=1, name="Demo", hosted=True))
        if u.path.startswith("/api/"):
            return r.fulfill(status=503, json={"detail": "Unavailable in fixture"})
        f = dist / (u.path.strip("/") or "index.html")
        return r.fulfill(path=f) if f.is_file() and f.resolve().is_relative_to(dist.resolve()) else r.abort()

    with pw.sync_playwright() as p:
        exe = Path(p.chromium.executable_path)
        if not exe.exists():
            exe = next(exe.parents[2].glob("chromium-*/chrome-win64/chrome.exe"), exe)
        if not exe.exists():
            pytest.skip("Chromium not installed")
        browser = p.chromium.launch(executable_path=exe, headless=True, args=[
            "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", f"--use-file-for-fake-audio-capture={wav}", "--autoplay-policy=no-user-gesture-required"])
        page = browser.new_page(viewport={"width": 1500, "height": 950})
        page.set_default_timeout(20000)
        page.add_init_script(VOICE)
        page.on("dialog", lambda d: d.accept())
        page.route("**/*", route)
        page.goto("https://midsentence.joncastillo.dev/")
        page.locator('button[aria-label="Live Interviews"]:visible').first.click()
        page.get_by_text("GENERAL PRACTICE, 45 MIN").wait_for()
        page.wait_for_timeout(1500)
        page.screenshot(path=str(tmp_path / "home.png"))
        page.get_by_role("button", name="FROM RESEARCH, 60 MIN" if kind == "coding" else "GENERAL PRACTICE, 45 MIN").click()
        # No live voice here: turn by turn is already chosen, and can start
        live, turns = page.get_by_role("button", name="Live voice"), page.get_by_role("button", name="Turn by turn")
        assert turns.get_attribute("aria-pressed") == "true"
        live.click()
        assert page.get_by_role("button", name="Start interview").is_disabled()
        turns.click()
        page.get_by_label("Interviewer replies").select_option(replies)
        page.wait_for_timeout(500)
        page.screenshot(path=str(tmp_path / "lobby.png"))
        page.get_by_role("button", name="Start interview").click()
        log = page.get_by_role("log")
        log.get_by_text("What would you like to clarify").wait_for()
        log.get_by_text("monotonic queue").first.wait_for()
        if replies == "ask":
            page.wait_for_timeout(1500)
            assert not asked
            page.get_by_role("button", name="Reply", exact=True).click()
        log.get_by_text("State the invariant next.").first.wait_for()
        log.get_by_text("What is the complexity?").first.wait_for()
        assert asked[0]["coaching"] is True and asked[0]["history"][-1] == dict(role="candidate", text="I would use a monotonic queue.")
        page.screenshot(path=str(tmp_path / "round.png"))
        assert not any("invariant" in s for s in page.evaluate("said"))  # the note is read, not heard
        if kind == "design":
            page.get_by_label("Diagram label").fill("API")
            page.locator(".tech-board canvas").click()
            page.get_by_role("button", name="Share updated whiteboard").click()
            log.get_by_text("Shared my whiteboard").wait_for()
            page.wait_for_function("document.querySelectorAll('[role=log] .coach').length >= 2")
            assert any(b["image"].startswith("/9j/") and b["coaching"] for b in asked)
        page.set_viewport_size({"width": 390, "height": 844})
        page.get_by_role("button", name="Conversation").click()
        page.get_by_role("button", name="Reply", exact=True).wait_for()
        page.wait_for_timeout(300)
        page.screenshot(path=str(tmp_path / "phone.png"))
        page.set_viewport_size({"width": 1500, "height": 950})
        page.get_by_role("button", name="Finish").click()
        page.get_by_text("13 / 20").wait_for()
        assert asked[-1]["review"] is True and all(t["role"] != "coach" for b in asked for t in b["history"])
        page.get_by_role("button", name="Save transcript and review").click()
        page.get_by_text("Saved in Progress").wait_for()
        assert "State the invariant next." in saved[0]["review"] and {t["role"] for t in saved[0]["history"]} == {"candidate", "interviewer"}
        browser.close()
