"""One live interview: microphone frames from the browser go to the voice model; its speech goes to the interviewer.

Browser protocol on /ws/interview:
  browser -> backend   binary: float32 LE mono 16 kHz microphone frames (the format Sophon requires)
  backend -> browser   {"type": "state", "value": "connecting" | "live" | "ended", "stand_in": bool}
                       {"type": "caption", "text": <delta>}     interviewer's words as they are spoken
                       {"type": "turn_done"}                    the interviewer finished a reply
                       {"type": "interrupted"}                  the candidate spoke over the interviewer
                       {"type": "error", "message": str}
                       {"type": "voice", "rate": int} then binary PCM16 mono frames: her voice, only when the animated
                       face is off (the conversation model fills the graphics card, so the two cannot run together)

With the animated face on, her voice is not sent here: it travels with the video on /ws/avatar so lips and sound stay together.
"""

from __future__ import annotations

import asyncio
import logging
import socket
from pathlib import Path
from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..config import PROMPTS_DIR, AppConfig
from ..sophon.realtime import SophonRealtime
from ..sophon.standin import StandInSophon

log = logging.getLogger("midsentence.interview")
router = APIRouter()


def _port_open(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


def check_voice(voice: str, language: str, voices_dir: str) -> None:
    """Sophon answers an unknown voice in its default one ("chelsie") with only a log warning, so refuse here instead."""
    if voice.strip().lower().startswith("chelsie") or not voice.strip():
        raise RuntimeError("The interviewer's voice is not set to one you chose. Pick a voice in Settings.")
    if voices_dir:
        folder = Path(voices_dir)
        names = {f"{voice}{ext}" for ext in (".wav", ".flac", ".pt")} | {f"{voice}_{language}{ext}" for ext in (".wav", ".flac", ".pt")}
        if folder.is_dir() and not any((folder / n).is_file() for n in names):
            raise RuntimeError(f"The voice '{voice}' is not in the model's voices folder, so the model would use a different one.")


SPOKEN_STYLE = """

You are speaking aloud in a live conversation. Keep each turn short: one to three sentences, then stop and listen.
Never read out lists or headings. Never answer as the candidate. If the candidate greets you, greet them back in one
sentence and ask your first question.
If the candidate asks you to repeat or rephrase the question, or says they did not hear it, ask the same question again (in other words only if they asked for that) and wait: that is not an answer, so do not move on or follow up.
"""


def _context(ws: WebSocket, user_id: int) -> str:
    """The signed-in person's resume and job description, for the interviewer's instructions."""
    try:
        from ..practice.routes import _profile
        profile = _profile(ws, user_id)   # only reads app.state, which a WebSocket has too
    except Exception:  # noqa: BLE001 - the interview still works without them
        return ""
    out = ""
    if profile.get("job_description"):
        out += f"\nJob description:\n{profile['job_description'][:3000]}\n"
    if profile.get("resume"):
        out += f"\nCandidate's resume:\n{profile['resume'][:3000]}\n"
    return out


class InterviewSession:
    """`avatar` needs `speak(pcm16, rate)` and `interrupt()`; `send` delivers one JSON event to the browser."""

    def __init__(self, cfg: AppConfig, avatar: Any, send, *, sophon_url: str | None = None, send_audio=None,
                 context: str = ""):
        self.cfg, self.avatar, self.send = cfg, avatar, send
        self.send_audio = send_audio       # binary frames to the browser, for voice-only sessions
        self.context = context             # resume and job description, added to the interviewer's instructions
        self._voice_rate: int | None = None
        self._url = sophon_url
        self._stand_in: StandInSophon | None = None
        self.sophon: SophonRealtime | None = None
        self._events: asyncio.Task | None = None

    async def start(self) -> None:
        s = self.cfg.sophon
        url = self._url
        if url is None and _port_open(s.local_port):
            url = f"ws://127.0.0.1:{s.local_port}/v1/realtime"
        if url is None and not s.stand_in:
            raise RuntimeError("The conversation model is not running. Start it first; it takes about five minutes.")
        if url is None:   # development: run the loop with the local stand-in
            self._stand_in = StandInSophon(self.cfg.paths.resolve(self.cfg.avatar.test_clip))
            await self._stand_in.start()
            url = self._stand_in.url
        if self._stand_in is None:
            check_voice(s.voice, s.language, s.local_voices_dir if s.source == "local" else "")
        await self.send({"type": "state", "value": "connecting", "stand_in": self._stand_in is not None})
        prompt = (PROMPTS_DIR / "behavioral_default.md").read_text(encoding="utf-8") + SPOKEN_STYLE + self.context
        self.voice_only = self.send_audio is not None and not getattr(self.avatar, "connected", True)
        self.sophon = SophonRealtime(url, voice=s.voice, language=s.language, instructions=prompt,
                                     input_rate=s.input_sample_rate)
        await self.sophon.connect()
        self._events = asyncio.create_task(self._pump_events())
        await self.send({"type": "state", "value": "live", "stand_in": self._stand_in is not None, "voice_only": self.voice_only})

    async def microphone(self, f32le: bytes) -> None:
        if self.sophon:
            await self.sophon.send_audio(f32le)

    async def _pump_events(self) -> None:
        assert self.sophon is not None
        async for event in self.sophon.events():
            if event.kind == "audio" and self.voice_only:
                if self._voice_rate != event.sample_rate:
                    self._voice_rate = event.sample_rate
                    await self.send({"type": "voice", "rate": event.sample_rate})
                await self.send_audio(event.audio)
            elif event.kind == "audio":
                await self.avatar.speak(event.audio, event.sample_rate)
            elif event.kind == "text":
                await self.send({"type": "caption", "text": event.text})
            elif event.kind == "done":
                await self.send({"type": "turn_done"})
            elif event.kind == "cancelled":
                await self.avatar.interrupt()
                await self.send({"type": "interrupted"})
            elif event.kind == "error":
                log.error("Sophon error: %s", event.text)
                await self.send({"type": "error", "message": event.text})

    async def close(self) -> None:
        if self._events:
            self._events.cancel()
        await self.avatar.interrupt()      # the interviewer must not keep talking after the session ends
        if self.sophon:
            await self.sophon.close()
        if self._stand_in:
            await self._stand_in.stop()


@router.websocket("/ws/interview")
async def interview_socket(ws: WebSocket) -> None:
    from ..auth import websocket_user
    await ws.accept()
    user = await websocket_user(ws)
    if user is None:
        return
    state = ws.app.state
    if getattr(state, "interview", None) is not None:
        await ws.send_json({"type": "error", "message": "An interview is already running in another tab."})
        await ws.close()
        return
    session = InterviewSession(state.config, state.neural, ws.send_json, send_audio=ws.send_bytes,
                               context=_context(ws, user))
    state.interview = session
    try:
        await session.start()
        while True:
            await session.microphone(await ws.receive_bytes())
    except WebSocketDisconnect:
        pass
    except (OSError, RuntimeError, TimeoutError) as e:
        log.error("interview failed: %s", e)
        try:
            await ws.send_json({"type": "error", "message": f"Could not reach the voice model: {e}"})
        except RuntimeError:
            pass
    finally:
        state.interview = None
        await session.close()
