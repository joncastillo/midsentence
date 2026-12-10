import io

import docx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from midsentence import auth
from midsentence.config import DEFAULT_PATH, load_config
from midsentence.practice import routes as practice
from midsentence.practice.documents import DocumentError, extract_text
from midsentence.store.db import init_db


@pytest.fixture
def app(tmp_path):
    cfg = load_config(local_path=DEFAULT_PATH.with_name("does-not-exist.yaml"))
    cfg.paths.db_file = str(tmp_path / "test.db")
    init_db(tmp_path / "test.db")
    application = FastAPI()
    application.state.config = cfg
    application.include_router(auth.router)
    application.include_router(practice.router)
    return application


def docx_bytes(*paragraphs: str) -> bytes:
    document = docx.Document()
    for p in paragraphs:
        document.add_paragraph(p)
    table = document.add_table(rows=1, cols=2)
    table.rows[0].cells[0].text, table.rows[0].cells[1].text = "Python", "8 years"
    out = io.BytesIO()
    document.save(out)
    return out.getvalue()


def test_password_hashing():
    stored = auth.hash_password("correct horse")
    assert stored.startswith("scrypt$") and "correct horse" not in stored
    assert auth.verify_password("correct horse", stored)
    assert not auth.verify_password("wrong", stored) and not auth.verify_password("x", "garbage")
    assert auth.hash_password("correct horse") != stored            # a new salt each time


def test_sign_in_is_required_and_sessions_work(app):
    client = TestClient(app)
    assert client.get("/api/practice/course").status_code == 401
    assert client.get("/api/auth/me").status_code == 401
    assert client.post("/api/auth/register", json={"name": "Ana", "password": "short"}).status_code == 422
    r = client.post("/api/auth/register", json={"name": "Ana", "password": "secret-one"})
    assert r.status_code == 200 and "httponly" in r.headers["set-cookie"].lower() and "samesite=strict" in r.headers["set-cookie"].lower()
    assert client.get("/api/auth/me").json()["name"] == "Ana"
    assert client.post("/api/auth/register", json={"name": "ana", "password": "secret-two"}).status_code == 409   # names ignore case
    client.post("/api/auth/logout")
    assert client.get("/api/auth/me").status_code == 401
    assert client.post("/api/auth/login", json={"name": "Ana", "password": "wrong-pass"}).status_code == 401
    assert client.post("/api/auth/login", json={"name": "ANA", "password": "secret-one"}).status_code == 200
    assert client.get("/api/practice/course").status_code == 200


def test_resume_and_job_description_are_kept_per_person(app):
    ana, ben = TestClient(app), TestClient(app)
    ana.post("/api/auth/register", json={"name": "Ana", "password": "secret-one"})
    ben.post("/api/auth/register", json={"name": "Ben", "password": "secret-two"})

    r = ana.post("/api/practice/document", data={"kind": "resume"},
                 files={"file": ("ana_cv.docx", docx_bytes("Ana Example", "Led a data platform migration."), "application/octet-stream")})
    assert r.status_code == 200 and r.json()["resume_name"] == "ana_cv.docx"
    assert "data platform migration" in r.json()["resume"] and "Python | 8 years" in r.json()["resume"]   # table text too
    r = ana.put("/api/practice/profile", json={"resume": r.json()["resume"], "job_description": "Senior data engineer at Example Co."})
    assert r.json()["resume_name"] == "ana_cv.docx" and r.json()["job_description_name"] == ""      # resume untouched keeps its file name

    assert ben.get("/api/practice/course").json()["profile"] == {"resume": "", "resume_name": "", "job_description": "", "job_description_name": ""}
    mine = ana.get("/api/practice/course").json()
    assert mine["profile"]["job_description"].startswith("Senior data engineer") and mine["progress"] == {}

    bad = ana.post("/api/practice/document", data={"kind": "resume"}, files={"file": ("cv.doc", b"\xd0\xcf\x11\xe0old word", "application/msword")})
    assert bad.status_code == 422 and ".docx" in bad.json()["detail"]
    assert ana.post("/api/practice/document", data={"kind": "salary"}, files={"file": ("a.txt", b"x" * 50, "text/plain")}).status_code == 422


def test_extract_text_formats():
    assert extract_text("jd.txt", "Role: nurse educator\nMust have ICU experience.".encode()) .startswith("Role: nurse educator")
    assert "ICU" in extract_text("jd.md", "Role\r\n\r\n\r\n\r\nICU experience required".encode("utf-16"))
    with pytest.raises(DocumentError, match="No text"):
        extract_text("empty.txt", b"   ")
    with pytest.raises(DocumentError, match="larger than"):
        extract_text("big.txt", b"a" * (10 * 1024 * 1024 + 1))
    with pytest.raises(DocumentError, match="could not be read|No text"):
        extract_text("broken.pdf", b"%PDF-1.7 not really a pdf")


def _fresh(tmp_path, monkeypatch, **auth):
    from midsentence import auth as auth_module
    from midsentence import main
    from midsentence.config import AuthCfg

    db = tmp_path / "t.db"
    init_db(db)
    cfg = load_config(local_path=DEFAULT_PATH.with_name("does-not-exist.yaml"))
    cfg.paths.db_file = str(db)
    cfg.auth = AuthCfg(**auth)
    from types import SimpleNamespace
    state = main.app.state
    state.config, state.schema_version = cfg, 4
    state.secrets = SimpleNamespace(presence=lambda: {})
    state.rentals = SimpleNamespace(dry_run=True)
    state.neural = SimpleNamespace()
    auth_module._failures.clear()
    return main.app


REMOTE = {"cf-connecting-ip": "203.0.113.9"}


def test_first_account_is_admin_and_only_admin_reaches_rentals_and_settings(tmp_path, monkeypatch):
    app = _fresh(tmp_path, monkeypatch)
    owner, guest, nobody = TestClient(app), TestClient(app), TestClient(app)
    assert owner.post("/api/auth/register", json={"name": "owner", "password": "secret-1"}).json()["is_admin"] is True
    assert guest.post("/api/auth/register", json={"name": "guest", "password": "secret-2"}).json()["is_admin"] is False
    for path in ("/api/config", "/api/prompts", "/api/vast/status", "/api/vast/offers"):
        assert nobody.get(path).status_code == 401, path
        assert guest.get(path).status_code == 403, path
    assert guest.patch("/api/config", json={}).status_code == 403
    assert guest.post("/api/vast/rent", json={}).status_code == 403
    assert owner.get("/api/config").status_code == 200
    assert nobody.get("/api/health").json() == {"ok": True}
    assert "version" in guest.get("/api/health").json()
    assert nobody.get("/api/avatar/status").status_code == 401


def test_accounts_cannot_be_created_through_the_public_address(tmp_path, monkeypatch):
    app = _fresh(tmp_path, monkeypatch)
    c = TestClient(app)
    r = c.post("/api/auth/register", json={"name": "stranger", "password": "secret-1"}, headers=REMOTE)
    assert r.status_code == 403
    assert c.get("/api/auth/policy", headers=REMOTE).json() == {"can_register": False, "needs_invite": False}
    assert c.get("/api/auth/policy").json()["can_register"] is True


def test_invite_code_allows_remote_accounts_but_never_the_first_one(tmp_path, monkeypatch):
    app = _fresh(tmp_path, monkeypatch, registration="invite", invite_code="blue-heron")
    c = TestClient(app)
    body = {"name": "friend", "password": "secret-1", "invite_code": "blue-heron"}
    assert c.post("/api/auth/register", json=body, headers=REMOTE).status_code == 403   # no admin exists yet
    assert TestClient(app).post("/api/auth/register", json={"name": "owner", "password": "secret-1"}).status_code == 200
    assert c.post("/api/auth/register", json={**body, "invite_code": "wrong"}, headers=REMOTE).status_code == 403
    r = c.post("/api/auth/register", json=body, headers=REMOTE)
    assert r.status_code == 200 and r.json()["is_admin"] is False


def test_repeated_wrong_passwords_lock_sign_in(tmp_path, monkeypatch):
    app = _fresh(tmp_path, monkeypatch, max_failed_logins=3)
    c = TestClient(app)
    c.post("/api/auth/register", json={"name": "owner", "password": "secret-1"})
    for _ in range(3):
        assert c.post("/api/auth/login", json={"name": "owner", "password": "wrong-one"}, headers=REMOTE).status_code == 401
    assert c.post("/api/auth/login", json={"name": "owner", "password": "secret-1"}, headers=REMOTE).status_code == 429
    assert c.post("/api/auth/login", json={"name": "owner", "password": "secret-1"}).status_code == 200   # at the desk


def test_sockets_refuse_people_who_are_not_signed_in(tmp_path, monkeypatch):
    import pytest
    from starlette.websockets import WebSocketDisconnect

    app = _fresh(tmp_path, monkeypatch)
    for path in ("/ws/avatar", "/ws/interview"):
        with pytest.raises(WebSocketDisconnect) as e, TestClient(app).websocket_connect(path) as ws:
            ws.receive_text()
        assert e.value.code == 1008
