"""Voices from Fish Audio's public library, for the interviewer: find one by name, hear its sample, speak with it.

Only the free model is ever asked (`s3-pro-free`: without that header Fish bills the paid one). The key stays in this
computer's environment (APIKEY_FISH_AUDIO); nothing here logs it or the text spoken.
"""
from __future__ import annotations

import io
import json
import os
import urllib.error
import urllib.parse
import urllib.request
import wave
from pathlib import Path

API = os.environ.get("FISH_API", "https://api.fish.audio")
FREE_MODEL = "s3-pro-free"
PAGE = 20


class VoiceError(RuntimeError):
    pass


def key() -> str:
    return os.environ.get("APIKEY_FISH_AUDIO", "") or os.environ.get("FISH_API_KEY", "")


def _ask(path: str, body: dict | None = None, headers: dict | None = None, timeout: float = 30) -> bytes:
    if not key():
        raise VoiceError("No Fish Audio key on this computer (APIKEY_FISH_AUDIO).")
    req = urllib.request.Request(API + path, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {key()}", "Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        raise VoiceError(f"Fish Audio refused that ({e.code}).") from e
    except OSError as e:
        raise VoiceError("Fish Audio could not be reached.") from e


def search(name: str = "", page: int = 1, language: str = "en", tags: list[str] | None = None) -> dict:
    """Public voices whose name matches and which carry every tag given (Fish's own labels: female, british, calm...),
    most used first. Each: id, title, description, tags, sample (an MP3 address)."""
    query: dict = {"page_size": PAGE, "page_number": max(1, page), "sort_by": "task_count", "language": language}
    if name.strip():
        query["title"] = name.strip()[:60]
    if tags:
        query["tag"] = tags
    data = json.loads(_ask("/model?" + urllib.parse.urlencode(query, doseq=True)))
    voices = []
    for m in data.get("items", []):
        if m.get("type") != "tts" or m.get("state") != "trained" or m.get("dmca_taken_down"):
            continue
        sample = next((s.get("audio") for s in m.get("samples") or [] if str(s.get("audio", "")).startswith("https://")), None)
        voices.append({"id": m["_id"], "title": str(m.get("title", "")).strip()[:80], "description": str(m.get("description", ""))[:240],
                       "tags": [str(t) for t in (m.get("tags") or [])][:8], "sample": sample, "uses": int(m.get("task_count") or 0)})
    return {"voices": voices, "more": bool(data.get("has_more")), "page": max(1, page)}


def speak(text: str, voice_id: str) -> tuple[bytes, int]:
    """One sentence in that voice, on the free model: (16-bit mono PCM, sample rate)."""
    audio = _ask("/v1/tts", {"text": text, "reference_id": voice_id, "format": "wav"}, {"model": FREE_MODEL}, timeout=40)
    try:
        with wave.open(io.BytesIO(audio)) as w:
            if w.getsampwidth() != 2:
                raise VoiceError("Fish Audio sent sound in a form this cannot play.")
            pcm, rate, channels = w.readframes(w.getnframes()), w.getframerate(), w.getnchannels()
    except (wave.Error, EOFError) as e:
        raise VoiceError("Fish Audio sent something that is not sound.") from e
    if channels == 2:   # keep the left channel
        pcm = b"".join(pcm[i:i + 2] for i in range(0, len(pcm), 4))
    return pcm, rate


def chosen(file: Path) -> dict | None:
    """The voice picked for her, or None for the built-in one."""
    try:
        v = json.loads(file.read_text(encoding="utf-8"))
        return v if isinstance(v, dict) and v.get("id") else None
    except (OSError, ValueError):
        return None


def choose(file: Path, voice_id: str, title: str) -> None:
    if not voice_id:
        file.unlink(missing_ok=True)
        return
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps({"id": voice_id, "title": title[:80]}), encoding="utf-8")
