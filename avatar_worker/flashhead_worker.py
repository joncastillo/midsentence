"""Neural interviewer: SoulX-FlashHead (Lite) as a local streaming worker.

Runs in the FlashHead environment, not the backend's, with the FlashHead checkout as working directory:

    cd D:\\ai_models\\flashhead\\SoulX-FlashHead
    set TORCHDYNAMO_DISABLE=1        (torch.compile needs triton, which is Linux-only)
    ..\\.venv\\Scripts\\python.exe <repo>\\avatar_worker\\flashhead_worker.py --image <portrait.png>

WebSocket on 127.0.0.1 only. One client at a time.

Client -> worker
    binary   PCM16 mono 16 kHz speech, any chunk size
    text     {"type": "stop"}   barge-in: speech not yet rendered is dropped
             {"type": "ping", "t": <any>}

Worker -> client
    text     {"type": "hello", "fps", "slice_frames", "sample_rate", "width", "height"}
             {"type": "pong", "t": <echo>}
             {"type": "stopped", "dropped_ms", "epoch"}   slices with a lower "epoch" were cut before the interruption
    binary   one message per slice: uint32 LE header length, JSON header, PCM16 audio of the slice, JPEG frames
             header = {"slice", "first_frame", "frames": [jpeg sizes], "audio_bytes", "gen_ms", "speech", "queued_ms", "epoch"}

The model renders fixed slices (24 frames = 0.96 s at 25 fps) and needs the whole slice of audio first, so the worker
owns the timeline: speech is placed on it as it arrives, a slice is rendered as soon as its time has passed, and the
slice's own audio is returned with its frames. The client plays what it receives, so lips and voice cannot drift.
With no speech the slices are rendered from silence, which keeps her blinking and moving while she listens.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import struct
import sys
import time
from collections import deque
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path.cwd()))  # the FlashHead checkout

import cv2  # noqa: E402
import torch  # noqa: E402
import websockets  # noqa: E402
from flash_head.inference import (  # noqa: E402
    get_audio_embedding,
    get_base_data,
    get_infer_params,
    get_pipeline,
    run_pipeline,
)


class Renderer:
    """Wraps the pipeline: one call renders the next slice from the next slice of audio."""

    def __init__(self, ckpt_dir: str, wav2vec_dir: str, image: str, seed: int) -> None:
        self.pipeline = get_pipeline(world_size=1, ckpt_dir=ckpt_dir, wav2vec_dir=wav2vec_dir, model_type="lite")
        get_base_data(self.pipeline, cond_image_path_or_dir=image, base_seed=seed, use_face_crop=False)
        p = get_infer_params()
        self.sample_rate: int = p["sample_rate"]
        self.fps: int = p["tgt_fps"]
        self.width: int = p["width"]
        self.height: int = p["height"]
        self.frame_num: int = p["frame_num"]
        self.motion_frames: int = p["motion_frames_num"]
        self.slice_frames = self.frame_num - self.motion_frames
        self.slice_samples = self.slice_frames * self.sample_rate // self.fps
        cached = p["cached_audio_duration"]
        self._end_idx = cached * self.fps
        self._start_idx = self._end_idx - self.frame_num
        self._history: deque[float] = deque([0.0] * (self.sample_rate * cached), maxlen=self.sample_rate * cached)

    @torch.no_grad()
    def render(self, pcm: np.ndarray, quality: int) -> tuple[list[bytes], float]:
        """pcm: float32 in [-1, 1], exactly slice_samples long. Returns JPEG frames and the render time in ms."""
        started = time.perf_counter()
        self._history.extend(pcm.tolist())
        embedding = get_audio_embedding(self.pipeline, np.array(self._history), self._start_idx, self._end_idx)
        video = run_pipeline(self.pipeline, embedding)[self.motion_frames:]
        frames = video.to(torch.uint8).cpu().numpy()
        jpegs = [
            cv2.imencode(".jpg", cv2.cvtColor(frame, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, quality])[1].tobytes()
            for frame in frames
        ]
        return jpegs, (time.perf_counter() - started) * 1000.0


class Session:
    """One client's timeline. Speech is written at 'now'; anything older than a slice boundary gets rendered."""

    def __init__(self, renderer: Renderer) -> None:
        self.r = renderer
        self.t0 = time.perf_counter()
        self.buffer = np.zeros(0, dtype=np.int16)   # timeline samples not yet rendered
        self.buffer_start = 0                        # timeline position of buffer[0]
        self.write_pos = 0                           # timeline position after the last speech sample
        self.slice_index = 0
        self.speech_until = 0
        self.epoch = 0                               # counts interruptions; a slice cut before one is stale

    def now_samples(self) -> int:
        return int((time.perf_counter() - self.t0) * self.r.sample_rate)

    def add_speech(self, pcm: np.ndarray) -> None:
        # Speech continues from the previous chunk; after a pause it starts at the current time.
        start = max(self.write_pos, self.now_samples(), self.buffer_start)
        self._pad_to(start)
        self.buffer = np.concatenate([self.buffer, pcm])
        self.write_pos = start + len(pcm)
        self.speech_until = self.write_pos

    def _pad_to(self, position: int) -> None:
        missing = position - (self.buffer_start + len(self.buffer))
        if missing > 0:
            self.buffer = np.concatenate([self.buffer, np.zeros(missing, dtype=np.int16)])

    def stop(self) -> float:
        """Barge-in: silence everything not yet rendered."""
        dropped = max(0, self.write_pos - self.buffer_start)
        self.buffer = np.zeros(0, dtype=np.int16)
        self.write_pos = self.buffer_start
        self.speech_until = self.buffer_start
        self.epoch += 1
        return dropped * 1000.0 / self.r.sample_rate

    def due(self) -> bool:
        return self.now_samples() >= self.buffer_start + self.r.slice_samples

    def seconds_until_due(self) -> float:
        return max(0.0, (self.buffer_start + self.r.slice_samples - self.now_samples()) / self.r.sample_rate)

    def take_slice(self) -> tuple[np.ndarray, bool, float]:
        n = self.r.slice_samples
        self._pad_to(self.buffer_start + n)
        pcm, self.buffer = self.buffer[:n], self.buffer[n:]
        speech = self.speech_until > self.buffer_start
        self.buffer_start += n
        queued_ms = max(0, self.write_pos - self.buffer_start) * 1000.0 / self.r.sample_rate
        return pcm, speech, queued_ms


async def serve_client(ws, renderer: Renderer, quality: int, lock: asyncio.Lock) -> None:
    if lock.locked():
        await ws.close(code=1013, reason="busy: one client at a time")
        return
    async with lock:
        session = Session(renderer)
        await ws.send(json.dumps({
            "type": "hello", "fps": renderer.fps, "slice_frames": renderer.slice_frames,
            "sample_rate": renderer.sample_rate, "width": renderer.width, "height": renderer.height,
        }))

        async def receive() -> None:
            async for message in ws:
                if isinstance(message, bytes):
                    session.add_speech(np.frombuffer(message, dtype=np.int16))
                    continue
                data = json.loads(message)
                if data.get("type") == "stop":
                    await ws.send(json.dumps({"type": "stopped", "dropped_ms": round(session.stop(), 1),
                                              "epoch": session.epoch}))
                elif data.get("type") == "ping":
                    await ws.send(json.dumps({"type": "pong", "t": data.get("t")}))

        async def render_loop() -> None:
            loop = asyncio.get_running_loop()
            while True:
                if not session.due():
                    await asyncio.sleep(min(0.01, session.seconds_until_due()) or 0.001)
                    continue
                pcm, speech, queued_ms = session.take_slice()
                epoch = session.epoch
                floats = pcm.astype(np.float32) / 32768.0
                jpegs, gen_ms = await loop.run_in_executor(None, renderer.render, floats, quality)
                header = json.dumps({
                    "slice": session.slice_index, "first_frame": session.slice_index * renderer.slice_frames,
                    "frames": [len(j) for j in jpegs], "audio_bytes": pcm.nbytes, "gen_ms": round(gen_ms, 1),
                    "speech": speech, "queued_ms": round(queued_ms, 1), "epoch": epoch,
                }).encode()
                session.slice_index += 1
                await ws.send(struct.pack("<I", len(header)) + header + pcm.tobytes() + b"".join(jpegs))

        tasks = [asyncio.create_task(receive()), asyncio.create_task(render_loop())]
        done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in pending:
            task.cancel()
        for task in done:
            if task.exception() and not isinstance(task.exception(), websockets.ConnectionClosed):
                raise task.exception()


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True)
    parser.add_argument("--ckpt-dir", default="models/SoulX-FlashHead-1_3B")
    parser.add_argument("--wav2vec-dir", default="models/wav2vec2-base-960h")
    parser.add_argument("--port", type=int, default=18791)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--jpeg-quality", type=int, default=88)
    args = parser.parse_args()

    renderer = Renderer(args.ckpt_dir, args.wav2vec_dir, args.image, args.seed)
    for _ in range(2):  # warm-up so the first real slice is not the slow one
        renderer.render(np.zeros(renderer.slice_samples, dtype=np.float32), args.jpeg_quality)
    lock = asyncio.Lock()
    async with websockets.serve(lambda ws: serve_client(ws, renderer, args.jpeg_quality, lock),
                                "127.0.0.1", args.port, max_size=8 * 1024 * 1024):
        print(f"flashhead worker ready: ws://127.0.0.1:{args.port}", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
