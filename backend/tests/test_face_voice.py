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
    monkeypatch.setattr(companion.clonevoice, "make", lambda folder, voice_id, audio=None: folder)   # no Fish download here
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
    # The built-in Indian interviewer is put in the history at start, with its own voice (portrait.BUILT_IN).
    assert {m["id"]: m["voice"] for m in h["made"]} == {a: "Voice of A", b: None, "07d7b2a7c417": "indian Lady Voice"}
    post("/face/delete", {"id": a})
    assert not (made / f"{a}.voice.json").exists()


def test_speak_uses_the_cloned_voice(tmp_path, monkeypatch):
    """`make text` speaks with Kokoro and a pack cloned from the chosen Fish voice (user, 2026-12-12), else as Emma."""
    import io
    import wave

    import numpy as np

    cfg = load_config()
    cfg.avatar.portrait = str(tmp_path / "portrait.png")
    monkeypatch.setattr(companion, "load_config", lambda: cfg)
    (tmp_path / "portrait.png").write_bytes(b"default")
    asked = []

    def fake_make(folder, voice_id, audio=None):
        asked.append(voice_id)
        folder.mkdir(parents=True, exist_ok=True)
        np.save(companion.clonevoice.pack_path(folder, voice_id), np.full((510, 1, 256), 0.5, dtype=np.float32))
        return folder

    spoken = []

    def fake_tts(text, folder, voice, speed=1.0):
        spoken.append(voice if isinstance(voice, str) else "pack")
        return b"\x00\x00" * 2400, 24000

    monkeypatch.setattr(companion.clonevoice, "make", fake_make)
    monkeypatch.setattr(companion.tts, "synthesise", fake_tts)
    (tmp_path / "voice.json").write_text('{"id": "' + "c" * 32 + '", "title": "Chosen"}')
    app = companion.create_app("sonnet", text_only=True)
    c = TestClient(app, headers=ORIGIN)
    for _ in range(50):   # the clone is made in the background at start
        if c.get("/health").json()["voice"].get("cloned"):
            break
        import time
        time.sleep(0.05)
    assert asked == ["c" * 32]
    assert c.get("/health").json()["voice"] == {"name": "Chosen", "cloned": True}
    r = c.post("/speak", json={"text": "Tell me about yourself."})
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    with wave.open(io.BytesIO(r.content)) as w:
        assert (w.getframerate(), w.getnframes()) == (24000, 2400)
    assert spoken == ["pack"]
    (tmp_path / "voice.json").unlink()   # no voice chosen: the built-in one
    assert c.get("/health").json()["voice"] == {"name": "Emma", "cloned": False}
    c.post("/speak", json={"text": "Hello."})
    assert spoken[-1] == cfg.practice.tts_voice
    assert c.post("/speak", json={"text": ""}).status_code == 422
