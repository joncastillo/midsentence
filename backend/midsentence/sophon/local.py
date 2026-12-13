"""Starts and stops the live-conversation model on this computer (Sophon 4B-Flash under WSL; recipe in docs/REFERENCE.md).

It needs nearly the whole 24 GB card, so starting it first stops the animated interviewer and asks Ollama to unload
the coach model. The commands come from `sophon.local_start` / `sophon.local_stop`.
"""

from __future__ import annotations

import logging
import socket
import subprocess
import time
from collections.abc import Callable
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

from ..auth import current_user, require_admin
from ..config import AppConfig

log = logging.getLogger("midsentence.sophon.local")
router = APIRouter(prefix="/api/sophon")


def port_open(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


class LocalSophon:
    def __init__(self, config: Callable[[], AppConfig]):
        self._config = config
        self._proc: subprocess.Popen | None = None
        self._log = None
        self.started_at: float | None = None
        self.error: str | None = None

    @property
    def running(self) -> bool:
        return port_open(self._config().sophon.local_port)

    @property
    def starting(self) -> bool:
        return self._proc is not None and self._proc.poll() is None and not self.running

    def start(self) -> None:
        cfg = self._config()
        if self.running or self.starting:
            return
        if not cfg.sophon.local_start:
            raise RuntimeError("No start command is set for the conversation model (sophon.local_start).")
        self.error = None
        self._unload_coach(cfg)
        path = cfg.paths.resolve(cfg.paths.data_dir) / "logs" / "sophon_local.log"
        path.parent.mkdir(parents=True, exist_ok=True)
        self._log = path.open("w", encoding="utf-8", errors="replace")
        self._proc = subprocess.Popen(cfg.sophon.local_start, stdout=self._log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
        self.started_at = time.time()
        log.info("starting the local conversation model: %s", " ".join(cfg.sophon.local_start))

    def stop(self) -> None:
        cfg = self._config()
        if self._proc is not None and self._proc.poll() is None:
            self._proc.terminate()
        self._proc, self.started_at = None, None
        if cfg.sophon.local_stop:
            subprocess.run(cfg.sophon.local_stop, capture_output=True, timeout=30, check=False)

    @staticmethod
    def _unload_coach(cfg: AppConfig) -> None:
        """Ollama keeps the coach model in GPU memory for minutes after its last use; ask it to let go now."""
        root = cfg.coach.base_url.rstrip("/").removesuffix("/v1")
        try:
            for m in httpx.get(f"{root}/api/ps", timeout=3).json().get("models", []):
                httpx.post(f"{root}/api/generate", json={"model": m["name"], "keep_alive": 0}, timeout=10)
        except (httpx.HTTPError, ValueError, KeyError):
            pass   # not Ollama, or not running: nothing to unload

    def status(self) -> dict[str, Any]:
        running = self.running
        if not running and self._proc is not None and self._proc.poll() is not None and self.started_at:
            self.error = "The conversation model stopped while starting. See data/logs/sophon_local.log."
            self._proc, self.started_at = None, None
        if running:
            self.error = None
        return {
            "running": running,
            "starting": self.starting,
            "starting_for_s": round(time.time() - self.started_at) if self.started_at and not running else None,
            "error": self.error,
            "model": self._config().sophon.local_model,
            "voice": self._config().sophon.voice,
        }


@router.get("/status", dependencies=[Depends(current_user)])
def status(request: Request) -> dict[str, Any]:
    return request.app.state.sophon_local.status()


@router.post("/start", dependencies=[Depends(require_admin)])
def start(request: Request) -> dict[str, Any]:
    """Frees the graphics card (animated interviewer, coach model), then starts the model. Ready after about five minutes."""
    state = request.app.state
    if state.config.sophon.source != "local":
        raise HTTPException(409, detail="The conversation model is set to run on a rented GPU, not on this computer.")
    state.neural.stop_worker()
    try:
        state.sophon_local.start()
    except (OSError, RuntimeError) as e:
        raise HTTPException(409, detail=str(e)) from e
    return state.sophon_local.status()


@router.post("/stop", dependencies=[Depends(require_admin)])
def stop(request: Request) -> dict[str, Any]:
    request.app.state.sophon_local.stop()
    return request.app.state.sophon_local.status()
