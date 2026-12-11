"""The companion: what the interview page can use when it is open in a browser on this computer.

    uv run --project backend python -m midsentence.companion      # 127.0.0.1:8766 until Ctrl+C

It is `scripts/claude_bridge.py` (her replies from Claude Code) plus her animated face: her line is spoken with the
local Kokoro voice and drawn by the SoulX-FlashHead worker on this computer's GPU, and the page gets voice and frames
together. Nothing off this computer can reach it (127.0.0.1), there are no accounts, and only the pages listed in the
bridge's ALLOWED may use it.
"""

from __future__ import annotations

import argparse
import asyncio
import importlib.util
import json
import logging
import re
import shutil
import time
from contextlib import asynccontextmanager
from typing import Any

import uvicorn
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from .avatar.neural import NeuralAvatar
from .config import REPO_ROOT, load_config
from .practice import tts

log = logging.getLogger("midsentence.companion")

_spec = importlib.util.spec_from_file_location("claude_bridge", REPO_ROOT / "scripts" / "claude_bridge.py")
assert _spec and _spec.loader
bridge = importlib.util.module_from_spec(_spec)   # one copy of the Claude Code logic and of the list of allowed pages
_spec.loader.exec_module(bridge)

SENTENCE = re.compile(r"(?<=[.!?])\s+")


class Turn(BaseModel):
    role: str = Field(pattern="^(candidate|interviewer)$")
    text: str = Field(max_length=bridge.MAX_TURN_CHARS)


class Ask(BaseModel):
    instructions: str = Field(min_length=1, max_length=bridge.MAX_INSTRUCTIONS)
    history: list[Turn] = Field(default_factory=list, max_length=bridge.MAX_TURNS)


def create_app(model: str) -> FastAPI:
    claude = shutil.which("claude")
    cfg = load_config()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.neural = NeuralAvatar(lambda: cfg)
        app.state.neural.start()
        yield
        await app.state.neural.close()   # also stops the face worker if this process started it
        proc = bridge.warm["proc"]
        if proc and proc.poll() is None:
            proc.kill()

    app = FastAPI(title="MidSentence companion", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def only_our_pages(request: Request, call_next):
        # A page from any other site could otherwise spend the owner's Claude allowance or start the GPU: no listed Origin, no answer.
        origin = request.headers.get("origin")
        if origin not in bridge.ALLOWED:
            return JSONResponse({"detail": "This page may not use the companion."}, status_code=403)
        response = Response(status_code=204) if request.method == "OPTIONS" else await call_next(request)
        response.headers.update({
            "Access-Control-Allow-Origin": origin, "Vary": "Origin", "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Private-Network": "true"})
        return response

    def face_state() -> dict[str, Any]:
        s = app.state.neural.status()
        return {"connected": s["connected"], "starting": s["worker_running"] and not s["connected"],
                "starting_for_s": s["starting_for_s"], "error": s["error"]}

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {"ok": True, "model": model if claude else None, "face": face_state()}

    @app.post("/warm")
    async def warm(body: Ask) -> dict[str, bool]:
        if claude:
            asyncio.get_running_loop().run_in_executor(None, bridge.make_ready, claude, model, body.instructions)
        return {"ok": True}

    @app.post("/reply")
    async def reply(body: Ask) -> dict[str, str]:
        if not claude:
            raise HTTPException(502, detail="Claude Code (the `claude` command) was not found on this computer.")
        try:
            history = [t.model_dump() for t in body.history]
            return {"reply": await asyncio.to_thread(bridge.next_line, claude, model, body.instructions, history)}
        except RuntimeError as e:
            raise HTTPException(502, detail=f"Claude Code could not answer: {e}") from e

    @app.post("/face/start")
    def face_start() -> dict[str, Any]:
        """Loads her face on the GPU (about 8 GB, about a minute). Safe to call again."""
        try:
            app.state.neural.start_worker()
        except FileNotFoundError as e:
            raise HTTPException(409, detail=f"Her face is not installed on this computer: {e}") from e
        return face_state()

    @app.post("/face/stop")
    def face_stop() -> dict[str, Any]:
        app.state.neural.stop_worker()
        return face_state()

    @app.websocket("/face")
    async def face(ws: WebSocket) -> None:
        """Slices (voice + frames) out, as the worker makes them. In: {"type":"say","text"} and {"type":"stop"}."""
        if ws.headers.get("origin") not in bridge.ALLOWED:
            return await ws.close(code=4403)
        await ws.accept()
        neural: NeuralAvatar = app.state.neural
        queue = neural.subscribe()
        speaking: asyncio.Task | None = None

        async def say(text: str) -> None:
            # Sentence by sentence: the first is heard while the rest are still being made.
            p, started, sent, rate = cfg.practice, None, 0, 24000
            for part in [s for s in SENTENCE.split(text.strip()[:1500]) if s.strip()]:
                made = time.perf_counter()
                pcm, rate = await asyncio.to_thread(tts.synthesise, part, cfg.paths.resolve(p.tts_dir), p.tts_voice, p.tts_speed)
                log.info("voice: %.1f s of speech in %.0f ms", len(pcm) / 2 / rate, (time.perf_counter() - made) * 1000)
                step = rate * 40 // 1000 * 2
                for i in range(0, len(pcm), step):   # in real time: the worker's timeline is the clock
                    if started is None:
                        started = time.perf_counter()
                    chunk = pcm[i:i + step]
                    await neural.speak(chunk, rate)
                    sent += len(chunk) // 2
                    await asyncio.sleep(max(0.0, started + sent / rate - time.perf_counter()))
            await ws.send_text(json.dumps({"type": "said", "seconds": round(sent / rate, 2)}))

        async def outward() -> None:
            while True:
                message = await queue.get()
                await (ws.send_bytes(message) if isinstance(message, bytes) else ws.send_text(message))

        out = asyncio.create_task(outward())
        try:
            while True:
                data = json.loads(await ws.receive_text())
                if data.get("type") == "say" and isinstance(data.get("text"), str):
                    if speaking:
                        speaking.cancel()
                    speaking = asyncio.create_task(say(data["text"]))
                elif data.get("type") == "stop":
                    if speaking:
                        speaking.cancel()
                    await neural.interrupt()
        except (WebSocketDisconnect, ValueError):
            pass
        finally:
            out.cancel()
            if speaking:
                speaking.cancel()
            neural.unsubscribe(queue)

    return app


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    p = argparse.ArgumentParser(description="Claude Code replies and her animated face for the interview page, on this computer.")
    p.add_argument("--port", type=int, default=8766)
    p.add_argument("--model", default="sonnet")
    a = p.parse_args()
    print(f"MidSentence companion on http://127.0.0.1:{a.port} (replies: Claude Code {a.model}; face: SoulX-FlashHead). Ctrl+C stops it.")
    uvicorn.run(create_app(a.model), host="127.0.0.1", port=a.port, log_level="warning")


if __name__ == "__main__":
    main()
