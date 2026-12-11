"""Each face keeps its own voice: choosing a voice ties it to the face in use, and using a face brings its voice back."""
from types import SimpleNamespace

from fastapi.testclient import TestClient

from midsentence import companion
from midsentence.config import load_config

ORIGIN = {"Origin": "http://localhost:5173"}


def test_a_face_brings_its_voice(tmp_path, monkeypatch):
    cfg = load_config()
    cfg.avatar.portrait = str(tmp_path / "portrait.png")
    monkeypatch.setattr(companion, "load_config", lambda: cfg)
    (tmp_path / "portrait.png").write_bytes(b"default")
    made = tmp_path / "candidates"
    made.mkdir()
    a, b = "a" * 12, "b" * 12
    (made / f"{a}.png").write_bytes(b"face a")
    (made / f"{b}.png").write_bytes(b"face b")
    app = companion.create_app("sonnet", replies="none")
    app.state.neural = SimpleNamespace(stop_worker=lambda: None)   # her face worker is made when the companion starts
    c = TestClient(app, headers=ORIGIN)

    def post(path, body):
        r = c.post(path, json=body)
        assert r.status_code == 200, r.text
        return r.json()

    def voice():
        v = c.get("/voice").json()["chosen"]
        return v["title"] if v else None

    post("/voice/use", {"id": "1" * 32, "title": "Default's voice"})     # the built-in face is in use
    post("/face/use", {"id": a})
    assert voice() is None                                               # a face nobody chose a voice for: the built-in one
    post("/voice/use", {"id": "2" * 32, "title": "Voice of A"})
    post("/face/use", {"id": b})
    assert voice() is None
    post("/face/use", {"id": a})
    assert voice() == "Voice of A"
    post("/face/original", {})
    assert voice() == "Default's voice"
    h = c.get("/face/history").json()
    assert h["default_voice"] == "Default's voice"
    assert {m["id"]: m["voice"] for m in h["made"]} == {a: "Voice of A", b: None}
    post("/face/delete", {"id": a})
    assert not (made / f"{a}.voice.json").exists()
