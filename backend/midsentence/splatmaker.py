"""Splat training through the companion (user, 2026-12-13: "we should be able to borrow a companion and assign it to splat
training"; the maker lives in the Interviewer tab).

The work itself is Splat Studio (`avatar.splat_studio`, a separate program on this computer: clips in ComfyUI, the
cut-out by likeness-capture and the training by likeness-splat, both in WSL). The companion starts it when it is asked
for and not running (and stops only the one it started), relays the page's requests to it (127.0.0.1:8791), and frees
the graphics card for a step that waits for room when the person asked for that.

`say` gives the talking demo its lines: Kokoro speaks, and wav2arkit (Apache-2.0, ONNX on the processor) turns the same
audio into the 52 ARKit mouth and face weights the splat is driven by, 30 a second.
"""
from __future__ import annotations

import io
import logging
import os
import threading
import time
import wave
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
import numpy as np

from . import tied
from .config import REPO_ROOT

log = logging.getLogger("midsentence.splat")
STUDIO = "http://127.0.0.1:8791"
WAV2ARKIT_URL = "https://huggingface.co/myned-ai/wav2arkit_cpu/resolve/main/"
WAV2ARKIT_FILES = ("wav2arkit_cpu.onnx", "wav2arkit_cpu.onnx.data")
FPS = 30
ARKIT = ["browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight", "cheekPuff", "cheekSquintLeft",
         "cheekSquintRight", "eyeBlinkLeft", "eyeBlinkRight", "eyeLookDownLeft", "eyeLookDownRight", "eyeLookInLeft", "eyeLookInRight",
         "eyeLookOutLeft", "eyeLookOutRight", "eyeLookUpLeft", "eyeLookUpRight", "eyeSquintLeft", "eyeSquintRight", "eyeWideLeft",
         "eyeWideRight", "jawForward", "jawLeft", "jawOpen", "jawRight", "mouthClose", "mouthDimpleLeft", "mouthDimpleRight",
         "mouthFrownLeft", "mouthFrownRight", "mouthFunnel", "mouthLeft", "mouthLowerDownLeft", "mouthLowerDownRight", "mouthPressLeft",
         "mouthPressRight", "mouthPucker", "mouthRight", "mouthRollLower", "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper",
         "mouthSmileLeft", "mouthSmileRight", "mouthStretchLeft", "mouthStretchRight", "mouthUpperUpLeft", "mouthUpperUpRight",
         "noseSneerLeft", "noseSneerRight", "tongueOut"]
# What the page may ask Splat Studio for: its own API and the files it serves (clips, cut-out sheets, splats).
RELAYED = ("api/", "files/")
MAX_BODY = 20_000


class Studio:
    def __init__(self, script: Callable[[], str], python: Callable[[], str], env: dict[str, str] | None = None,
                 allowed: Callable[[], str | None] | None = None):
        """`env`: added to the studio's environment (on a rented machine: where Splat Studio lives, and that it makes no
        clips there). `allowed`: None when the studio may run now, else why not (a rented machine used for interviews,
        or still unpacking splat training)."""
        self._script, self._python = script, python
        self.env, self.allowed = env, allowed
        self.proc = None
        self.lock = threading.Lock()
        self.state: dict[str, Any] = {"running": False}   # refreshed by the watcher, read by /health
        self.freed: list[str] = []   # what the companion let go of for a waiting step, for the page

    @property
    def script(self) -> Path | None:
        s = self._script()
        return Path(s) if s and Path(s).exists() else None

    def up(self, timeout: float = 2) -> bool:
        try:
            return httpx.get(f"{STUDIO}/api/settings", timeout=timeout).status_code == 200
        except httpx.HTTPError:
            return False

    def ensure(self) -> None:
        """Starts Splat Studio when it is not answering. Raises with a reason the page can show."""
        if self.up():
            return
        why = self.allowed() if self.allowed else None
        if why:
            raise RuntimeError(why)
        with self.lock:
            if self.up():
                return
            script = self.script
            if script is None:
                raise RuntimeError("Splat training is not set up on this computer (avatar.splat_studio in config/local.yaml).")
            if self.proc is None or self.proc.poll() is not None:
                logs = REPO_ROOT / "data" / "logs"
                logs.mkdir(parents=True, exist_ok=True)
                out = open(logs / "splat_studio.log", "ab")
                self.proc = tied.spawn([self._python() or "python", "-u", str(script)], cwd=str(script.parent), stdout=out,
                                       stderr=out, stdin=None, **({"env": {**os.environ, **self.env}} if self.env else {}))
                log.info("splat: started Splat Studio (pid %s)", self.proc.pid)
            for _ in range(40):
                if self.up(1):
                    return
                time.sleep(0.5)
            raise RuntimeError("Splat Studio did not start; see data/logs/splat_studio.log.")

    def close(self) -> None:
        """Stops Splat Studio only if this companion started it (its step stops with it and resumes next time)."""
        if self.proc is not None and self.proc.poll() is None:
            tied.stop(self.proc)
        self.proc = None

    def relay(self, method: str, path: str, query: str, body: bytes | None) -> tuple[int, str, bytes]:
        if not path.startswith(RELAYED) or ".." in path:
            return 404, "application/json", b'{"error": "not found"}'
        if body is not None and len(body) > MAX_BODY:
            return 413, "application/json", b'{"error": "too large"}'
        self.ensure()
        url = f"{STUDIO}/{path}" + (f"?{query}" if query else "")
        r = httpx.request(method, url, content=body, headers={"Content-Type": "application/json"} if body else None,
                          timeout=120 if path.startswith("files/") else 60)
        return r.status_code, r.headers.get("content-type", "application/octet-stream"), r.content

    def pause_all(self) -> list[str]:
        """Pauses whatever project is being worked on (its step stops and resumes from where it was when Run is pressed
        again) and stops the studio this companion started. Returns what was paused."""
        paused: list[str] = []
        if self.up(1):
            try:
                busy = httpx.get(f"{STUDIO}/api/settings", timeout=3).json().get("busy")
                if busy:
                    httpx.post(f"{STUDIO}/api/project/{busy[0]}/run", json={"run": False}, timeout=40)
                    paused.append(f"{busy[0]} ({busy[1]})")
            except (httpx.HTTPError, ValueError, IndexError, TypeError):
                pass
        self.close()
        self.state = {"running": False}
        return paused

    def watch(self, stop: threading.Event, free: Callable[[], list[str]]) -> None:
        """Every few seconds: is Splat Studio there, what is it doing, and does a step wait for room on the card? With
        "Free the card" on, the companion then lets go of its own models (the face, hearing); ComfyUI is asked by the studio."""
        while not stop.wait(5):
            try:
                s = httpx.get(f"{STUDIO}/api/settings", timeout=3).json()
            except (httpx.HTTPError, ValueError):
                self.state = {"running": False}
                continue
            self.state = {"running": True, "gpu": s.get("gpu", ""), "busy": s.get("busy"), "waiting": s.get("waiting"),
                          "free_card": bool(s.get("free_card"))}
            if s.get("free_card") and s.get("waiting"):
                gone = free()
                if gone:
                    self.freed = gone
                    log.info("splat: freed the card for training: %s", ", ".join(gone))


class Mouth:
    """wav2arkit on the processor: speech in, 52 ARKit weights 30 times a second out."""

    def __init__(self, folder: Path):
        self.folder = folder
        self.session = None
        self.lock = threading.Lock()

    def _ensure(self) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        for name in WAV2ARKIT_FILES:
            f = self.folder / name
            if f.exists() and f.stat().st_size > 0:
                continue
            log.info("splat: downloading %s", name)
            part = f.with_suffix(f.suffix + ".part")
            with httpx.stream("GET", WAV2ARKIT_URL + name, follow_redirects=True, timeout=600) as r:
                r.raise_for_status()
                with open(part, "wb") as out:
                    for chunk in r.iter_bytes(1 << 20):
                        out.write(chunk)
            part.replace(f)

    def curves(self, pcm16: bytes, rate: int) -> list[list[float]]:
        with self.lock:
            if self.session is None:
                self._ensure()
                import onnxruntime as ort
                self.session = ort.InferenceSession(str(self.folder / WAV2ARKIT_FILES[0]), providers=["CPUExecutionProvider"])
            s = self.session
            audio = np.frombuffer(pcm16, dtype="<i2").astype(np.float32) / 32768.0
            n16 = max(1, int(round(len(audio) * 16000 / rate)))
            a16 = np.interp(np.linspace(0, len(audio) - 1, n16), np.arange(len(audio)), audio).astype(np.float32)
            y = np.asarray(s.run([s.get_outputs()[0].name], {s.get_inputs()[0].name: a16[None, :]})[0])[0]
        frames = y[: int(round(n16 / 16000 * FPS))]
        return np.round(np.clip(frames, 0, 1), 3).tolist()


def wav_bytes(pcm16: bytes, rate: int) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm16)
    return buf.getvalue()
