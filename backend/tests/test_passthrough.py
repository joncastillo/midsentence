"""make passthrough (user, 2026-12-22): Claude Code and Codex only, no model runs on this computer."""
import pytest
from fastapi.testclient import TestClient

from midsentence import companion

ORIGIN = {"Origin": "https://midsentence.joncastillo.dev"}


def test_passthrough_writes_and_runs_no_model(monkeypatch, tmp_path):
    def never(*_a, **_k):
        raise AssertionError("no model may run in passthrough")

    monkeypatch.setattr(companion.shutil, "which", lambda name: name if name == "claude" else None)
    monkeypatch.setattr(companion.fishvoice, "chosen", lambda _f: {"id": "c" * 32, "title": "Chosen"})
    monkeypatch.setattr(companion.clonevoice, "make", never)
    monkeypatch.setattr(companion.tts, "synthesise", never)
    monkeypatch.setattr(companion.job_open, "models", never)
    monkeypatch.setattr(companion.portrait, "release", never)
    monkeypatch.setattr(companion.splatmaker.Studio, "watch", never)
    with TestClient(companion.create_app("sonnet", passthrough=True), headers=ORIGIN) as c:
        monkeypatch.setattr(companion.bridge, "answer_once", lambda *_a: "written")
        h = c.get("/health").json()
        assert h["replies"] == "claude" and h["model"] and h["face"] is None and h["voice"] is None and h["splat"] is None
        assert c.post("/ask", json={"instructions": "x", "prompt": "y", "model": "sonnet"}).json() == {"reply": "written"}
        assert c.post("/transcribe", content=b"0" * 5000).status_code == 409
        assert c.post("/speak", json={"text": "Hello."}).status_code == 409
        assert c.post("/face/start").status_code == 409
        assert c.get("/splat/api/settings").status_code == 409
        assert c.post("/prepare").json() == {"freed": [], "still": []}
        assert c.get("/jobsearch/profiles").json()["open_models"] == []
        assert c.post("/jobsearch/scan", json={"scan_model": "ollama:qwen3:14b"}).status_code == 409


def test_passthrough_needs_a_writer(monkeypatch):
    monkeypatch.setattr("sys.argv", ["companion", "--passthrough", "--replies", "none"])
    with pytest.raises(SystemExit):
        companion.main()
