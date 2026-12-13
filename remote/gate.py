"""The gate in front of the model on a rented machine.

The model listens on 127.0.0.1 only. This small server, also on 127.0.0.1, is what the machine's Cloudflare tunnel publishes
(sophon_v2.sh starts both): it refuses every request that does not carry the per-rental token, and relays WebSocket
conversations to the model untouched. Needs aiohttp (already in the model's environment).

    GATE_TOKEN=<random> python gate.py [--port 8001] [--model ws://127.0.0.1:8000]
"""
import argparse
import asyncio
import base64
import hmac
import json
import os

import aiohttp
from aiohttp import web

TOKEN = os.environ.get("GATE_TOKEN", "")
FACE = "ws://127.0.0.1:18791"       # the animated face (flashhead_worker.py), when it is running on this machine
BIG = 32 * 1024 * 1024


class To16k:
    """Her voice comes from the model at 24 kHz; the face model wants 16 kHz. Keeps its state between chunks."""

    def __init__(self) -> None:
        self.state = None
        self.left = b""

    def __call__(self, pcm: bytes, rate: int) -> bytes:
        if rate == 16000:
            return pcm
        try:
            import audioop                      # standard library up to Python 3.12
            out, self.state = audioop.ratecv(pcm, 2, 1, rate, 16000, self.state)
            return out
        except ImportError:
            import numpy as np
            x = np.frombuffer(self.left + pcm, dtype=np.int16).astype(np.float32)
            keep = len(x) - len(x) % 3 if rate == 24000 else len(x)
            self.left = x[keep:].astype(np.int16).tobytes()
            x = x[:keep]
            n = int(len(x) * 16000 / rate)
            return np.interp(np.arange(n) * rate / 16000, np.arange(len(x)), x).astype(np.int16).tobytes() if n else b""


def allowed(request: web.Request) -> bool:
    given = request.headers.get("Authorization", "")
    return len(TOKEN) >= 24 and hmac.compare_digest(given, f"Bearer {TOKEN}")


async def health(request: web.Request) -> web.Response:
    if not allowed(request):
        return web.Response(status=404)          # says nothing to strangers
    try:
        async with request.app["http"].get(request.app["model_http"] + "/health", timeout=aiohttp.ClientTimeout(total=5)) as r:
            model = r.status
    except (aiohttp.ClientError, asyncio.TimeoutError):
        model = None
    try:
        _r, w = await asyncio.wait_for(asyncio.open_connection("127.0.0.1", 18791), 2)
        w.close()
        face = True
    except (OSError, asyncio.TimeoutError):
        face = False
    return web.json_response({"ok": True, "model": model, "face": face})


async def stage(request: web.Request) -> web.StreamResponse:
    """A conversation with her face. The page talks to the model as usual; her voice is taken out of the model's replies
    and given to the face worker, and the page receives picture and voice together, one slice at a time, so they cannot
    drift apart. With no face worker on this machine it is a plain relay and the page plays the voice itself."""
    if not allowed(request):
        return web.Response(status=404)
    browser = web.WebSocketResponse(max_msg_size=BIG, heartbeat=30)
    await browser.prepare(request)
    http, lock, to16k = request.app["http"], asyncio.Lock(), To16k()

    async def tell(data) -> None:
        async with lock:                         # two sources write to the page
            await (browser.send_bytes(data) if isinstance(data, bytes) else browser.send_str(data))

    face = None
    try:
        try:
            face = await http.ws_connect(FACE, max_msg_size=BIG)
        except (aiohttp.ClientError, OSError):
            face = None
        async with http.ws_connect(request.app["model_ws"] + "/v1/realtime", max_msg_size=BIG) as model:
            async def from_page():
                async for msg in browser:
                    if msg.type == aiohttp.WSMsgType.TEXT:
                        await model.send_str(msg.data)
                    elif msg.type == aiohttp.WSMsgType.BINARY:
                        await model.send_bytes(msg.data)
                    else:
                        break

            async def from_model():
                nonlocal to16k
                async for msg in model:
                    if msg.type != aiohttp.WSMsgType.TEXT:
                        if msg.type == aiohttp.WSMsgType.BINARY:
                            await tell(msg.data)
                            continue
                        break
                    text = msg.data
                    if face is not None:
                        if '"response.output_audio.delta"' in text:
                            m = json.loads(text)
                            if m.get("type") == "response.output_audio.delta":
                                pcm = to16k(base64.b64decode(m.get("delta") or ""), int(m.get("sample_rate_hz") or 24000))
                                if pcm:
                                    await face.send_bytes(pcm)
                                continue             # the page gets this voice with the picture, from the face worker
                        elif '"cancelled"' in text or '"barge_in"' in text:
                            m = json.loads(text)
                            cut = (m.get("type") == "audio.cancelled" or (m.get("type") == "overlap.decision" and m.get("action") == "barge_in")
                                   or (m.get("type") == "response.done" and (m.get("response") or {}).get("status") == "cancelled"))
                            if cut:                   # the candidate cut in: drop what she has not said yet
                                await face.send_str('{"type": "stop"}')
                                to16k = To16k()
                    await tell(text)

            async def from_face():
                async for msg in face:
                    if msg.type == aiohttp.WSMsgType.BINARY:
                        await tell(msg.data)
                    elif msg.type == aiohttp.WSMsgType.TEXT:
                        m = json.loads(msg.data)
                        if m.get("type") == "hello":
                            await tell(json.dumps({**m, "type": "face.hello"}))
                        elif m.get("type") == "stopped":
                            await tell(json.dumps({"type": "face.flush", "epoch": m.get("epoch", 0)}))
                    else:
                        break

            tasks = [asyncio.create_task(from_page()), asyncio.create_task(from_model())]
            if face is not None:
                tasks.append(asyncio.create_task(from_face()))
            _done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()
    except aiohttp.ClientError as e:
        await browser.send_json({"type": "error", "error": {"message": f"the model is not answering: {e}"}})
    finally:
        if face is not None:
            await face.close()
        await browser.close()
    return browser


async def realtime(request: web.Request) -> web.StreamResponse:
    if not allowed(request):
        return web.Response(status=404)
    browser = web.WebSocketResponse(max_msg_size=16 * 1024 * 1024, heartbeat=30)
    await browser.prepare(request)
    try:
        async with request.app["http"].ws_connect(request.app["model_ws"] + "/v1/realtime", max_msg_size=16 * 1024 * 1024) as model:
            async def pump(src, dst):
                async for msg in src:
                    if msg.type == aiohttp.WSMsgType.TEXT:
                        await dst.send_str(msg.data)
                    elif msg.type == aiohttp.WSMsgType.BINARY:
                        await dst.send_bytes(msg.data)
                    else:
                        break
            done, pending = await asyncio.wait([asyncio.create_task(pump(browser, model)), asyncio.create_task(pump(model, browser))],
                                               return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()
    except aiohttp.ClientError as e:
        await browser.send_json({"type": "error", "error": {"message": f"the model is not answering: {e}"}})
    finally:
        await browser.close()
    return browser


async def make_app(model: str) -> web.Application:
    app = web.Application()
    app["model_ws"], app["model_http"] = model, model.replace("ws://", "http://", 1)
    app["http"] = aiohttp.ClientSession()
    app.on_cleanup.append(lambda a: a["http"].close())
    app.add_routes([web.get("/health", health), web.get("/v1/realtime", realtime), web.get("/v1/stage", stage)])
    return app


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8001)
    p.add_argument("--model", default="ws://127.0.0.1:8000")
    a = p.parse_args()
    if len(TOKEN) < 24:
        raise SystemExit("GATE_TOKEN must be set to at least 24 characters")
    web.run_app(make_app(a.model), host="127.0.0.1", port=a.port, print=None)
