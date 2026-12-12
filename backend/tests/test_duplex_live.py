"""The companion's full-duplex relay (duplex_live.talk) against the stand-in model: her voice reaches the page, her words
come as captions, and talking over her is reported and stops her."""

import asyncio
import json

import numpy as np
import pytest

from midsentence import duplex_live
from midsentence.sophon.standin import StandInSophon


class Page:
    """The page's end of the socket, as Starlette's WebSocket presents it to the relay."""

    def __init__(self) -> None:
        self.inbox: asyncio.Queue = asyncio.Queue()
        self.texts: list[dict] = []
        self.voice = 0

    async def receive_text(self) -> str:
        return (await self.inbox.get())["text"]

    async def receive(self) -> dict:
        return await self.inbox.get()

    async def send_text(self, text: str) -> None:
        self.texts.append(json.loads(text))

    async def send_bytes(self, data: bytes) -> None:
        self.voice += len(data)

    def said(self, kind: str) -> list[dict]:
        return [t for t in self.texts if t["type"] == kind]


def speech(seconds: float) -> bytes:
    t = np.arange(int(16000 * seconds)) / 16000
    return (np.sin(2 * np.pi * 220 * t) * 12000).astype("<i2").tobytes()


def test_talk_relays_voice_captions_and_barge_in(tmp_path, monkeypatch):
    async def run() -> Page:
        model = StandInSophon()
        port = await model.start()
        monkeypatch.setenv("MS_DUPLEX_DIR", str(tmp_path))
        monkeypatch.setenv("MS_DUPLEX_PORT", str(port))
        (tmp_path / "stage").write_text("ready")
        (tmp_path / "model_dir").write_text(str(tmp_path / "model"))
        (tmp_path / "voice_style").write_text("plain")
        runner = duplex_live.DuplexRunner(tmp_path / "none.sh", "small", 32)
        page = Page()
        await page.inbox.put({"type": "websocket.receive", "text": json.dumps({"type": "start", "instructions": "Be an interviewer."})})
        talking = asyncio.create_task(duplex_live.talk(page, runner, None, lambda: False, lambda text: (b"\0\0" * 24000 * 4, 24000)))
        for _ in range(100):   # the stand-in greets at once
            await asyncio.sleep(0.05)
            if page.voice > 24000:
                break
        for i in range(0, len(speech(0.6)), 1920):   # talk over her, in 60 ms pieces
            await page.inbox.put({"type": "websocket.receive", "bytes": speech(0.6)[i:i + 1920]})
            await asyncio.sleep(0.06)
        await asyncio.sleep(0.3)
        await page.inbox.put({"type": "websocket.receive", "text": json.dumps({"type": "stop"})})
        await asyncio.wait_for(talking, 10)
        await model.stop()
        return page

    page = asyncio.run(run())
    assert page.said("started") and page.said("started")[0]["face"] is False
    assert page.voice > 24000, "her voice did not reach the page"
    assert page.said("caption"), "no captions"
    assert page.said("interrupted"), "talking over her was not reported"
    assert (tmp_path / "model" / "voices" / f"{duplex_live.VOICE}.wav").exists(), "her voice clip was not put in place"


def test_companion_socket_and_health(tmp_path, monkeypatch):
    """The companion's /duplex/talk and /health with the stand-in model in another thread."""
    import threading

    from fastapi.testclient import TestClient

    from midsentence import companion

    loop = asyncio.new_event_loop()
    model = StandInSophon()
    threading.Thread(target=loop.run_forever, daemon=True).start()
    port = asyncio.run_coroutine_threadsafe(model.start(), loop).result(10)
    monkeypatch.setenv("MS_DUPLEX_DIR", str(tmp_path))
    monkeypatch.setenv("MS_DUPLEX_PORT", str(port))
    (tmp_path / "stage").write_text("ready")
    (tmp_path / "model_dir").write_text(str(tmp_path / "model"))
    (tmp_path / "voice_style").write_text("plain")
    app = companion.create_app("sonnet", port=8799, tunnel_port=None, replies="none")
    app.state.duplex.size = "small"
    app.state.duplex.voice = duplex_live.VOICE   # no Kokoro here: the clip is taken as made
    origin = {"origin": "https://midsentence.joncastillo.dev"}
    with TestClient(app) as client:
        health = client.get("/health", headers=origin).json()
        assert health["duplex"]["running"] is True and health["duplex"]["stage"] == "ready"
        with client.websocket_connect("/duplex/talk", headers=origin) as ws:
            ws.send_text(json.dumps({"type": "start", "instructions": "Be an interviewer."}))
            started = json.loads(ws.receive_text())
            assert started["type"] == "started"
            got = {"voice": 0, "caption": 0}
            while got["voice"] < 24000 or not got["caption"]:
                m = ws.receive()
                if m.get("bytes"):
                    got["voice"] += len(m["bytes"])
                elif m.get("text") and json.loads(m["text"])["type"] == "caption":
                    got["caption"] += 1
            ws.send_text(json.dumps({"type": "stop"}))
    asyncio.run_coroutine_threadsafe(model.stop(), loop).result(10)
    loop.call_soon_threadsafe(loop.stop)


def test_runner_adopts_the_early_run(tmp_path, monkeypatch):
    """remote/companion.sh starts duplex.sh with the machine; the companion takes it over instead of starting another."""
    monkeypatch.setenv("MS_DUPLEX_DIR", str(tmp_path))
    runner = duplex_live.DuplexRunner(tmp_path / "none.sh", "none", 48)
    assert not runner.adopt() and not runner.started and runner.stage() == "off"
    (tmp_path / "pid").write_text("999999 mid\n")
    (tmp_path / "stage").write_text("downloading")
    runner = duplex_live.DuplexRunner(tmp_path / "none.sh", "none", 48)
    assert runner.adopt() and runner.started and runner.size == "mid"
    runner.start()   # does nothing: one run only
    assert runner.proc is None and runner.stage() == "downloading"
    runner.face_ready()
    assert (tmp_path / "go").read_text() == "go"


def test_duplex_choice_from_the_command_line():
    import subprocess
    import sys
    from midsentence import duplex
    out = subprocess.run([sys.executable, duplex.__file__, "auto", "small"], capture_output=True, text=True, check=True).stdout.split()
    assert out[0] in ("none", "small") and out[1].isdigit()
