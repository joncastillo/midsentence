"""Clips on a rented splat machine (clipsetup.py): off by default, set up once when switched on, ComfyUI started after."""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import pytest

from midsentence import clipsetup


@pytest.fixture
def machine(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    d = tmp_path / "machine"
    (d / "packs").mkdir(parents=True)
    (d / "tasks").mkdir()
    (d / "packs" / "manifest.json").write_text(json.dumps({"packs": [{"name": "comfy-env"}]}))
    monkeypatch.setenv("MS_MACHINE_DIR", str(d))
    monkeypatch.setattr(clipsetup, "COMFY", tmp_path / "ComfyUI")
    return d


def fake_setup(tmp_path: Path, machine: Path, code: int = 0, said: str = "") -> Path:
    """A stand-in for remote/clips_setup.sh: places a ComfyUI whose python only sleeps, then marks clips ready."""
    comfy = tmp_path / "ComfyUI"
    script = tmp_path / "setup.sh"
    lines = ["#!/bin/bash", f"mkdir -p {comfy}/.venv/bin {comfy}/models", f"touch {comfy}/main.py",
             f"printf '#!/bin/bash\\nsleep 30\\n' > {comfy}/.venv/bin/python", f"chmod +x {comfy}/.venv/bin/python"]
    lines += [f"touch {machine}/clips.ok"] if code == 0 else ([f"echo '{said}' > {machine}/clips_failed"] if said else []) + [f"exit {code}"]
    script.write_text("\n".join(lines) + "\n")
    return script


def wait_for(c: clipsetup.Clips, state: str) -> dict:
    for _ in range(100):
        s = c.state()
        if s["state"] == state:
            return s
        time.sleep(0.05)
    raise AssertionError(c.state())


pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="a rented machine is Linux (bash, start_new_session)")


def test_off_by_default_and_listed(machine: Path) -> None:
    c = clipsetup.Clips()
    assert c.state() == {"on": False, "available": True, "state": "off"}
    assert not c.making()


def test_switched_on_sets_up_then_starts_comfy_and_is_kept(machine: Path, tmp_path: Path) -> None:
    c = clipsetup.Clips()
    c.set(True, fake_setup(tmp_path, machine))
    wait_for(c, "ready")
    assert c.making()
    assert json.loads((machine / "clips.json").read_text()) == {"on": True}
    c.set(False, Path("unused"))
    assert c.state()["state"] == "off" and c.comfy is None
    again = clipsetup.Clips()   # a restart comes back switched off
    assert again.on is False


def test_failure_says_why(machine: Path, tmp_path: Path) -> None:
    c = clipsetup.Clips()
    c.set(True, fake_setup(tmp_path, machine, code=4, said="not enough disk: 40 GB free, 62 GB needed"))
    s = wait_for(c, "failed")
    assert s["detail"].startswith("not enough disk")
    c.close()


def test_without_the_pack_not_available(machine: Path) -> None:
    (machine / "packs" / "manifest.json").write_text(json.dumps({"packs": [{"name": "splat-env"}]}))
    assert clipsetup.Clips().state()["available"] is False
