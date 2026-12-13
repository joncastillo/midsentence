"""The neural interviewer: owns the FlashHead worker process and the one connection to it.

Speech goes in (`speak`), slices come out and are fanned out to browser sockets unchanged. A slice carries its own audio
and frames, so the browser plays them together and lip-sync does not depend on any clock in this process.

Interruption: `interrupt()` tells the worker to drop speech it has not rendered and tells browsers to cut the audio now.
The worker counts interruptions ("epoch"); a slice cut before the interruption arrives with a lower epoch and the browser
plays its frames without sound.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import struct
import subprocess
import time
import wave
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import websockets

from .. import tied
from ..config import REPO_ROOT, AppConfig

log = logging.getLogger("midsentence.avatar")

WORKER_SCRIPT = REPO_ROOT / "avatar_worker" / "flashhead_worker.py"
WORKER_RATE = 16000


def parse_slice(message: bytes) -> tuple[dict[str, Any], bytes, list[bytes]]:
    """uint32 LE header length, JSON header, PCM16 audio, JPEG frames (see avatar_worker/flashhead_worker.py)."""
    (n,) = struct.unpack_from("<I", message)
    header = json.loads(message[4:4 + n])
    pos = 4 + n
    audio = message[pos:pos + header["audio_bytes"]]
    pos += header["audio_bytes"]
    frames = []
    for size in header["frames"]:
        frames.append(message[pos:pos + size])
        pos += size
    return header, audio, frames


class Resampler:
    """Streaming PCM16 mono resampler (linear interpolation after a short averaging filter when going down).

    Good enough for speech at 24 kHz -> 16 kHz; chunk boundaries are continuous because the tail is carried over.
    """

    def __init__(self, src_rate: int, dst_rate: int = WORKER_RATE):
        self.src, self.dst = src_rate, dst_rate
        self._history = np.zeros(2, dtype=np.float32)   # last two input samples, for the filter
        self._tail = np.zeros(0, dtype=np.float32)      # filtered samples not yet fully used
        self._pos = 0.0   # position of the next output sample, in source samples, relative to _tail[0]

    def feed(self, pcm: bytes) -> bytes:
        if self.src == self.dst:
            return pcm
        x = np.frombuffer(pcm, dtype="<i2").astype(np.float32)
        step = self.src / self.dst
        if step > 1:   # going down: take the edge off what would alias (costs one sample of delay)
            h = np.concatenate([self._history, x])
            x, self._history = 0.25 * h[2:] + 0.5 * h[1:-1] + 0.25 * h[:-2], h[-2:]
        buf = np.concatenate([self._tail, x])
        last = len(buf) - 1
        if last < self._pos:
            self._tail = buf
            return b""
        count = int(np.floor((last - self._pos) / step)) + 1
        out = np.interp(self._pos + step * np.arange(count), np.arange(len(buf)), buf)
        nxt = self._pos + step * count
        consumed = min(int(np.floor(nxt)), last)   # keep the sample the next output interpolates from
        self._pos, self._tail = nxt - consumed, buf[consumed:]
        return np.clip(np.round(out), -32768, 32767).astype("<i2").tobytes()

class NeuralAvatar:
    def __init__(self, config: Callable[[], AppConfig]):
        self._config = config
        self._process: subprocess.Popen | None = None
        self._log_file = None
        self._ws: websockets.ClientConnection | None = None
        self._task: asyncio.Task | None = None
        self._test_task: asyncio.Task | None = None
        self._listeners: set[asyncio.Queue] = set()
        self._resampler: Resampler | None = None
        self.hello: dict[str, Any] | None = None
        self.epoch = 0
        self.slices = 0
        self.last_gen_ms: float | None = None
        self.last_stop_ms: float | None = None
        self.started_at: float | None = None
        self.error: str | None = None

    # ---- worker process -------------------------------------------------------------------------------------------

    @property
    def worker_running(self) -> bool:
        return self._process is not None and self._process.poll() is None

    @property
    def connected(self) -> bool:
        return self._ws is not None and self.hello is not None

    def start_worker(self) -> None:
        """Starts the worker (about 8 GB of GPU memory, about a minute to load). No-op if it is running or reachable."""
        if self.worker_running or self.connected:
            return
        cfg = self._config()
        a = cfg.avatar
        python, workdir, portrait = Path(a.worker_python), Path(a.worker_dir), cfg.paths.resolve(a.portrait)
        # A face the owner made in the Interviewer tab (avatar/portrait.py); on a rented machine it arrives from the site
        # as the JPEG the site keeps (remote/companion.sh).
        for own in ("custom.png", "custom.jpg"):
            if (portrait.parent / own).exists():
                portrait = portrait.parent / own
                break
        for label, path in (("avatar.worker_python", python), ("avatar.worker_dir", workdir), ("avatar.portrait", portrait)):
            if not path.exists():
                raise FileNotFoundError(f"{label} does not exist: {path}")
        logs = cfg.paths.resolve(cfg.paths.data_dir) / "logs"
        logs.mkdir(parents=True, exist_ok=True)
        self._log_file = open(logs / "avatar_worker.log", "ab")
        env = {**os.environ, "TORCHDYNAMO_DISABLE": "1", "PYTHONUNBUFFERED": "1"}
        # Tied to this process: it ends with the companion however the companion ends, launcher and worker both.
        self._process = tied.spawn(
            [str(python), str(WORKER_SCRIPT), "--image", str(portrait), "--port", str(a.worker_port),
             # Smaller frames for a machine far away, whose slices cross the internet to the page.
             *(["--jpeg-quality", q] if (q := os.environ.get("MS_FACE_JPEG_QUALITY", "")).isdigit() else [])],
            # stdin must not be inherited: under `make dev` it is a pipe another process is reading, and Python on
            # Windows then blocks forever while setting up sys.stdin (0 s CPU, never loads).
            cwd=workdir, env=env, stdin=subprocess.DEVNULL, stdout=self._log_file, stderr=subprocess.STDOUT,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.started_at = time.time()
        self.error = None
        log.info("avatar worker started (pid %s)", self._process.pid)

    def stop_worker(self) -> None:
        """Stops the worker only if this process started it."""
        if self._process is not None:
            # The whole tree: on Windows the venv's python.exe is a launcher and the worker is its child.
            was_running = self._process.poll() is None
            tied.stop(self._process)
            if was_running:
                log.info("avatar worker stopped (pid %s)", self._process.pid)
            self._process = None
        if self._log_file:
            self._log_file.close()
            self._log_file = None
        self.started_at = None

    # ---- connection -----------------------------------------------------------------------------------------------

    def start(self) -> None:
        self._task = asyncio.create_task(self._keep_connected())

    async def close(self) -> None:
        for task in (self._task, self._test_task):
            if task:
                task.cancel()
        if self._ws:
            await self._ws.close()
        self.stop_worker()

    async def _keep_connected(self) -> None:
        while True:
            if self._process is not None and self._process.poll() is not None:
                self.error = f"the avatar worker exited with code {self._process.returncode}; see data/logs/avatar_worker.log"
                log.error(self.error)
                self.stop_worker()
            try:
                url = f"ws://127.0.0.1:{self._config().avatar.worker_port}"
                async with websockets.connect(url, max_size=16 * 1024 * 1024, open_timeout=2) as ws:
                    self._ws = ws
                    self.epoch = 0
                    async for message in ws:
                        self._on_message(message)
            except (OSError, asyncio.TimeoutError, websockets.WebSocketException):
                pass
            finally:
                if self.hello is not None:
                    log.info("avatar worker disconnected")
                self._ws, self.hello = None, None
            await asyncio.sleep(2.0)

    def _on_message(self, message: str | bytes) -> None:
        if isinstance(message, bytes):
            (n,) = struct.unpack_from("<I", message)
            header = json.loads(message[4:4 + n])
            self.slices += 1
            self.last_gen_ms = header.get("gen_ms")
            self._publish(message)
            return
        data = json.loads(message)
        if data.get("type") == "hello":
            self.hello = data
            log.info("avatar worker connected: %sx%s at %s fps", data.get("width"), data.get("height"), data.get("fps"))
            self._publish(json.dumps(data))
            # A new worker connection counts interruptions from 0 again: pages still holding an older count would take
            # every slice for one cut before an interruption and play none of its voice (user, 2026-12-13: the voice
            # was lost in an interview while her face went on moving).
            self.epoch = 0
            self._publish(json.dumps({"type": "flush", "epoch": 0}))
        elif data.get("type") == "stopped":
            self.epoch = data.get("epoch", self.epoch)

    def _publish(self, message: str | bytes) -> None:
        for queue in self._listeners:
            if queue.full():      # a stalled browser must not hold up the others or grow without bound
                queue.get_nowait()
            queue.put_nowait(message)

    def watched(self) -> bool:
        """A page is receiving her face right now (one listener or more)."""
        return bool(self._listeners)

    def subscribe(self) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue(maxsize=8)
        self._listeners.add(queue)
        if self.hello:
            queue.put_nowait(json.dumps(self.hello))
        return queue

    def unsubscribe(self, queue: asyncio.Queue) -> None:
        self._listeners.discard(queue)

    # ---- speech ---------------------------------------------------------------------------------------------------

    async def speak(self, pcm16: bytes, sample_rate: int) -> None:
        """Interviewer speech, PCM16 mono at any rate. Dropped silently when the worker is not connected."""
        ws = self._ws
        if ws is None or self.hello is None:
            return
        if self._resampler is None or self._resampler.src != sample_rate:
            self._resampler = Resampler(sample_rate)
        out = self._resampler.feed(pcm16)
        if out:
            await ws.send(out)

    async def interrupt(self) -> None:
        """Barge-in. Browsers cut the audio at once; the worker drops what it has not rendered."""
        started = time.perf_counter()
        if self._test_task:
            self._test_task.cancel()
        self._resampler = None
        # The count goes up only when the worker hears the stop too: a page ahead of the worker's count would drop the
        # voice of every slice from then on. Without the worker the page still cuts what it is playing.
        reaches = self._ws is not None and self.hello is not None
        if reaches:
            self.epoch += 1
        self._publish(json.dumps({"type": "flush", "epoch": self.epoch}))
        if reaches:
            try:
                await self._ws.send(json.dumps({"type": "stop"}))
            except websockets.WebSocketException:
                pass
        self.last_stop_ms = (time.perf_counter() - started) * 1000.0

    def play_test_clip(self) -> None:
        """Development aid: streams the configured WAV to the interviewer in real time, as the voice model would."""
        cfg = self._config()
        path = cfg.paths.resolve(cfg.avatar.test_clip)
        if not path.exists():
            raise FileNotFoundError(f"avatar.test_clip does not exist: {path}")
        if not self.connected:
            raise RuntimeError("the interviewer is not running")
        if self._test_task:
            self._test_task.cancel()
        self._test_task = asyncio.create_task(self._stream_wav(path))

    def play_pcm(self, pcm16: bytes, rate: int) -> None:
        """Streams ready-made speech to the interviewer in real time (the worker's timeline is real time)."""
        if self._test_task:
            self._test_task.cancel()
        self._test_task = asyncio.create_task(self._stream_pcm(pcm16, rate))

    async def _stream_pcm(self, pcm16: bytes, rate: int) -> None:
        step = rate * 40 // 1000 * 2
        started, sent = time.perf_counter(), 0
        for i in range(0, len(pcm16), step):
            chunk = pcm16[i:i + step]
            await self.speak(chunk, rate)
            sent += len(chunk) // 2
            await asyncio.sleep(max(0.0, started + sent / rate - time.perf_counter()))

    async def _stream_wav(self, path: Path) -> None:
        with wave.open(str(path), "rb") as w:
            if w.getnchannels() != 1 or w.getsampwidth() != 2:
                raise ValueError("the test clip must be 16-bit mono")
            rate, chunk = w.getframerate(), w.getframerate() * 40 // 1000
            started, sent = time.perf_counter(), 0
            while data := w.readframes(chunk):
                await self.speak(data, rate)
                sent += len(data) // 2
                await asyncio.sleep(max(0.0, started + sent / rate - time.perf_counter()))

    def status(self) -> dict[str, Any]:
        return {
            "worker_running": self.worker_running,
            "connected": self.connected,
            "starting_for_s": round(time.time() - self.started_at, 0) if self.started_at and not self.connected else None,
            "hello": self.hello,
            "slices": self.slices,
            "last_gen_ms": self.last_gen_ms,
            "last_stop_ms": self.last_stop_ms,
            "error": self.error,
        }
