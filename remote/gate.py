"""The gate in front of the model on a rented machine.

The model listens on 127.0.0.1 only. This small server, also on 127.0.0.1, is what the Cloudflare quick tunnel publishes:
it refuses every request that does not carry the per-rental token, and relays WebSocket conversations to the model
untouched. Needs aiohttp (already in the model's environment).

    GATE_TOKEN=<random> python gate.py [--port 8001] [--model ws://127.0.0.1:8000]
"""
import argparse
import asyncio
import hmac
import os

import aiohttp
from aiohttp import web

TOKEN = os.environ.get("GATE_TOKEN", "")


def allowed(request: web.Request) -> bool:
    given = request.headers.get("Authorization", "")
    return len(TOKEN) >= 24 and hmac.compare_digest(given, f"Bearer {TOKEN}")


async def health(request: web.Request) -> web.Response:
    if not allowed(request):
        return web.Response(status=404)          # says nothing to strangers
    try:
        async with request.app["http"].get(request.app["model_http"] + "/health", timeout=aiohttp.ClientTimeout(total=5)) as r:
            return web.json_response({"ok": True, "model": r.status})
    except (aiohttp.ClientError, asyncio.TimeoutError):
        return web.json_response({"ok": True, "model": None})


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
    app.add_routes([web.get("/health", health), web.get("/v1/realtime", realtime)])
    return app


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8001)
    p.add_argument("--model", default="ws://127.0.0.1:8000")
    a = p.parse_args()
    if len(TOKEN) < 24:
        raise SystemExit("GATE_TOKEN must be set to at least 24 characters")
    web.run_app(make_app(a.model), host="127.0.0.1", port=a.port, print=None)
