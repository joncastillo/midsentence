"""Client for Sophon-Realtime's /v1/realtime WebSocket (OpenAI-Realtime-style events; details in CLAUDE.md).

Input is float32 LE mono at 16 kHz; the server rejects anything else. Output audio is PCM16 mono, 24 kHz by default.
The v2 build's exact input format is still to be confirmed on a real instance (Phase 3).
"""

from __future__ import annotations

import asyncio
import base64
import json
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any

import websockets

TEXT_EVENTS = {"response.output_audio_transcript.delta", "response.output_text.delta", "response.text.delta"}


@dataclass
class Event:
    kind: str                 # audio | text | done | cancelled | error
    audio: bytes = b""
    sample_rate: int = 24000
    text: str = ""


class SophonRealtime:
    def __init__(self, url: str, *, voice: str, language: str, instructions: str, input_rate: int = 16000,
                 history: list[dict[str, Any]] | None = None, headers: dict[str, str] | None = None):
        self.url = url
        self.voice, self.language, self.instructions = voice, language, instructions
        self.input_rate = input_rate
        self.history = history or []
        self.headers = headers or {}      # e.g. the bearer token of a relay or gate in front of the model
        self._ws: websockets.ClientConnection | None = None

    def _session(self) -> dict[str, Any]:
        return {
            "modalities": ["audio", "text"],
            "input_audio_format": "pcm_f32le",
            "output_audio_format": "pcm16",
            "voice": self.voice,
            "instructions": self.instructions,
            "turn_detection": {"type": "server_vad"},
            "extra_body": {"auto_response": True, "language": self.language, "history": self.history},
        }

    async def connect(self, timeout: float = 30.0) -> None:
        self._ws = await websockets.connect(self.url, max_size=16 * 1024 * 1024, open_timeout=timeout,
                                            additional_headers=self.headers or None)
        await self._ws.send(json.dumps({"type": "session.update", "session": self._session()}))
        async with asyncio.timeout(timeout):
            while True:
                data = json.loads(await self._ws.recv())
                if data.get("type") == "session.created":
                    return
                if data.get("type") == "error":
                    raise RuntimeError(f"Sophon refused the session: {_error_text(data)}")

    async def send_audio(self, f32le: bytes) -> None:
        assert self._ws is not None
        await self._ws.send(json.dumps({
            "type": "input_audio_buffer.append", "audio": base64.b64encode(f32le).decode("ascii"),
            "format": "pcm_f32le", "sample_rate_hz": self.input_rate}))

    async def set_instructions(self, instructions: str) -> None:
        """Takes effect from the next reply. The voice cannot change once audio has started."""
        assert self._ws is not None
        self.instructions = instructions
        await self._ws.send(json.dumps({"type": "session.update", "session": self._session()}))

    async def events(self) -> AsyncIterator[Event]:
        assert self._ws is not None
        async for raw in self._ws:
            if isinstance(raw, bytes):
                continue
            data = json.loads(raw)
            kind = data.get("type")
            if kind == "response.output_audio.delta":
                yield Event("audio", audio=base64.b64decode(data["delta"]), sample_rate=int(data.get("sample_rate_hz", 24000)))
            elif kind in TEXT_EVENTS:
                yield Event("text", text=data.get("delta", ""))
            elif kind == "response.done":
                # v2 (29B) reports being talked over as a reply that ends with status "cancelled".
                yield Event("cancelled" if (data.get("response") or {}).get("status") == "cancelled" else "done")
            elif kind == "audio.cancelled" or (kind == "overlap.decision" and data.get("action") == "barge_in"):
                # The 4B-Flash build (run 2026-12-10) never sends audio.cancelled: being talked over arrives as
                # overlap.decision with action "barge_in", about 0.25 s after the speech starts.
                yield Event("cancelled")
            elif kind == "error":
                yield Event("error", text=_error_text(data))

    async def close(self) -> None:
        if self._ws is None:
            return
        try:
            await self._ws.send(json.dumps({"type": "session.close"}))
        except websockets.WebSocketException:
            pass
        await self._ws.close()
        self._ws = None


def _error_text(data: dict[str, Any]) -> str:
    error = data.get("error")
    if isinstance(error, dict):
        return str(error.get("message") or error)
    return str(error or data.get("message") or data)
