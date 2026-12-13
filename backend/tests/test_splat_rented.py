"""Splat training on a rented machine (user, 2026-12-13): a project carried from the PC and back (splatsync.py), and what
the machine's card is for (machine_purpose.py, the companion's /purpose)."""
from __future__ import annotations

import io
import json
import tarfile
import time
from pathlib import Path

import pytest

from midsentence import machine_purpose, splatsync


def make_pc_project(root: Path) -> Path:
    """A project like her_v2 on the PC: an imported round 1 kept elsewhere (run_path, capture_path), a round 2 not trained
    yet that starts from round 1, clips with one not finished, a base splat outside the project, absolute Windows-like paths."""
    folder = root / "projects" / "her_v2"
    clips = folder / "clips"
    (clips / "peek").mkdir(parents=True)
    for cid in ("c01", "c02", "c03"):
        (clips / f"{cid}.mp4").write_bytes(b"video " + cid.encode())
        (clips / "peek" / f"{cid}.jpg").write_bytes(b"jpg")
    (clips / "shots.json").write_text(json.dumps({"shots": [{"id": "c01"}, {"id": "c02"}, {"id": "c03"}]}))
    (clips / "manifest.json").write_text(json.dumps({"clips": {"c01": {"status": "done"}, "c02": {"status": "done"}, "c03": {"status": "failed"}}}))
    (clips / "reference.png").write_bytes(b"png")
    (folder / "frames").mkdir()
    (folder / "frames" / "c01.jpg").write_bytes(b"first frame")
    base = root / "runs" / "her_v1_full" / "avatar.lsplat"
    base.parent.mkdir(parents=True)
    base.write_bytes(b"base splat")
    r1 = root / "runs" / "her_v2"
    r1.mkdir(parents=True)
    for name in splatsync.ROUND_FILES:
        (r1 / name).write_bytes(f"round1 {name}".encode())
    cap1 = root / "capture" / "her_v2"
    cap1.mkdir(parents=True)
    (cap1 / "frames.json").write_text("{}")
    (cap1 / "000001.png").write_bytes(b"x" * 100)   # the cut-out frames themselves never travel
    r2 = folder / "runs" / "round_2"
    r2.mkdir(parents=True)
    (r2 / "checkpoint.pt").write_bytes(b"halfway")
    data = {
        "name": "her_v2", "base": str(base), "run": True, "clips_dir": str(clips), "published": 1,
        "rounds": [
            {"n": 1, "key": "her_v2", "clips": "her_v2", "init": "base", "iters": 30000, "clip_ids": ["c01"], "opts": {}, "approved": True,
             "run_path": str(r1), "capture_path": str(cap1)},
            {"n": 2, "key": "33c45adabeda", "init": str(r1 / "final.pt"), "iters": 20000, "clip_ids": ["c01", "c02"],
             "opts": {"hair": "0.5,0.1", "full_frame": True, "mouth": 1}, "approved": False},
        ],
    }
    (folder / "project.json").write_text(json.dumps(data))
    return folder


def test_project_goes_to_the_machine_and_comes_back(tmp_path):
    pc = make_pc_project(tmp_path / "pc")
    bundle = tmp_path / "bundle.tar"
    info = splatsync.bundle(pc, bundle)
    assert info == {"clips": 2, "rounds": 2, "bytes": info["bytes"]}
    with tarfile.open(bundle) as t:
        names = set(t.getnames())
    assert {"clips/c01.mp4", "clips/c02.mp4", "clips/reference.png", "frames/c01.jpg", "base.lsplat", "runs/round_1/final.pt",
            "runs/round_1/avatar.lsplat", "capture/her_v2/frames.json", "runs/round_2/checkpoint.pt", "project.json"} <= names
    assert "clips/c03.mp4" not in names and not any(n.endswith(".png") and n.startswith("capture/") for n in names)

    machine = tmp_path / "machine" / "projects"
    machine.mkdir(parents=True)
    got = splatsync.receive(bundle, machine, "her_v2")
    assert got == {"rounds": 2, "run": True}
    there = machine / "her_v2"
    data = json.loads((there / "project.json").read_text())
    assert data["base"] == str(there / "base.lsplat") and Path(data["base"]).read_bytes() == b"base splat"
    assert "clips_dir" not in data and "published" not in data
    assert data["rounds"][1]["init"] == str(there / "runs" / "round_1" / "final.pt")
    assert "run_path" not in data["rounds"][0] and (there / "runs" / "round_1" / "final.pt").exists()
    assert [s["id"] for s in json.loads((there / "clips" / "shots.json").read_text())["shots"]] == ["c01", "c02"]

    # The machine trains round 2.
    r2 = there / "runs" / "round_2"
    for name in splatsync.ROUND_FILES:
        (r2 / name).write_bytes(f"round2 {name}".encode())
    cap2 = there / "capture" / "33c45adabeda"
    cap2.mkdir(parents=True)
    (cap2 / "frames.json").write_text("{}")
    (cap2 / "cutouts.jpg").write_bytes(b"sheet")

    results = tmp_path / "results.tar"
    assert splatsync.results(there, results)["trained"] == 2
    added = splatsync.merge(results, pc)
    assert added == {"added": [2]}   # round 1 the PC had already
    mine = json.loads((pc / "project.json").read_text())
    assert mine["rounds"][0]["run_path"] == str(tmp_path / "pc" / "runs" / "her_v2")   # the PC's own round untouched
    assert mine["rounds"][1]["init"] == str(tmp_path / "pc" / "runs" / "her_v2" / "final.pt")   # its own path for round 1
    assert (pc / "runs" / "round_2" / "avatar.lsplat").read_bytes() == b"round2 avatar.lsplat"
    assert (pc / "capture" / "33c45adabeda" / "cutouts.jpg").read_bytes() == b"sheet"
    assert (pc / "runs" / "round_2" / "checkpoint.pt").read_bytes() == b"halfway"   # nothing of the PC's removed
    assert splatsync.merge(results, pc) == {"added": []}   # a second time adds nothing


def test_machine_rounds_are_not_overwritten(tmp_path):
    pc = make_pc_project(tmp_path / "pc")
    machine = tmp_path / "m"
    machine.mkdir()
    splatsync.bundle(pc, tmp_path / "b.tar")
    splatsync.receive(tmp_path / "b.tar", machine, "her_v2")
    there = machine / "her_v2"
    data = json.loads((there / "project.json").read_text())
    data["rounds"].append({"n": 3, "key": "k3", "init": "base"})
    (there / "project.json").write_text(json.dumps(data))
    (there / "runs" / "round_3").mkdir(parents=True)
    for name in ("avatar.lsplat", "final.pt"):
        (there / "runs" / "round_3" / name).write_bytes(b"3")
    with pytest.raises(splatsync.Refused, match="round"):
        splatsync.receive(tmp_path / "b.tar", machine, "her_v2")
    assert (there / "runs" / "round_3" / "final.pt").exists()


def test_unsafe_members_and_names_are_refused(tmp_path):
    bad = tmp_path / "bad.tar"
    with tarfile.open(bad, "w") as t:
        for name in ("project.json", "../evil.txt"):
            info = tarfile.TarInfo(name)
            info.size = 2
            t.addfile(info, io.BytesIO(b"{}"))
    with pytest.raises(splatsync.Refused):
        splatsync.receive(bad, tmp_path, "x")
    assert not (tmp_path.parent / "evil.txt").exists()
    with pytest.raises(splatsync.Refused):
        splatsync.project_dir(tmp_path, "../x")


def test_purpose_state(tmp_path, monkeypatch):
    monkeypatch.setenv("MS_MACHINE_DIR", str(tmp_path))
    assert machine_purpose.clean({"purpose": "nonsense", "face": False}) == {"purpose": "interview", "face": False, "duplex": True}
    p = machine_purpose.Purpose("studio")
    assert p.state["purpose"] == "studio" and not p.wants_face and not p.wants_duplex
    p.state = machine_purpose.clean({"purpose": "interview", "duplex": False})
    p.save()
    again = machine_purpose.Purpose("studio")   # the file wins over the start-up value
    assert again.state == {"purpose": "interview", "face": True, "duplex": False} and again.wants_face and not again.wants_duplex
    (tmp_path / "packs").mkdir()
    (tmp_path / "packs" / "manifest.json").write_text(json.dumps({"packs": [{"name": "splat-env"}, {"name": "splat-files"}]}))
    assert again.splat_listed()
    assert again.setup_state()["state"] in ("not unpacked", "ready")


def test_rented_companion_switches_purpose(tmp_path, monkeypatch):
    """A rented companion started for splat training: no face, ready at once, /purpose switches and refuses while training."""
    from fastapi.testclient import TestClient

    from midsentence import companion
    from midsentence.practice import tts

    monkeypatch.setenv("MS_MACHINE_DIR", str(tmp_path))
    monkeypatch.setenv("MS_DUPLEX_DIR", str(tmp_path / "duplex"))
    monkeypatch.setenv("MS_PURPOSE", "studio")
    monkeypatch.setattr(machine_purpose.Purpose, "prepare_splat", lambda self, script: None)
    monkeypatch.setattr(machine_purpose, "gpu_memory", lambda: {"total_gb": 32.0, "used_gb": 1.0, "free_gb": 31.0})
    monkeypatch.setattr(tts, "synthesise", lambda *a, **k: (b"\0\0" * 240, 24000))
    started = []
    stage = tmp_path / "stage"
    app = companion.create_app("sonnet", port=8798, tunnel_port=None, site="http://127.0.0.1:9", replies="none", rented=True, stage_file=stage)
    origin = {"origin": "https://midsentence.joncastillo.dev"}
    with TestClient(app) as client:
        monkeypatch.setattr(app.state.neural, "start_worker", lambda: started.append(1))
        for _ in range(40):
            if stage.exists() and stage.read_text() == "ready":
                break
            time.sleep(0.1)
        assert stage.read_text() == "ready" and not started   # Studio: no face, ready at once
        h = client.get("/health", headers=origin).json()
        assert h["face"] is None and h["purpose"]["purpose"] == "studio" and h["purpose"]["gpu"]["free_gb"] == 31.0
        assert client.post("/face/start", headers=origin).status_code == 409
        got = client.post("/purpose", json={"purpose": "interview", "duplex": False}, headers=origin).json()
        assert got["purpose"] == "interview" and got["duplex"] is False and started == [1]
        assert client.post("/purpose", json={"purpose": "studio"}, headers=origin).json()["purpose"] == "studio"
        # Training runs there: switching back to Interview asks first (409), then pauses it with force.
        studio = app.state.studio
        studio.state["busy"] = ["her_v2", "train"]
        monkeypatch.setattr(studio, "pause_all", lambda: ["her_v2 (train)"])
        refused = client.post("/purpose", json={"purpose": "interview"}, headers=origin)
        assert refused.status_code == 409 and refused.json()["training"] == "her_v2 (train)"
        assert client.post("/update", json={}, headers=origin).status_code == 409   # updating would stop it too
        done = client.post("/purpose", json={"purpose": "interview", "force": True}, headers=origin).json()
        assert done["purpose"] == "interview" and "splat training paused: her_v2 (train)" in done["freed"]
        assert json.loads((tmp_path / "purpose.json").read_text())["purpose"] == "interview"
