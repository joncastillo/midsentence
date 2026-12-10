"""Low-delay neural interviewer: MuseTalk 1.5 redraws the mouth, frame by frame, on a listening loop of the interviewer.

Runs in the MuseTalk environment with the MuseTalk checkout as working directory (it loads ./models/...):

    cd D:\\ai_models\\musetalk\\MuseTalk
    ..\\.venv\\Scripts\\python.exe <repo>\\avatar_worker\\musetalk_worker.py --video <idle loop.mp4> --cache <dir>

Same wire protocol as flashhead_worker.py (speech in as PCM16 16 kHz; per slice: JSON header, the slice's audio, JPEG
frames), so the same client and test tool work with both. Differences that matter:

* A slice is --hop-frames frames (default 2 = 80 ms), not 0.96 s.
* A frame needs 80 ms of audio beyond its own 40 ms (MuseTalk's window is 2 frames either side at 50 Hz features), so a
  slice is rendered once that much of the timeline has passed.
* MuseTalk's own script runs Whisper over a whole file. Here Whisper runs on a rolling window that ends at the newest
  audio, so features near the end see no future. That is the streaming compromise; judge it by eye.
* No mmpose: the mouth box comes from MediaPipe face landmarks, following MuseTalk 1.5's rule (box symmetric about the
  nose bridge down to the chin, plus a margin).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import pickle
import struct
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path.cwd()))  # the MuseTalk checkout

import cv2  # noqa: E402
import torch  # noqa: E402
import websockets  # noqa: E402
from transformers import AutoFeatureExtractor, WhisperModel  # noqa: E402

# MuseTalk's weight files predate PyTorch 2.6, whose torch.load refuses them by default. They are the model's own
# published weights, loaded from the local models folder.
_torch_load = torch.load
torch.load = lambda *a, **k: _torch_load(*a, **{"weights_only": False, **k})

from musetalk.utils.blending import get_image_blending, get_image_prepare_material  # noqa: E402
from musetalk.utils.face_parsing import FaceParsing  # noqa: E402
from musetalk.utils.utils import load_all_model  # noqa: E402

SAMPLE_RATE = 16000
FPS = 25
SAMPLES_PER_FRAME = SAMPLE_RATE // FPS          # 640
STEP = SAMPLE_RATE // 50                        # one Whisper feature step = 20 ms
LEFT_STEPS, WINDOW_STEPS = 4, 10                # per frame: 4 steps before its start, 10 in total
LOOKAHEAD = (WINDOW_STEPS - LEFT_STEPS) * STEP - SAMPLES_PER_FRAME   # 80 ms beyond the frame itself
CONTEXT_SECONDS = 4.0


def mouth_boxes(frames: list[np.ndarray], margin: int, landmarker_path: str) -> list[tuple[int, int, int, int]]:
    import mediapipe as mp
    from mediapipe.tasks import python as mp_tasks
    from mediapipe.tasks.python import vision

    options = vision.FaceLandmarkerOptions(base_options=mp_tasks.BaseOptions(model_asset_path=landmarker_path), num_faces=1)
    boxes: list[tuple[int, int, int, int]] = []
    with vision.FaceLandmarker.create_from_options(options) as mesh:
        for frame in frames:
            h, w = frame.shape[:2]
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)))
            found = mesh.detect(image)
            if not found.face_landmarks:
                if not boxes:
                    raise RuntimeError("no face found in the first frame of the idle video")
                boxes.append(boxes[-1])
                continue
            lm = found.face_landmarks[0]
            xs = [p.x * w for p in lm]
            bridge_y = lm[195].y * h                      # lower nose bridge, MuseTalk's "half face" point
            chin_y = max(p.y for p in lm) * h
            half = chin_y - bridge_y
            x1, x2 = int(max(0, min(xs))), int(min(w, max(xs)))
            y1, y2 = int(max(0, bridge_y - half)), int(min(h, chin_y + margin))
            boxes.append((x1, y1, x2, y2))
    return boxes


class Renderer:
    def __init__(self, video: str, cache: Path, margin: int, quality: int, landmarker: str) -> None:
        self.quality = quality
        self.landmarker = landmarker
        self.device = torch.device("cuda")
        self.vae, self.unet, self.pe = load_all_model(
            unet_model_path="models/musetalkV15/unet.pth", vae_type="sd-vae",
            unet_config="models/musetalkV15/musetalk.json", device=self.device)
        self.pe = self.pe.half().to(self.device)
        self.vae.vae = self.vae.vae.half().to(self.device)
        self.unet.model = self.unet.model.half().to(self.device)
        self.timesteps = torch.tensor([0], device=self.device)
        self.features = AutoFeatureExtractor.from_pretrained("models/whisper")
        self.whisper = WhisperModel.from_pretrained("models/whisper").to(self.device, dtype=torch.float16).eval()
        self._prepare(video, cache, margin)
        self.width, self.height = self.frames[0].shape[1], self.frames[0].shape[0]

    def _prepare(self, video: str, cache: Path, margin: int) -> None:
        cache.mkdir(parents=True, exist_ok=True)
        stamp = f"{Path(video).stat().st_mtime_ns}-{Path(video).stat().st_size}-{margin}"
        cache_file = cache / "prepared.pkl"
        if cache_file.exists():
            saved = pickle.loads(cache_file.read_bytes())
            if saved["stamp"] == stamp:
                self.frames, self.boxes, self.masks, self.mask_boxes = (saved[k] for k in ("frames", "boxes", "masks", "mask_boxes"))
                self.latents = [t.to(self.device) for t in saved["latents"]]
                return
        capture = cv2.VideoCapture(video)
        frames = []
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            frames.append(frame)
        capture.release()
        boxes = mouth_boxes(frames, margin, self.landmarker)
        parser = FaceParsing(left_cheek_width=90, right_cheek_width=90)
        latents, masks, mask_boxes = [], [], []
        with torch.no_grad():
            for frame, (x1, y1, x2, y2) in zip(frames, boxes):
                crop = cv2.resize(frame[y1:y2, x1:x2], (256, 256), interpolation=cv2.INTER_LANCZOS4)
                latents.append(self.vae.get_latents_for_unet(crop))
                mask, mask_box = get_image_prepare_material(frame, [x1, y1, x2, y2], fp=parser, mode="jaw")
                masks.append(mask)
                mask_boxes.append(mask_box)
        # ping-pong so the loop has no jump
        self.frames, self.boxes = frames + frames[::-1], boxes + boxes[::-1]
        self.masks, self.mask_boxes = masks + masks[::-1], mask_boxes + mask_boxes[::-1]
        self.latents = latents + latents[::-1]
        cache_file.write_bytes(pickle.dumps({
            "stamp": stamp, "frames": self.frames, "boxes": self.boxes, "masks": self.masks,
            "mask_boxes": self.mask_boxes, "latents": [t.cpu() for t in self.latents]}))

    @torch.no_grad()
    def render(self, context: np.ndarray, context_start: int, first_frame: int, frame_starts: list[int]) -> tuple[list[bytes], float]:
        """context: float32 audio whose first sample sits at timeline position context_start."""
        started = time.perf_counter()
        inputs = self.features(context, return_tensors="pt", sampling_rate=SAMPLE_RATE).input_features
        hidden = self.whisper.encoder(inputs.to(self.device, dtype=torch.float16), output_hidden_states=True).hidden_states
        feats = torch.stack(hidden, dim=2)[0]                       # [1500, 5, 384]
        valid = len(context) // STEP
        prompts = []
        for start in frame_starts:
            step = (start - context_start) // STEP - LEFT_STEPS
            lo, hi = max(step, 0), min(step + WINDOW_STEPS, valid)
            clip = feats[lo:hi]
            if lo > step:                                           # before the start of the context
                clip = torch.cat([torch.zeros_like(feats[: lo - step]), clip])
            if clip.shape[0] < WINDOW_STEPS:
                clip = torch.cat([clip, torch.zeros_like(feats[: WINDOW_STEPS - clip.shape[0]])])
            prompts.append(clip.reshape(WINDOW_STEPS * clip.shape[1], clip.shape[2]))
        audio = self.pe(torch.stack(prompts))
        n = len(self.frames)
        indices = [(first_frame + i) % n for i in range(len(frame_starts))]
        latents = torch.cat([self.latents[i] for i in indices]).to(dtype=self.unet.model.dtype)
        predicted = self.unet.model(latents, self.timesteps, encoder_hidden_states=audio).sample
        mouths = self.vae.decode_latents(predicted.to(dtype=self.vae.vae.dtype))
        jpegs = []
        for index, mouth in zip(indices, mouths):
            x1, y1, x2, y2 = self.boxes[index]
            mouth = cv2.resize(mouth.astype(np.uint8), (x2 - x1, y2 - y1))
            frame = get_image_blending(self.frames[index].copy(), mouth, (x1, y1, x2, y2), self.masks[index], self.mask_boxes[index])
            jpegs.append(cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, self.quality])[1].tobytes())
        return jpegs, (time.perf_counter() - started) * 1000.0


class Session:
    """One client's timeline; see flashhead_worker.Session. Adds the look-ahead and a rolling audio context."""

    def __init__(self, hop_frames: int) -> None:
        self.hop = hop_frames * SAMPLES_PER_FRAME
        self.hop_frames = hop_frames
        self.t0 = time.perf_counter()
        self.buffer = np.zeros(0, dtype=np.int16)
        self.buffer_start = 0
        self.write_pos = 0
        self.speech_until = 0
        self.slice_index = 0
        self.history = np.zeros(0, dtype=np.int16)   # audio already rendered, newest last

    def now_samples(self) -> int:
        return int((time.perf_counter() - self.t0) * SAMPLE_RATE)

    def add_speech(self, pcm: np.ndarray) -> None:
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
        dropped = max(0, self.write_pos - self.buffer_start)
        self.buffer = np.zeros(0, dtype=np.int16)
        self.write_pos = self.buffer_start
        self.speech_until = self.buffer_start
        return dropped * 1000.0 / SAMPLE_RATE

    def seconds_until_due(self) -> float:
        return (self.buffer_start + self.hop + LOOKAHEAD - self.now_samples()) / SAMPLE_RATE

    def take_slice(self) -> tuple[np.ndarray, np.ndarray, int, list[int], bool]:
        self._pad_to(self.buffer_start + self.hop + LOOKAHEAD)
        pcm = self.buffer[: self.hop]
        ahead = self.buffer[: self.hop + LOOKAHEAD]
        keep = int(CONTEXT_SECONDS * SAMPLE_RATE)
        context = np.concatenate([self.history[-keep:], ahead])
        context_start = self.buffer_start - min(len(self.history), keep)
        frame_starts = [self.buffer_start + i * SAMPLES_PER_FRAME for i in range(self.hop_frames)]
        speech = self.speech_until > self.buffer_start
        self.history = np.concatenate([self.history, pcm])[-keep:]
        self.buffer = self.buffer[self.hop:]
        self.buffer_start += self.hop
        return pcm, context, context_start, frame_starts, speech


async def serve_client(ws, renderer: Renderer, hop_frames: int, lock: asyncio.Lock) -> None:
    if lock.locked():
        await ws.close(code=1013, reason="busy: one client at a time")
        return
    async with lock:
        session = Session(hop_frames)
        await ws.send(json.dumps({"type": "hello", "fps": FPS, "slice_frames": hop_frames, "sample_rate": SAMPLE_RATE,
                                  "width": renderer.width, "height": renderer.height}))

        async def receive() -> None:
            async for message in ws:
                if isinstance(message, bytes):
                    session.add_speech(np.frombuffer(message, dtype=np.int16))
                    continue
                data = json.loads(message)
                if data.get("type") == "stop":
                    await ws.send(json.dumps({"type": "stopped", "dropped_ms": round(session.stop(), 1)}))
                elif data.get("type") == "ping":
                    await ws.send(json.dumps({"type": "pong", "t": data.get("t")}))

        async def render_loop() -> None:
            loop = asyncio.get_running_loop()
            while True:
                wait = session.seconds_until_due()
                if wait > 0:
                    await asyncio.sleep(min(wait, 0.005))
                    continue
                pcm, context, context_start, frame_starts, speech = session.take_slice()
                first_frame = session.slice_index * hop_frames
                jpegs, gen_ms = await loop.run_in_executor(
                    None, renderer.render, context.astype(np.float32) / 32768.0, context_start, first_frame, frame_starts)
                header = json.dumps({"slice": session.slice_index, "first_frame": first_frame,
                                     "frames": [len(j) for j in jpegs], "audio_bytes": pcm.nbytes,
                                     "gen_ms": round(gen_ms, 1), "speech": speech, "queued_ms": 0}).encode()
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
    parser.add_argument("--video", required=True, help="idle loop of the interviewer, 25 fps")
    parser.add_argument("--cache", required=True, help="folder for the prepared avatar")
    parser.add_argument("--port", type=int, default=18792)
    parser.add_argument("--hop-frames", type=int, default=2)
    parser.add_argument("--margin", type=int, default=10)
    parser.add_argument("--jpeg-quality", type=int, default=88)
    parser.add_argument("--landmarker", default="../face_landmarker.task", help="MediaPipe face_landmarker.task file")
    args = parser.parse_args()

    renderer = Renderer(args.video, Path(args.cache), args.margin, args.jpeg_quality, args.landmarker)
    silence = np.zeros(SAMPLE_RATE, dtype=np.float32)
    for _ in range(3):  # warm-up
        renderer.render(silence, 0, 0, [i * SAMPLES_PER_FRAME for i in range(args.hop_frames)])
    lock = asyncio.Lock()
    async with websockets.serve(lambda ws: serve_client(ws, renderer, args.hop_frames, lock),
                                "127.0.0.1", args.port, max_size=8 * 1024 * 1024):
        print(f"musetalk worker ready: ws://127.0.0.1:{args.port}", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
