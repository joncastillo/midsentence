"""The neural interviewer (SoulX-FlashHead worker) for the PC app: its state, start and stop, and the page's socket."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect

log = logging.getLogger("midsentence.avatar")
router = APIRouter(prefix="/api/avatar")


@router.get("/status")
def status(request: Request) -> dict[str, Any]:
    state = request.app.state
    return {"neural": state.neural.status()}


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
