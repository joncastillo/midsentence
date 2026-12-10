"""Client for the MidsentenceBridge plugin inside the Unreal app (127.0.0.1 TCP).

Frame: uint32 LE payload length, uint8 type, payload.
  b'J' = UTF-8 JSON.   b'A' = float64 backend time, uint32 sample rate, uint32 seq, PCM16 mono.
The C++ side is unreal/Midsentence/Plugins/MidsentenceBridge; keep the two in step.
"""

from __future__ import annotations

import asyncio
import json
import struct
import time
from collections.abc import Callable
from typing import Any

DEFAULT_PORT = 18790
MAX_FRAME = 4 * 1024 * 1024
_AUDIO_HEADER = struct.Struct("<dII")


def encode_json(obj: dict[str, Any]) -> bytes:
    payload = json.dumps(obj, separators=(",", ":")).encode()
    return struct.pack("<IB", len(payload), ord("J")) + payload


def encode_audio(pcm16: bytes, sample_rate: int, seq: int, backend_time: float) -> bytes:
    if len(pcm16) % 2:
        raise ValueError("PCM16 payload must have an even number of bytes")
    payload = _AUDIO_HEADER.pack(backend_time, sample_rate, seq) + pcm16
    return struct.pack("<IB", len(payload), ord("A")) + payload


def decode_audio(payload: bytes) -> tuple[float, int, int, bytes]:
    t, rate, seq = _AUDIO_HEADER.unpack_from(payload)
    return t, rate, seq, payload[_AUDIO_HEADER.size:]


async def read_frame(reader: asyncio.StreamReader) -> tuple[int, bytes]:
    length, kind = struct.unpack("<IB", await reader.readexactly(5))
    if length > MAX_FRAME:
        raise ValueError(f"frame of {length} bytes refused")
    return kind, await reader.readexactly(length) if length else b""


class AvatarBridge:
    """One connection to the Unreal app. All methods are safe to call when disconnected (they do nothing)."""

    def __init__(self, host: str = "127.0.0.1", port: int = DEFAULT_PORT, clock: Callable[[], float] = time.monotonic):
        self.host, self.port, self._clock = host, port, clock
        self._reader: asyncio.StreamReader | None = None
        self._writer: asyncio.StreamWriter | None = None
        self._tasks: list[asyncio.Task] = []
        self._seq = 0
        self._offset: float | None = None        # backend clock minus Unreal clock
        self._stop_waiters: list[asyncio.Future[float]] = []
        self.ready = asyncio.Event()
        self.info: dict[str, Any] = {}           # the "ready" message: audio2face, protocol
        self.stats: dict[str, Any] = {}          # latest "stats": fps, gpu_ms, buffered_ms, underruns, chunk_age_ms
        self.rtt_ms: float | None = None
        self.last_stop_ms: float | None = None
        self.on_message: Callable[[dict[str, Any]], None] | None = None

    @property
    def connected(self) -> bool:
        return self._writer is not None and not self._writer.is_closing()

    async def connect(self, timeout: float = 3.0) -> None:
        self._reader, self._writer = await asyncio.wait_for(asyncio.open_connection(self.host, self.port), timeout)
        sock = self._writer.get_extra_info("socket")
        if sock is not None:
            import socket
            sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)   # barge-in must not wait for Nagle
        self._tasks = [asyncio.create_task(self._read_loop()), asyncio.create_task(self._ping_loop())]

    async def close(self) -> None:
        for t in self._tasks:
            t.cancel()
        self._tasks = []
        if self._writer is not None:
            self._writer.close()
            try:
                await self._writer.wait_closed()
            except OSError:
                pass
        self._writer = self._reader = None
        self.ready.clear()

    def _send(self, frame: bytes) -> None:
        if self.connected:
            self._writer.write(frame)  # type: ignore[union-attr]

    def send_json(self, obj: dict[str, Any]) -> None:
        self._send(encode_json(obj))

    def send_audio(self, pcm16: bytes, sample_rate: int, received_at: float | None = None) -> None:
        """Forward one chunk of interviewer speech. `received_at` is when it reached the backend (backend clock)."""
        self._seq += 1
        self._send(encode_audio(pcm16, sample_rate, self._seq, self._clock() if received_at is None else received_at))

    def end_utterance(self) -> None:
        self.send_json({"type": "audio_end"})

    def set_state(self, value: str) -> None:
        assert value in ("idle", "listening", "thinking", "speaking")
        self.send_json({"type": "state", "value": value})

    def sound_tag(self, value: str) -> None:
        self.send_json({"type": "tag", "value": value})

    def gaze(self, x: float, y: float) -> None:
        self.send_json({"type": "gaze", "x": max(-1.0, min(1.0, x)), "y": max(-1.0, min(1.0, y))})

    def nod(self) -> None:
        self.send_json({"type": "nod"})

    def select_character(self, name: str) -> None:
        self.send_json({"type": "character", "value": name})

    async def stop_speaking(self, timeout: float = 1.0) -> float | None:
        """Barge-in. Returns the milliseconds Unreal took from receiving the frame to silence, or None on timeout."""
        if not self.connected:
            return None
        fut: asyncio.Future[float] = asyncio.get_running_loop().create_future()
        self._stop_waiters.append(fut)
        self.send_json({"type": "stop_speaking"})
        try:
            return await asyncio.wait_for(fut, timeout)
        except asyncio.TimeoutError:
            return None
        finally:
            if fut in self._stop_waiters:
                self._stop_waiters.remove(fut)

    async def _ping_loop(self) -> None:
        while True:
            msg: dict[str, Any] = {"type": "ping", "t": self._clock()}
            if self._offset is not None:
                msg["offset"] = self._offset
            self.send_json(msg)
            await asyncio.sleep(1.0)

    async def _read_loop(self) -> None:
        assert self._reader
        try:
            while True:
                kind, payload = await read_frame(self._reader)
                if kind != ord("J"):
                    continue
                msg = json.loads(payload)
                self._handle(msg)
        except (asyncio.IncompleteReadError, ConnectionError, OSError):
            self.ready.clear()
            if self._writer is not None:
                self._writer.close()

    def _handle(self, msg: dict[str, Any]) -> None:
        kind = msg.get("type")
        if kind == "ready":
            self.info = msg
            self.ready.set()
        elif kind == "pong":
            now = self._clock()
            rtt = now - float(msg["t"])
            self.rtt_ms = rtt * 1000
            # Unreal stamped its clock roughly half a round trip after we sent ours.
            self._offset = (float(msg["t"]) + rtt / 2) - float(msg["unreal_t"])
        elif kind == "stats":
            self.stats = msg
        elif kind == "stopped":
            self.last_stop_ms = float(msg["ms"])
            for fut in self._stop_waiters:
                if not fut.done():
                    fut.set_result(self.last_stop_ms)
        if self.on_message:
            self.on_message(msg)
