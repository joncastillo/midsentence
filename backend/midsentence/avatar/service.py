"""Keeps one bridge connection to the Unreal app alive and exposes its state to the UI."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect

from .bridge import AvatarBridge

log = logging.getLogger("midsentence.avatar")
router = APIRouter(prefix="/api/avatar")


class AvatarService:
    def __init__(self, bridge_port: int, player_port: int, keys_dir: Path):
        self.bridge = AvatarBridge(port=bridge_port)
        self.player_port = player_port
        self._token_file = keys_dir / "pixelstreaming_player_token"
        self._task: asyncio.Task | None = None

    def start(self) -> None:
        self._task = asyncio.create_task(self._keep_connected())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
        await self.bridge.close()

    async def _keep_connected(self) -> None:
        """Unreal may start after the backend, or restart; retry quietly every two seconds."""
        was_connected = False
        while True:
            if not self.bridge.connected:
                if was_connected:
                    log.info("Unreal bridge disconnected")
                    was_connected = False
                    await self.bridge.close()
                try:
                    await self.bridge.connect(timeout=1.0)
                    was_connected = True
                    log.info("Unreal bridge connected on port %s", self.bridge.port)
                except (OSError, asyncio.TimeoutError):
                    pass
            await asyncio.sleep(2.0)

    def signalling_url(self) -> str | None:
        """Player URL for the browser, including the per-launch token written by unreal/signalling.ps1."""
        try:
            token = self._token_file.read_text(encoding="utf-8").strip()
        except OSError:
            return None
        return f"ws://127.0.0.1:{self.player_port}/?token={token}" if token else None

    def status(self) -> dict[str, Any]:
        b = self.bridge
        return {
            "unreal_connected": b.connected and b.ready.is_set(),
            "audio2face": bool(b.info.get("audio2face")),
            "bridge_rtt_ms": b.rtt_ms,
            "last_stop_ms": b.last_stop_ms,
            "stats": b.stats if b.connected else {},
            "signalling_url": self.signalling_url(),   # served to the local UI only; the backend binds to 127.0.0.1
        }


@router.get("/status")
def status(request: Request) -> dict[str, Any]:
    state = request.app.state
    return {**state.avatar.status(), "engine": state.config.avatar.engine, "neural": state.neural.status()}


@router.post("/start")
def start_worker(request: Request) -> dict[str, Any]:
    """Starts the neural interviewer (about 8 GB of GPU memory; ready after about a minute)."""
    try:
        request.app.state.neural.start_worker()
    except FileNotFoundError as e:
        raise HTTPException(409, detail=str(e)) from e
    return request.app.state.neural.status()


@router.post("/stop")
def stop_worker(request: Request) -> dict[str, Any]:
    request.app.state.neural.stop_worker()
    return request.app.state.neural.status()


@router.post("/test-speech")
async def test_speech(request: Request) -> dict[str, bool]:
    try:
        request.app.state.neural.play_test_clip()
    except (FileNotFoundError, RuntimeError, ValueError) as e:
        raise HTTPException(409, detail=str(e)) from e
    return {"ok": True}


@router.post("/interrupt")
async def interrupt(request: Request) -> dict[str, Any]:
    await request.app.state.neural.interrupt()
    return {"ok": True, "ms": request.app.state.neural.last_stop_ms}


ws_router = APIRouter()


@ws_router.websocket("/ws/avatar")
async def avatar_socket(ws: WebSocket) -> None:
    """Interviewer slices for the browser: the worker's messages unchanged, plus {"type": "flush"} on interruption."""
    from ..auth import websocket_user
    neural = ws.app.state.neural
    await ws.accept()
    if await websocket_user(ws) is None:
        return
    queue = neural.subscribe()

    async def pump() -> None:
        while True:
            message = await queue.get()
            if isinstance(message, bytes):
                await ws.send_bytes(message)
            else:
                await ws.send_text(message)

    task = asyncio.create_task(pump())
    try:
        while True:
            await ws.receive_text()   # the browser sends nothing; this only notices the close
    except WebSocketDisconnect:
        pass
    finally:
        task.cancel()
        neural.unsubscribe(queue)
