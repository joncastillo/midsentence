"""Local transcription of the candidate's answer with word timings (faster-whisper).

Whisper tends to tidy speech and drop "um" and "uh". The initial prompt below is written in a disfluent style, which
makes it keep them; they are what the delivery feedback counts. Audio never leaves this machine.
"""

from __future__ import annotations

import io
import logging
import os
import re
import sys
import threading
from pathlib import Path
from typing import TYPE_CHECKING

from .delivery import Word

if TYPE_CHECKING:
    import numpy as np

log = logging.getLogger("midsentence.practice")
KEEP_FILLERS = "Umm, so, uh, let me think. Like, hmm, I was, you know, er, working on it. Ah, okay."
_lock = threading.Lock()
_model = None
_loaded: tuple[str, str] | None = None


def _add_cuda_dlls() -> None:
    """On Windows the CUDA libraries come from pip packages (nvidia-cublas-cu12, nvidia-cudnn-cu12): put them on the DLL path."""
    if sys.platform != "win32":
        return
    for base in sys.path:
        for sub in ("nvidia/cublas/bin", "nvidia/cudnn/bin"):
            folder = Path(base) / sub
            if folder.is_dir():
                os.add_dll_directory(str(folder))
                os.environ["PATH"] = f"{folder}{os.pathsep}{os.environ.get('PATH', '')}"


def _get_model(name: str, device: str):
    global _model, _loaded
    with _lock:
        if _model is not None and _loaded == (name, device):
            return _model
        from faster_whisper import WhisperModel

        if device != "cpu":
            try:
                _add_cuda_dlls()
                _model = WhisperModel(name, device="cuda", compute_type="int8_float16")
                _loaded = (name, device)
                return _model
            except Exception as e:  # any CUDA load problem falls back to the CPU
                if device == "cuda":
                    raise
                log.warning("transcription on the GPU is not available (%s); using the CPU", e)
        _model = WhisperModel(name, device="cpu", compute_type="int8")
        _loaded = (name, device)
        return _model


def release() -> bool:
    """Lets go of the loaded model (splat training asked for the card). True if one was loaded."""
    global _model, _loaded
    with _lock:
        had = _model is not None
        _model, _loaded = None, None
    if had:
        import gc
        gc.collect()
    return had


def decode(audio: bytes) -> np.ndarray:
    """Any container PyAV reads (webm/opus from the browser, wav, mp4) -> float32 mono at 16 kHz.

    Done here, not by faster-whisper: its own decoder passes an option that current PyAV no longer accepts.
    """
    import av
    import numpy as np

    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    chunks = []
    with av.open(io.BytesIO(audio), mode="r") as container:
        for frame in container.decode(audio=0):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32) / 32768.0


def transcribe(audio: bytes, *, model: str, device: str = "auto", language: str = "en") -> tuple[str, list[Word]]:
    """`audio` is any container PyAV reads (webm/opus from the browser, wav). Returns the text and timed words."""
    whisper = _get_model(model, device)
    segments, _info = whisper.transcribe(
        decode(audio), language=language, word_timestamps=True, initial_prompt=KEEP_FILLERS,
        condition_on_previous_text=False, vad_filter=True, vad_parameters={"min_silence_duration_ms": 700},
        beam_size=5, temperature=0.0)
    words: list[Word] = []
    parts: list[str] = []
    for segment in segments:
        parts.append(segment.text.strip())
        for w in segment.words or []:
            words.append(Word(w.word, float(w.start), float(w.end)))
    kept = drop_loops(words)
    if len(kept) != len(words):
        return "".join(w.text for w in kept).strip(), kept
    return " ".join(p for p in parts if p), words


def drop_loops(words: list[Word]) -> list[Word]:
    """Speech recognition sometimes gets stuck repeating a phrase. A phrase of three or more words said three or more
    times in a row is kept once; ordinary repeats ("I, I think") are left alone because they are part of how it was said."""
    key = [re.sub(r"[^\w']", "", w.text.lower()) for w in words]
    out: list[Word] = []
    i = 0
    while i < len(words):
        jump = 0
        for size in range(3, 13):
            phrase = key[i:i + size]
            if len(phrase) < size:
                break
            times = 1
            while key[i + times * size:i + (times + 1) * size] == phrase:
                times += 1
            if times >= 3:
                out.extend(words[i:i + size])
                jump = times * size
                break
        if not jump:
            out.append(words[i])
            jump = 1
        i += jump
    return out
