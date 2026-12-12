"""Full-duplex voice on a rented machine (user, 2026-12-12): Sophon-Realtime started by the companion, and the page's
conversation with it.

`DuplexRunner` starts `remote/duplex.sh` (install, download, then load once her face has taken its memory) and reports
its stage. `talk()` is the page's end: the page sends its microphone (PCM16 mono 16 kHz, binary) and a few JSON
messages; the model's voice goes to her face when it is loaded (the page then hears it with the picture, through /face),
else back to the page as PCM16 binary. What the page is told, as JSON:
    {"type": "started", "voice_rate": 24000, "face": bool}
    {"type": "caption", "role": "interviewer", "text": <delta>}
    {"type": "reply", "state": "started" | "done" | "cancelled"}
    {"type": "you", "state": "started" | "stopped"}        the candidate's speech, as the model hears it
    {"type": "interrupted"}                                the candidate talked over her: what she had not said is dropped
    {"type": "error", "message": ...}
From the page: {"type": "start", "instructions": str, "first": str?, "begin": bool?} (first: words she says at once;
begin: she opens as her instructions say), {"type": "say",
"text"} (she says these words next), {"type": "cancel"} (she stops talking), {"type": "stop"}. Nothing of the conversation is logged.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import socket
import subprocess
import time
from pathlib import Path
from typing import Any

import numpy as np

log = logging.getLogger("midsentence.duplex")
DIR = Path("/root/midsentence/duplex")   # the script's own folder; MS_DUPLEX_DIR points elsewhere (tests)


def folder() -> Path:
    return Path(os.environ.get("MS_DUPLEX_DIR", DIR))


PORT = 8100
VOICE = "emmainterviewer"   # her Kokoro voice (bf_emma), cloned by the model from a short clip made here


def port() -> int:
    return int(os.environ.get("MS_DUPLEX_PORT", PORT))


def port_open(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


class DuplexRunner:
    def __init__(self, script: Path, size: str, card_gb: float | None):
        self.script, self.size, self.card_gb = script, size, card_gb
        self.proc: subprocess.Popen | None = None
        self.adopted: int | None = None   # a run remote/companion.sh started early (its process group)
        self.voice: str | None = None

    @property
    def started(self) -> bool:
        return self.proc is not None or self.adopted is not None

    def adopt(self) -> bool:
        """Takes over the run remote/companion.sh started before the companion (user, 2026-12-12: the duplex model's
        install and download now overlap the face's). Its folder holds "<pid> <size>"."""
        try:
            pid, size = (folder() / "pid").read_text().split()[:2]
            int(pid)
        except (OSError, ValueError):
            return False
        # Adopted even if it has already stopped: its stage file says how it ended (a failure is not started again).
        self.adopted, self.size = int(pid), size
        log.info("duplex: setting up %s (started with the machine)", size)
        return True

    def start(self) -> None:
        if self.size == "none" or self.started:
            return
        folder().mkdir(parents=True, exist_ok=True)
        (folder() / "go").unlink(missing_ok=True)
        out = (folder() / "duplex.log").open("w", encoding="utf-8", errors="replace")
        self.proc = subprocess.Popen(["bash", str(self.script), self.size, str(round(self.card_gb or 32))],
                                     stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, start_new_session=True)
        log.info("duplex: setting up %s", self.size)

    def face_ready(self) -> None:
        """Her face has loaded and holds its memory: the model may load now."""
        if self.started and not (folder() / "go").exists():
            (folder() / "go").write_text("go")

    def stage(self) -> str:
        if self.size == "none":
            return "off"
        try:
            return (folder() / "stage").read_text().strip()[:80] or "starting"
        except OSError:
            return "starting" if self.started else "off"

    def running(self) -> bool:
        return self.stage() == "ready" and port_open(port())

    def status(self) -> dict[str, Any]:
        return {"running": self.running(), "stage": self.stage(), "voice": self.voice}

    def ensure_voice(self, synthesise) -> str:
        """Puts her voice clip in the model's voices folder once (the model silently uses its own default voice for an
        unknown name, which the owner does not want) and returns the name to ask for."""
        if self.voice:
            return self.voice
        model_dir = Path((folder() / "model_dir").read_text().strip())
        style = (folder() / "voice_style").read_text().strip()
        name = f"clone_{VOICE}" if style == "clone_" else VOICE
        clip = model_dir / "voices" / f"{name}.wav"
        if not clip.exists():
            clip.parent.mkdir(parents=True, exist_ok=True)
            pcm, rate = synthesise("Hello, and thanks for joining me today. Before we begin, tell me a little about "
                                   "yourself, and what made you apply for this particular role.")
            import wave
            with wave.open(str(clip), "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(rate)
                w.writeframes(pcm[: rate * 2 * 10])   # at most 10 s: the model wants 3 to 10
        self.voice = name
        return name

    def close(self) -> None:
        if self.adopted is not None and hasattr(os, "killpg"):
            try:
                os.killpg(self.adopted, 15)   # started with setsid: its own process group
            except OSError:
                pass
        if self.proc is not None and self.proc.poll() is None:
            killpg = getattr(os, "killpg", None)   # Linux (a rented machine); elsewhere only the process itself
            try:
                killpg(self.proc.pid, 15) if killpg else self.proc.terminate()
            except OSError:
                self.proc.terminate()


def _event_text(data: dict[str, Any]) -> str:
    error = data.get("error")
    if isinstance(error, dict):
        return str(error.get("message") or error)[:200]
    return str(error or data.get("message") or "the voice model refused")[:200]


async def talk(ws, runner: DuplexRunner, neural, face_on, synthesise) -> None:
    """One conversation: `ws` is the page's (Starlette) socket, already accepted."""
    import websockets
    from starlette.websockets import WebSocketDisconnect

    first = json.loads(await ws.receive_text())
    if first.get("type") != "start":
        await ws.send_text(json.dumps({"type": "error", "message": "start first"}))
        return
    if not runner.running():
        await ws.send_text(json.dumps({"type": "error", "message": f"The live voice is not ready ({runner.stage()})."}))
        return
    try:
        voice = await asyncio.to_thread(runner.ensure_voice, synthesise)
    except (OSError, ValueError) as e:
        await ws.send_text(json.dumps({"type": "error", "message": f"Her voice could not be set up: {type(e).__name__}"}))
        return
    instructions = str(first.get("instructions") or "")[:12000]
    session = {
        "modalities": ["audio", "text"], "input_audio_format": "pcm_f32le", "output_audio_format": "pcm16",
        "voice": voice, "instructions": instructions, "turn_detection": {"type": "server_vad"},
        "extra_body": {"auto_response": True, "language": "en", "history": []},
    }
    face = bool(face_on())
    async with websockets.connect(f"ws://127.0.0.1:{port()}/v1/realtime", max_size=16 * 1024 * 1024, open_timeout=30) as model:
        await model.send(json.dumps({"type": "session.update", "session": session}))
        async with asyncio.timeout(30):
            while True:
                data = json.loads(await model.recv())
                if data.get("type") == "session.created":
                    break
                if data.get("type") == "error":
                    await ws.send_text(json.dumps({"type": "error", "message": _event_text(data)}))
                    return
        await ws.send_text(json.dumps({"type": "started", "voice_rate": 24000, "face": face}))

        async def ask(text: str) -> None:
            # Sophon-Realtime v2 answers response.create only with something to answer ("nothing to answer: send audio +
            # input_audio_buffer.commit, or conversation.item.create with input_text, before response.create", seen
            # 2026-12-12 on a rented card): a bare response.create left her silent.
            await model.send(json.dumps({"type": "conversation.item.create", "item": {
                "type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}}))
            # No per-reply instructions: the small model (4B-Flash) refuses them ("The selected native duplex runtime does
            # not support generation overrides for instructions, voice, ...", user 2026-12-12); the words travel in the item.
            await model.send(json.dumps({"type": "response.create"}))

        async def speak_words(text: str) -> None:
            text = text.strip()[:1500]
            if text:
                say = f"Say exactly the following words, word for word, and nothing else: {text}"
                await ask(say)

        if isinstance(first.get("first"), str):
            await speak_words(first["first"])
        elif first.get("begin"):   # she opens the conversation as her instructions say
            await ask("Please begin.")

        # Her voice into the face in real time (the face worker's timeline is the clock), as /face does with Kokoro.
        pace = {"start": None, "sent": 0, "rate": 24000}

        async def to_face(pcm: bytes, rate: int) -> None:
            if pace["start"] is None or pace["rate"] != rate:
                pace.update(start=time.perf_counter(), sent=0, rate=rate)
            step = rate * 40 // 1000 * 2
            for i in range(0, len(pcm), step):
                chunk = pcm[i:i + step]
                await neural.speak(chunk, rate)
                pace["sent"] += len(chunk) // 2
                ahead = pace["start"] + pace["sent"] / rate - time.perf_counter()
                if ahead > 0.5:   # the model writes faster than she speaks: keep at most half a second ahead
                    await asyncio.sleep(ahead - 0.5)

        async def from_page() -> None:
            while True:
                msg = await ws.receive()
                if msg.get("type") == "websocket.disconnect":
                    return
                if msg.get("bytes"):
                    pcm = np.frombuffer(msg["bytes"], dtype=np.int16).astype(np.float32) / 32768.0
                    await model.send(json.dumps({"type": "input_audio_buffer.append", "audio": base64.b64encode(pcm.tobytes()).decode("ascii"),
                                                 "format": "pcm_f32le", "sample_rate_hz": 16000}))
                elif msg.get("text"):
                    m = json.loads(msg["text"])
                    if m.get("type") == "say" and isinstance(m.get("text"), str):
                        await speak_words(m["text"])
                    elif m.get("type") == "cancel":   # the page stops her (it is closing, or the coach takes over)
                        pace["start"] = None
                        await model.send(json.dumps({"type": "response.cancel"}))
                        if face:
                            await neural.interrupt()
                    elif m.get("type") == "stop":
                        return

        async def from_model() -> None:
            async for raw in model:
                if isinstance(raw, bytes):
                    continue
                data = json.loads(raw)
                kind = data.get("type")
                if kind == "response.output_audio.delta":
                    pcm, rate = base64.b64decode(data.get("delta") or ""), int(data.get("sample_rate_hz") or 24000)
                    if face and pcm:
                        await to_face(pcm, rate)
                    elif pcm:
                        await ws.send_bytes(pcm)
                elif kind in ("response.output_audio_transcript.delta", "response.output_text.delta", "response.text.delta"):
                    await ws.send_text(json.dumps({"type": "caption", "role": "interviewer", "text": data.get("delta", "")}))
                elif kind == "response.created":
                    await ws.send_text(json.dumps({"type": "reply", "state": "started"}))
                elif kind == "response.done":
                    status = (data.get("response") or {}).get("status")
                    pace["start"] = None
                    await ws.send_text(json.dumps({"type": "reply", "state": "cancelled" if status == "cancelled" else "done"}))
                elif kind == "input_audio_buffer.speech_started":
                    await ws.send_text(json.dumps({"type": "you", "state": "started"}))
                elif kind == "input_audio_buffer.speech_stopped":
                    await ws.send_text(json.dumps({"type": "you", "state": "stopped"}))
                if kind == "audio.cancelled" or (kind == "overlap.decision" and data.get("action") == "barge_in"):
                    pace["start"] = None
                    if face:
                        await neural.interrupt()
                    await ws.send_text(json.dumps({"type": "interrupted"}))
                elif kind == "error":
                    await ws.send_text(json.dumps({"type": "error", "message": _event_text(data)}))

        tasks = [asyncio.create_task(from_page()), asyncio.create_task(from_model())]
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        except WebSocketDisconnect:
            pass
        finally:
            for t in tasks:
                t.cancel()
            if face:
                await neural.interrupt()
            try:
                await model.send(json.dumps({"type": "session.close"}))
            except websockets.WebSocketException:
                pass
