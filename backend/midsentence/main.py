"""FastAPI entry point. Binds to localhost only; the browser is the only client."""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException
from pydantic import ValidationError

from . import __version__
from .config import PROMPTS_DIR, AppConfig, Secrets, load_config, save_overrides
from .store.db import init_db


@asynccontextmanager
async def lifespan(app: FastAPI):
    cfg = load_config()
    for d in (cfg.paths.data_dir, cfg.paths.sessions_dir):
        cfg.paths.resolve(d).mkdir(parents=True, exist_ok=True)
    app.state.config = cfg
    app.state.secrets = Secrets()
    app.state.schema_version = init_db(cfg.paths.resolve(cfg.paths.db_file))
    yield


app = FastAPI(title="Midsentence", version=__version__, lifespan=lifespan)


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "version": __version__,
        "schema_version": app.state.schema_version,
        "secrets_present": app.state.secrets.presence(),  # booleans only, never values
    }


@app.get("/api/config")
def get_config() -> AppConfig:
    return app.state.config


@app.patch("/api/config")
def patch_config(patch: dict[str, Any]) -> AppConfig:
    try:
        app.state.config = save_overrides(patch)
    except ValidationError as e:
        raise HTTPException(422, detail=e.errors(include_url=False, include_input=False)) from e
    return app.state.config


@app.get("/api/prompts")
def prompts() -> dict[str, str]:
    return {p.stem: p.read_text(encoding="utf-8") for p in sorted(PROMPTS_DIR.glob("*.md"))}
