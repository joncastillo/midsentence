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
