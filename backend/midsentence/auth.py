"""Local accounts, so several people can use the app on one computer and keep their own resume and progress.

Passwords are stored as scrypt hashes with a per-user salt. A sign-in sets an HttpOnly cookie holding a random token;
only the token's SHA-256 is stored. This separates people on a shared machine; it is not a defence against someone
with access to the files on disk (the database is not encrypted).
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3
from contextlib import closing

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .store.db import connect

COOKIE = "midsentence_session"
SESSION_DAYS = 30
router = APIRouter(prefix="/api/auth")


def _conn(request: Request) -> sqlite3.Connection:
    cfg = request.app.state.config
    return connect(cfg.paths.resolve(cfg.paths.db_file))


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, salt_hex, _digest = stored.split("$")
    except ValueError:
        return False
    return scheme == "scrypt" and hmac.compare_digest(hash_password(password, bytes.fromhex(salt_hex)), stored)


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def current_user(request: Request) -> int:
    """FastAPI dependency: the signed-in user's id, or 401."""
    token = request.cookies.get(COOKIE)
    if token:
        with closing(_conn(request)) as conn:
            row = conn.execute(
                "SELECT user_id FROM user_sessions WHERE token_hash = ? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')",
                (_token_hash(token),)).fetchone()
        if row:
            return int(row[0])
    raise HTTPException(401, detail="Sign in first")


class Credentials(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    password: str = Field(min_length=6, max_length=200)


def _start_session(request: Request, response: Response, user_id: int) -> None:
    token = secrets.token_urlsafe(32)
    with closing(_conn(request)) as conn, conn:
        conn.execute("DELETE FROM user_sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')")
        conn.execute("INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now', ?))",
                     (_token_hash(token), user_id, f"+{SESSION_DAYS} days"))
    response.set_cookie(COOKIE, token, max_age=SESSION_DAYS * 86400, httponly=True, samesite="strict", path="/")


@router.post("/register")
def register(body: Credentials, request: Request, response: Response) -> dict[str, object]:
    name = body.name.strip()
    if not name:
        raise HTTPException(422, detail="Enter a name")
    with closing(_conn(request)) as conn, conn:
        try:
            cursor = conn.execute("INSERT INTO users (name, password_hash) VALUES (?, ?)", (name, hash_password(body.password)))
        except sqlite3.IntegrityError:
            raise HTTPException(409, detail="That name is already taken. Sign in, or choose another name.") from None
        user_id = int(cursor.lastrowid or 0)
    _start_session(request, response, user_id)
    return {"id": user_id, "name": name}


@router.post("/login")
def login(body: Credentials, request: Request, response: Response) -> dict[str, object]:
    with closing(_conn(request)) as conn:
        row = conn.execute("SELECT id, name, password_hash FROM users WHERE name = ? COLLATE NOCASE", (body.name.strip(),)).fetchone()
    if not row or not verify_password(body.password, row[2]):
        raise HTTPException(401, detail="The name or password is not right.")
    _start_session(request, response, int(row[0]))
    return {"id": int(row[0]), "name": row[1]}


@router.post("/logout")
def logout(request: Request, response: Response) -> dict[str, bool]:
    token = request.cookies.get(COOKIE)
    if token:
        with closing(_conn(request)) as conn, conn:
            conn.execute("DELETE FROM user_sessions WHERE token_hash = ?", (_token_hash(token),))
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
def me(request: Request) -> dict[str, object]:
    user_id = current_user(request)
    with closing(_conn(request)) as conn:
        row = conn.execute("SELECT name FROM users WHERE id = ?", (user_id,)).fetchone()
    if not row:
        raise HTTPException(401, detail="Sign in first")
    return {"id": user_id, "name": row[0]}
