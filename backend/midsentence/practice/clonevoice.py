"""A Kokoro voice made from the chosen Fish Audio voice's sample (user, 2026-12-12; the user has permission to clone it).

inno-kokoro (Apache-2.0; its speaker encoder CC BY-SA 3.0) turns 3 to 30 s of a voice into a stock Kokoro voice pack
[510, 1, 256] on the processor in about a second; Kokoro (tts.py) then speaks with it. A shallow clone by its own
account: about a third of the identity, English only, pitch and pace blended from Kokoro's own voices.

Packs are kept in data/avatar/voices/<fish voice id>.npy, made once. Nothing is sent anywhere but the sample's download
from Fish Audio and, once, the tuner's weights from Hugging Face.
"""

from __future__ import annotations

import io
import json
import logging
import threading
import urllib.request
from pathlib import Path

import numpy as np

from . import fishvoice

log = logging.getLogger("midsentence.practice")
RATE = 24000
_lock = threading.Lock()
_tuner = None


def pack_path(folder: Path, voice_id: str) -> Path:
    return folder / f"{''.join(c for c in voice_id if c.isalnum())[:64]}.npy"


def load(folder: Path, voice_id: str) -> np.ndarray | None:
    try:
        return np.load(pack_path(folder, voice_id))
    except (OSError, ValueError):
        return None


def sample_url(voice_id: str) -> str:
    """The first sample Fish keeps for that voice (an MP3 address on Fish's own servers)."""
    model = json.loads(fishvoice._ask(f"/model/{voice_id}"))
    for s in model.get("samples") or []:
        url = str(s.get("audio") or "")
        if url.startswith("https://"):
            return url
    raise fishvoice.VoiceError("Fish Audio keeps no sample for that voice.")


def decode(audio: bytes, rate: int = RATE) -> np.ndarray:
    """Any container PyAV reads -> float32 mono at `rate`."""
    import av

    resampler = av.AudioResampler(format="flt", layout="mono", rate=rate)
    chunks = []
    with av.open(io.BytesIO(audio), mode="r") as container:
        for frame in container.decode(audio=0):
            chunks += [f.to_ndarray().reshape(-1) for f in resampler.resample(frame)]
        chunks += [f.to_ndarray().reshape(-1) for f in resampler.resample(None)]
    if not chunks:
        raise ValueError("no sound in the sample")
    return np.concatenate(chunks).astype(np.float32)


def make(folder: Path, voice_id: str, audio: bytes | None = None) -> Path:
    """Makes (or remakes) the pack for that voice from `audio`, or from its Fish sample when none is given."""
    global _tuner
    if audio is None:
        with urllib.request.urlopen(sample_url(voice_id), timeout=60) as r:
            audio = r.read()
    wav = decode(audio)
    with _lock:
        from inno_kokoro.enroll import Tuner, enroll

        if _tuner is None:
            _tuner = Tuner(backend="onnx", check_update=False)
        pack, _weights = enroll(wav, RATE, _tuner)
    target = pack_path(folder, voice_id)
    target.parent.mkdir(parents=True, exist_ok=True)
    np.save(target, pack)
    log.info("cloned voice pack made (%.1f s of sample)", len(wav) / RATE)
    return target
