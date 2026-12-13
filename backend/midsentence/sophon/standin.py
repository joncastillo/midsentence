"""A local stand-in for Sophon-Realtime, so the interview loop can run with no rented GPU.

It speaks the same /v1/realtime events (see docs/REFERENCE.md) but has no intelligence: it greets, waits until the candidate has
spoken and then paused, and answers with a fixed clip. If the candidate speaks while it is talking it stops and sends
`audio.cancelled`, like the real model's barge-in. Used for development and for tests; never a substitute in a real session.
"""

from __future__ import annotations

import asyncio
import base64
import json
import wave
from pathlib import Path

import numpy as np
import websockets

LINES = [
    "Hi, thanks for joining. This is the stand-in voice, so I can't really listen yet. Tell me about yourself.",
    "Thanks. This reply is a fixed recording, used to test the conversation loop.",
]
SPEECH_RMS = 0.015          # float32 full scale; quiet room noise sits well below this
END_OF_TURN_S = 0.8
BARGE_IN_S = 0.2            # this much continuous speech interrupts the reply
CHUNK_S = 0.08


def _load_clip(path: Path | None) -> tuple[bytes, int]:
    if path and path.exists():
        with wave.open(str(path), "rb") as w:
            if w.getnchannels() == 1 and w.getsampwidth() == 2:
                return w.readframes(w.getnframes()), w.getframerate()
    rate = 24000   # no clip: a soft tone that still drives the interviewer's mouth
    t = np.arange(rate * 3) / rate
    tone = np.sin(2 * np.pi * 180 * t) * (0.5 + 0.5 * np.sin(2 * np.pi * 3 * t)) * 9000
    return tone.astype("<i2").tobytes(), rate


class StandInSophon:
    def __init__(self, clip: Path | None = None):
        self.pcm, self.rate = _load_clip(clip)
        self.server: websockets.Server | None = None
        self.port = 0

    async def start(self) -> int:
        self.server = await websockets.serve(self._handle, "127.0.0.1", 0, max_size=16 * 1024 * 1024)
        self.port = self.server.sockets[0].getsockname()[1]
        return self.port

    @property
    def url(self) -> str:
        return f"ws://127.0.0.1:{self.port}/v1/realtime"

    async def stop(self) -> None:
        if self.server:
            self.server.close()
            await self.server.wait_closed()

    async def _handle(self, ws) -> None:
        reply: asyncio.Task | None = None
        turn = 0
        heard_s = speech_run_s = silence_s = 0.0

        async def speak(index: int) -> None:
            text = LINES[min(index, len(LINES) - 1)]
            words = text.split(" ")
            step = int(self.rate * CHUNK_S) * 2
            chunks = [self.pcm[i:i + step] for i in range(0, len(self.pcm), step)]
            for i, chunk in enumerate(chunks):
                await ws.send(json.dumps({"type": "response.output_audio.delta",
                                          "delta": base64.b64encode(chunk).decode("ascii"), "sample_rate_hz": self.rate}))
                lo, hi = i * len(words) // len(chunks), (i + 1) * len(words) // len(chunks)
                if hi > lo:
                    await ws.send(json.dumps({"type": "response.output_audio_transcript.delta",
                                              "delta": " ".join(words[lo:hi]) + " "}))
                await asyncio.sleep(CHUNK_S * 0.9)     # a little faster than real time, like the real model
            await ws.send(json.dumps({"type": "response.done"}))

        try:
            async for raw in ws:
                data = json.loads(raw)
                kind = data.get("type")
                if kind == "session.update":
                    if turn == 0 and reply is None:
                        await ws.send(json.dumps({"type": "session.created"}))
                        reply = asyncio.create_task(speak(0))
                        turn = 1
                    else:
                        await ws.send(json.dumps({"type": "session.updated"}))
                elif kind == "input_audio_buffer.append":
                    if data.get("format") != "pcm_f32le" or data.get("sample_rate_hz") != 16000:
                        await ws.send(json.dumps({"type": "error", "error": {"message": "input must be pcm_f32le at 16000 Hz"}}))
                        continue
                    frame = np.frombuffer(base64.b64decode(data["audio"]), dtype="<f4")
                    if not len(frame):
                        continue
                    seconds = len(frame) / 16000
                    if float(np.sqrt(np.mean(frame * frame))) >= SPEECH_RMS:
                        speech_run_s += seconds
                        heard_s += seconds
                        silence_s = 0.0
                        if reply and not reply.done() and speech_run_s >= BARGE_IN_S:
                            reply.cancel()
                            reply = None        # one cancellation per reply, however long the candidate keeps talking
                            await ws.send(json.dumps({"type": "audio.cancelled"}))
                    else:
                        speech_run_s = 0.0
                        silence_s += seconds
                        talking = reply is not None and not reply.done()
                        if heard_s >= 0.4 and silence_s >= END_OF_TURN_S and not talking:
                            reply = asyncio.create_task(speak(turn))
                            turn += 1
                            heard_s = 0.0
                elif kind == "session.close":
                    break
        except websockets.ConnectionClosed:
            pass
        finally:
            if reply:
                reply.cancel()
