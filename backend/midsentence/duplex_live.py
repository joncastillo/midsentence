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
From the page: {"type": "start", "instructions": str, "first": str?, "begin": bool?, "listen_only": bool?} (first: words
she says at once; begin: she opens as her instructions say; listen_only: the model never replies by itself, it only reports
when the candidate starts and stops talking, and she says only what the page sends: Practice), {"type": "say",
"text"} (she says these words next), {"type": "cancel"} (she stops talking), {"type": "stop"}. Nothing of the conversation is logged.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import re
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
        # The chosen voice's reference (user, 2026-12-13): a callable giving (voice id, its sample's audio) or None, so
        # the model speaks as that voice instead of the Kokoro Emma clip.
        self.reference: Any = None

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
        # On a rented machine remote/companion.sh leaves a wrapper that first unpacks the Normal model's packs (skipping
        # those already unpacked), then becomes duplex.sh: used when the live voice starts later (switched on, or the
        # machine switched from Studio to Interview), so it is not installed from scratch.
        wrapper = folder().parent / "duplex_start.sh"
        first = ["bash", str(wrapper), str(self.script)] if self.size == "small" and wrapper.exists() else ["bash", str(self.script)]
        self.proc = subprocess.Popen([*first, self.size, str(round(self.card_gb or 32))],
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
        ref = None
        if self.reference is not None:
            try:
                ref = self.reference()
            except Exception:  # no sample: Emma's clip as before
                log.warning("duplex: the chosen voice's sample could not be read", exc_info=True)
        base = f"fish{''.join(c for c in ref[0] if c.isalnum())[:16]}" if ref else VOICE
        model_dir = Path((folder() / "model_dir").read_text().strip())
        style = (folder() / "voice_style").read_text().strip()
        name = f"clone_{base}" if style == "clone_" else base
        if self.voice == name:
            return name
        clip = model_dir / "voices" / f"{name}.wav"
        if not clip.exists() and ref:
            clip.parent.mkdir(parents=True, exist_ok=True)
            try:
                _write_clip(clip, ref[1])
            except Exception:  # an unreadable or too short sample: Emma's clip instead
                log.warning("duplex: no clip could be made from the chosen voice's sample", exc_info=True)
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

    def stop(self) -> None:
        """Unloads the live voice model from the card (user, 2026-12-13: switching it off frees the card for other
        things); `start` sets it up again (installed and downloaded already, so it only loads)."""
        self.close()
        for pgid in (self.adopted, self.proc.pid if self.proc is not None else None):
            if pgid is None or not hasattr(os, "killpg"):
                continue
            for _ in range(20):   # the server's processes take a moment to let go of the card
                try:
                    os.killpg(pgid, 0)
                except OSError:
                    break
                time.sleep(0.5)
            else:
                try:
                    os.killpg(pgid, 9)
                except OSError:
                    pass
        self.proc, self.adopted, self.voice = None, None, None
        for name in ("pid", "go", "stage"):
            (folder() / name).unlink(missing_ok=True)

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


def _write_clip(clip: Path, audio: bytes) -> None:
    """The model's reference clip from a voice sample (any container PyAV reads): from the first sound, 3 to 10 s, 24 kHz PCM16."""
    import wave

    from .practice import clonevoice

    rate = 24000
    x = clonevoice.decode(audio, rate)
    loud = np.flatnonzero(np.abs(x) > 0.02)
    if len(loud) == 0 or len(x) - loud[0] < rate * 3:
        raise ValueError("the sample has under 3 s of sound")
    x = x[max(0, loud[0] - rate // 10):][: rate * 10]
    x = x / max(1e-6, float(np.max(np.abs(x)))) * 0.9
    with wave.open(str(clip), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((x * 32767).astype("<i2").tobytes())


SPEECH_ONLY = "speech input only"   # what the small model (4B-Flash) answers to a turn made of text


def _resample(x: np.ndarray, rate: int, to: int) -> np.ndarray:
    if rate == to or len(x) == 0:
        return x.astype(np.float32)
    n = max(1, int(len(x) * to / rate))
    return np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)


def _to_model_audio(pcm16: bytes, rate: int) -> np.ndarray:
    """Kokoro's PCM16 as the model's input: float32 mono at 16 kHz."""
    return _resample(np.frombuffer(pcm16, dtype="<i2").astype(np.float32) / 32768.0, rate, 16000)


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
        "voice": voice, "instructions": instructions,
        # listen_only: no reply of its own (user, 2026-12-12: the small model jumped in at every pause in an answer, and
        # the page took that as the answer finished). Both switches are off for it: either alone still let it reply.
        "turn_detection": {"type": "server_vad", **({"create_response": False} if first.get("listen_only") else {})},
        "extra_body": {"auto_response": not first.get("listen_only"), "language": "en", "history": []},
    }
    face = bool(face_on())   # at the start, for the page; each sound below asks again (a page may connect or drop the face
    # mid-conversation: user, 2026-12-12, her voice went to a face nobody was watching after a restart)
    # The small model (Sophon 4B-Flash, model-native) takes a turn only from speech: a text item with response.create is
    # refused ("This duplex model answers speech input only", user 2026-12-12: the interview never opened), and a session
    # seeded with initial_user_text stays silent until it hears someone (tried on a rented RTX 5090). So for it, words
    # meant for her are spoken to it with Kokoro, as if from the microphone, and words she must say exactly are said by
    # Kokoro straight into her face. The larger models keep the text route; if one refuses it the same way, it switches.
    mode = {"speech_only": runner.size == "small", "pending": None, "injecting": False, "replying": False}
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

        async def ask_by_speech(text: str) -> None:
            pcm, rate = await asyncio.to_thread(synthesise, text)
            audio = np.concatenate([np.zeros(4800, np.float32), _to_model_audio(pcm, rate), np.zeros(9600, np.float32)])
            mode["injecting"] = True   # the page's microphone is held back meanwhile: one stream into the model
            try:
                for i in range(0, len(audio), 1600):   # 100 ms pieces, in real time, as a microphone would send them
                    await model.send(json.dumps({"type": "input_audio_buffer.append", "format": "pcm_f32le", "sample_rate_hz": 16000,
                                                 "audio": base64.b64encode(audio[i:i + 1600].tobytes()).decode("ascii")}))
                    await asyncio.sleep(0.1)
            finally:
                mode["injecting"] = False

        async def ask(text: str) -> None:
            if mode["speech_only"]:
                await ask_by_speech(text)
                return
            mode["pending"] = text   # asked again by speech if this model refuses text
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
            if not text:
                return
            if not mode["speech_only"]:
                await ask(f"Say exactly the following words, word for word, and nothing else: {text}")
                return
            # The small model cannot be told what to say: Kokoro says the words, as one of her replies. Sentence by
            # sentence, the next made while this one plays, so she starts within a second or so (user, 2026-12-12: the
            # live coach's note came about 5 s late when the whole of it was made first).
            parts = [p for p in re.split(r"(?<=[.!?])\s+", text) if p.strip()] or [text]
            await ws.send_text(json.dumps({"type": "reply", "state": "started"}))
            await ws.send_text(json.dumps({"type": "caption", "role": "interviewer", "text": text}))
            asked = time.perf_counter()
            made = asyncio.create_task(asyncio.to_thread(synthesise, parts[0]))
            try:
                for i in range(len(parts)):
                    pcm, rate = await made
                    if i == 0:   # timings only, never the words
                        log.info("duplex: a set line of %d sentences, first sound after %d ms", len(parts), (time.perf_counter() - asked) * 1000)
                    if i + 1 < len(parts):
                        made = asyncio.create_task(asyncio.to_thread(synthesise, parts[i + 1]))
                    if face_on():
                        await to_face(pcm, rate)
                    else:
                        voice = (_resample(np.frombuffer(pcm, dtype="<i2").astype(np.float32), rate, 24000)).astype("<i2").tobytes()
                        for j in range(0, len(voice), 9600):
                            await ws.send_bytes(voice[j:j + 9600])
            except asyncio.CancelledError:
                made.cancel()
                pace["start"] = None
                await ws.send_text(json.dumps({"type": "reply", "state": "cancelled"}))
                raise
            pace["start"] = None
            await ws.send_text(json.dumps({"type": "reply", "state": "done"}))

        speaking: dict[str, asyncio.Task | None] = {"task": None}

        def say_soon(text: str) -> None:
            # Spoken beside the page's socket, not inside it: the microphone and "cancel" keep arriving while she talks.
            old = speaking["task"]
            if old and not old.done():
                old.cancel()
            speaking["task"] = asyncio.create_task(speak_words(text))
            tasks.append(speaking["task"])

        async def opening() -> None:
            if isinstance(first.get("first"), str):
                await speak_words(first["first"])
            elif first.get("begin"):   # she opens the conversation as her instructions say
                await ask("Hello, I'm ready for the interview. Please begin." if mode["speech_only"] else "Please begin.")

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
                    if mode["injecting"]:
                        continue
                    pcm = np.frombuffer(msg["bytes"], dtype=np.int16).astype(np.float32) / 32768.0
                    await model.send(json.dumps({"type": "input_audio_buffer.append", "audio": base64.b64encode(pcm.tobytes()).decode("ascii"),
                                                 "format": "pcm_f32le", "sample_rate_hz": 16000}))
                elif msg.get("text"):
                    m = json.loads(msg["text"])
                    if m.get("type") == "say" and isinstance(m.get("text"), str):
                        say_soon(m["text"])
                    elif m.get("type") == "cancel":   # the page stops her (it is closing, or the coach takes over)
                        if speaking["task"] and not speaking["task"].done():
                            speaking["task"].cancel()
                        pace["start"] = None
                        # Only while the model itself is replying: otherwise it answers "response.cancel requires an
                        # active response", which used to end the page's live voice (user, 2026-12-12).
                        if mode["replying"]:
                            await model.send(json.dumps({"type": "response.cancel"}))
                        if face_on():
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
                    if face_on() and pcm:
                        await to_face(pcm, rate)
                    elif pcm:
                        await ws.send_bytes(pcm)
                elif kind in ("response.output_audio_transcript.delta", "response.output_text.delta", "response.text.delta"):
                    await ws.send_text(json.dumps({"type": "caption", "role": "interviewer", "text": data.get("delta", "")}))
                elif kind == "response.created":
                    mode["replying"] = True
                    await ws.send_text(json.dumps({"type": "reply", "state": "started"}))
                elif kind == "response.done":
                    mode["replying"] = False
                    status = (data.get("response") or {}).get("status")
                    pace["start"] = None
                    await ws.send_text(json.dumps({"type": "reply", "state": "cancelled" if status == "cancelled" else "done"}))
                elif kind == "input_audio_buffer.speech_started":
                    await ws.send_text(json.dumps({"type": "you", "state": "started"}))
                elif kind == "input_audio_buffer.speech_stopped":
                    await ws.send_text(json.dumps({"type": "you", "state": "stopped"}))
                if kind == "audio.cancelled" or (kind == "overlap.decision" and data.get("action") == "barge_in"):
                    pace["start"] = None
                    if face_on():
                        await neural.interrupt()
                    await ws.send_text(json.dumps({"type": "interrupted"}))
                elif kind == "error":
                    message = _event_text(data)
                    if "requires an active response" in message:   # a cancel that crossed the end of her reply
                        mode["replying"] = False
                        continue
                    if SPEECH_ONLY in message and not mode["speech_only"]:
                        mode["speech_only"] = True
                        if mode["pending"]:
                            tasks.append(asyncio.create_task(ask_by_speech(mode["pending"])))
                        continue
                    await ws.send_text(json.dumps({"type": "error", "message": message}))

        tasks: list[asyncio.Task] = []
        talking = [asyncio.create_task(from_page()), asyncio.create_task(from_model())]
        tasks += [*talking, asyncio.create_task(opening())]
        try:
            await asyncio.wait(talking, return_when=asyncio.FIRST_COMPLETED)
        except WebSocketDisconnect:
            pass
        finally:
            for t in tasks:
                t.cancel()
            if face_on():
                await neural.interrupt()
            try:
                await model.send(json.dumps({"type": "session.close"}))
            except websockets.WebSocketException:
                pass
