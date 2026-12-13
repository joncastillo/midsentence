"""The interviewer's Kokoro voice: local text-to-speech (Kokoro 82M through onnxruntime, Apache-2.0).

The PC app's practice drill speaks its questions and feedback with it; the companion speaks her lines with it (the face,
/speak, the live voice's set lines), with a cloned voice pack when one is chosen (clonevoice.py). Nothing leaves this
machine. The model files (about 350 MB) are fetched once.
"""

from __future__ import annotations

import logging
import os
import threading
from collections import OrderedDict
from pathlib import Path

import httpx
import numpy as np

log = logging.getLogger("midsentence.practice")
RELEASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
FILES = ("kokoro-v1.0.onnx", "voices-v1.0.bin")
_lock = threading.Lock()
_kokoro = None
# onnxruntime takes every core by default. On a busy many-core machine that made her about 5 times slower (user, 2026-12-12,
# rented RTX 5090 box, 64 cores at load 20: 4.0 s for 3.7 s of speech with all cores, 0.83 s with 8, 0.72 s with 16).
THREADS = int(os.environ.get("MS_TTS_THREADS", "0")) or min(8, os.cpu_count() or 8)
_made: OrderedDict[tuple[str, str, float], tuple[bytes, int]] = OrderedDict()   # lines said again come at once
MADE_KEPT = 64


def _ensure_files(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        target = folder / name
        if target.exists():
            continue
        log.info("downloading %s (once)", name)
        partial = target.with_suffix(target.suffix + ".part")
        with httpx.stream("GET", f"{RELEASE}/{name}", follow_redirects=True, timeout=60) as r:
            r.raise_for_status()
            with open(partial, "wb") as f:
                for chunk in r.iter_bytes(1 << 20):
                    f.write(chunk)
        partial.replace(target)


def synthesise(text: str, folder: Path, voice: str, speed: float = 1.0) -> tuple[bytes, int]:
    """Returns PCM16 mono and its sample rate."""
    global _kokoro
    with _lock:
        if _kokoro is None:
            _ensure_files(folder)
            from kokoro_onnx import Kokoro

            try:
                import onnxruntime as ort

                options = ort.SessionOptions()
                options.intra_op_num_threads = THREADS
                options.inter_op_num_threads = 1
                session = ort.InferenceSession(str(folder / FILES[0]), options, providers=["CPUExecutionProvider"])
                _kokoro = Kokoro.from_session(session, str(folder / FILES[1]))
            except (ImportError, AttributeError):   # an older kokoro_onnx without from_session
                _kokoro = Kokoro(str(folder / FILES[0]), str(folder / FILES[1]))
        key = (text, str(voice), speed)
        if key in _made and isinstance(voice, str):
            _made.move_to_end(key)
            return _made[key]
        samples, rate = _kokoro.create(text, voice=voice, speed=speed, lang="en-us")
    pcm = np.clip(np.asarray(samples, dtype=np.float32) * 32767.0, -32768, 32767).astype("<i2")
    made = (pcm.tobytes(), int(rate))
    if isinstance(voice, str):   # a cloned voice pack (an array) is not kept: it may change
        with _lock:
            _made[key] = made
            while len(_made) > MADE_KEPT:
                _made.popitem(last=False)
    return made
