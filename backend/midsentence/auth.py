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

import time

from fastapi import APIRouter, HTTPException, Request, Response, WebSocket
from starlette.requests import HTTPConnection
from pydantic import BaseModel, Field

from .store.db import connect

COOKIE = "midsentence_session"
SESSION_DAYS = 30
router = APIRouter(prefix="/api/auth")


def is_remote(conn: HTTPConnection) -> bool:
    """True when the request came through the public address (Cloudflare adds these headers) or from another machine."""
    client = conn.client.host if conn.client else ""
    return "cf-connecting-ip" in conn.headers or "cf-ray" in conn.headers or client not in ("127.0.0.1", "::1", "testclient")


def client_address(conn: HTTPConnection) -> str:
    return conn.headers.get("cf-connecting-ip") or (conn.client.host if conn.client else "unknown")


_failures: dict[str, list[float]] = {}   # sign-in failures per address and per name, in memory


def _throttled(request: Request, name: str) -> bool:
    if not is_remote(request):   # someone on the internet must not be able to lock the owner out at their own desk
        return False
    cfg = request.app.state.config.auth
    cutoff = time.time() - cfg.lockout_minutes * 60
    for key in (f"ip:{client_address(request)}", f"name:{name.lower()}"):
        recent = [t for t in _failures.get(key, []) if t > cutoff]
        _failures[key] = recent
        if len(recent) >= cfg.max_failed_logins:
            return True
    return False


def _record_failure(request: Request, name: str) -> None:
    for key in (f"ip:{client_address(request)}", f"name:{name.lower()}"):
        _failures.setdefault(key, []).append(time.time())
    if len(_failures) > 5000:   # bound the table
        _failures.clear()


def _conn(request: HTTPConnection) -> sqlite3.Connection:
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


def _session_user(conn_: HTTPConnection) -> tuple[int, bool] | None:
    token = conn_.cookies.get(COOKIE)
    if not token:
        return None
    with closing(_conn(conn_)) as conn:
        row = conn.execute(
            "SELECT u.id, u.is_admin FROM user_sessions s JOIN users u ON u.id = s.user_id "
            "WHERE s.token_hash = ? AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')", (_token_hash(token),)).fetchone()
    return (int(row[0]), bool(row[1])) if row else None


def current_user(request: Request) -> int:
    """FastAPI dependency: the signed-in user's id, or 401."""
    found = _session_user(request)
    if not found:
        raise HTTPException(401, detail="Sign in first")
    return found[0]


def require_admin(request: Request) -> int:
    """FastAPI dependency for anything that spends money or changes how the app runs."""
    found = _session_user(request)
    if not found:
        raise HTTPException(401, detail="Sign in first")
    if not found[1]:
        raise HTTPException(403, detail="Only the administrator can do this.")
    return found[0]


async def websocket_user(ws: WebSocket) -> int | None:
    """For WebSocket routes: the user id, or None after closing the socket with a policy-violation code."""
    found = _session_user(ws)
    if found:
        return found[0]
    await ws.close(code=1008, reason="Sign in first")
    return None


class Credentials(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    password: str = Field(min_length=6, max_length=200)
    invite_code: str = Field("", max_length=200)


def _start_session(request: Request, response: Response, user_id: int) -> None:
    token = secrets.token_urlsafe(32)
    with closing(_conn(request)) as conn, conn:
        conn.execute("DELETE FROM user_sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')")
        conn.execute("INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now', ?))",
                     (_token_hash(token), user_id, f"+{SESSION_DAYS} days"))
    secure = request.headers.get("x-forwarded-proto") == "https" or request.url.scheme == "https"
    response.set_cookie(COOKIE, token, max_age=SESSION_DAYS * 86400, httponly=True, samesite="strict", path="/", secure=secure)


@router.post("/register")
def register(body: Credentials, request: Request, response: Response) -> dict[str, object]:
    name = body.name.strip()
    if not name:
        raise HTTPException(422, detail="Enter a name")
    policy = request.app.state.config.auth
    if policy.registration == "closed":
        raise HTTPException(403, detail="New accounts are switched off.")
    if policy.registration == "local" and is_remote(request):
        raise HTTPException(403, detail="New accounts can only be created on the computer that runs Midsentence.")
    if policy.registration == "invite" and is_remote(request):
        if _throttled(request, "invite"):
            raise HTTPException(429, detail="Too many tries. Wait a while and try again.")
        if not policy.invite_code or not hmac.compare_digest(body.invite_code, policy.invite_code):
            _record_failure(request, "invite")
            raise HTTPException(403, detail="That invite code is not right.")
    with closing(_conn(request)) as conn, conn:
        try:
            first = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0
            if first and is_remote(request):
                raise HTTPException(403, detail="Create the first account on the computer that runs Midsentence.")
            cursor = conn.execute("INSERT INTO users (name, password_hash, is_admin) VALUES (?, ?, ?)",
                                  (name, hash_password(body.password), int(first)))
        except sqlite3.IntegrityError:
            raise HTTPException(409, detail="That name is already taken. Sign in, or choose another name.") from None
        user_id = int(cursor.lastrowid or 0)
    _start_session(request, response, user_id)
    return {"id": user_id, "name": name, "is_admin": first}


@router.post("/login")
def login(body: Credentials, request: Request, response: Response) -> dict[str, object]:
    name = body.name.strip()
    if _throttled(request, name):
        raise HTTPException(429, detail="Too many tries. Wait a while and try again.")
    with closing(_conn(request)) as conn:
        row = conn.execute("SELECT id, name, password_hash, is_admin FROM users WHERE name = ? COLLATE NOCASE", (name,)).fetchone()
    if not row or not verify_password(body.password, row[2]):
        _record_failure(request, name)
        raise HTTPException(401, detail="The name or password is not right.")
    _start_session(request, response, int(row[0]))
    return {"id": int(row[0]), "name": row[1], "is_admin": bool(row[3])}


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
        row = conn.execute("SELECT name, is_admin FROM users WHERE id = ?", (user_id,)).fetchone()
    if not row:
        raise HTTPException(401, detail="Sign in first")
    return {"id": user_id, "name": row[0], "is_admin": bool(row[1])}


@router.get("/policy")
def policy(request: Request) -> dict[str, object]:
    """What the sign-in screen needs to know before anyone is signed in."""
    p = request.app.state.config.auth
    remote = is_remote(request)
    can_register = p.registration == "invite" or (p.registration == "local" and not remote)
    return {"can_register": can_register, "needs_invite": p.registration == "invite" and remote}
