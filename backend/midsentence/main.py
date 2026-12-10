"""FastAPI entry point. Binds to localhost only; the browser is the only client."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Any

from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import ValidationError

from . import __version__
from .config import PROMPTS_DIR, AppConfig, Secrets, load_config, save_overrides
from .avatar.service import AvatarService
from .auth import _session_user, current_user, require_admin
from .auth import router as auth_router
from .avatar.neural import NeuralAvatar
from .avatar.service import router as avatar_router
from .avatar.service import ws_router as avatar_ws_router
from .interview.session import router as interview_router
from .sophon.local import LocalSophon
from .sophon.local import router as sophon_router
from .practice.routes import router as practice_router
from .store.db import init_db
from .vast.manager import RentalManager
from .vast.routes import router as vast_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(app: FastAPI):
    cfg = load_config()
    for d in (cfg.paths.data_dir, cfg.paths.sessions_dir):
        cfg.paths.resolve(d).mkdir(parents=True, exist_ok=True)
    app.state.config = cfg
    app.state.secrets = Secrets()
    app.state.schema_version = init_db(cfg.paths.resolve(cfg.paths.db_file))
    app.state.rentals = RentalManager(lambda: app.state.config, app.state.secrets)
    await app.state.rentals.recover()
    app.state.rentals.start_ticker()
    app.state.avatar = AvatarService(cfg.avatar.bridge_port, cfg.avatar.signalling_player_port,
                                     cfg.paths.resolve(cfg.paths.data_dir) / "keys")
    app.state.avatar.start()
    app.state.neural = NeuralAvatar(lambda: app.state.config)
    app.state.neural.start()
    app.state.sophon_local = LocalSophon(lambda: app.state.config)
    app.state.interview = None
    yield
    await app.state.neural.close()   # also stops the worker if this process started it
    await app.state.avatar.stop()
    active = app.state.rentals.active
    if active:  # cannot prompt during shutdown: the on-instance watchdog and the next startup's orphan check cover it
        logging.getLogger("midsentence").warning(
            "exiting with Vast instance %s still running; the watchdog will destroy it after %g minutes without a heartbeat",
            active.instance_id, cfg.lifecycle.heartbeat_timeout_minutes)


app = FastAPI(title="MidSentence", version=__version__, lifespan=lifespan)
# Rentals spend money and settings change how the app runs: administrator only. Everything else needs a signed-in user.
app.include_router(vast_router, dependencies=[Depends(require_admin)])
app.include_router(avatar_router, dependencies=[Depends(current_user)])
app.include_router(avatar_ws_router)
app.include_router(interview_router)
app.include_router(sophon_router)
app.include_router(practice_router)
app.include_router(auth_router)


@app.get("/api/health")
def health(request: Request) -> dict[str, Any]:
    if not _session_user(request):   # nothing about the installation for someone who is not signed in
        return {"ok": True}
    return {
        "ok": True,
        "version": __version__,
        "schema_version": app.state.schema_version,
        "secrets_present": app.state.secrets.presence(),  # booleans only, never values
        "vast_dry_run": app.state.rentals.dry_run,
    }


@app.get("/api/config", dependencies=[Depends(require_admin)])
def get_config() -> AppConfig:
    return app.state.config


@app.patch("/api/config", dependencies=[Depends(require_admin)])
def patch_config(patch: dict[str, Any]) -> AppConfig:
    try:
        app.state.config = save_overrides(patch)
    except ValidationError as e:
        raise HTTPException(422, detail=e.errors(include_url=False, include_input=False)) from e
    return app.state.config


@app.get("/api/prompts", dependencies=[Depends(require_admin)])
def prompts() -> dict[str, str]:
    return {p.stem: p.read_text(encoding="utf-8") for p in sorted(PROMPTS_DIR.glob("*.md"))}


# The built interface, served by the backend itself so one local port is enough (the Vite dev server is for development only).
_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


@app.get("/{path:path}", include_in_schema=False)
def interface(path: str) -> FileResponse:
    if path.startswith(("api/", "ws/")):
        raise HTTPException(404)
    root = _DIST.resolve()
    target = (root / path).resolve()
    if path and target.is_file() and target.is_relative_to(root):
        return FileResponse(target)
    index = root / "index.html"
    if not index.is_file():
        raise HTTPException(404, detail="The interface has not been built: run pnpm --dir frontend run build")
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
