"""Clips on a rented splat machine (user, 2026-12-14: "download h3 on demand like with a checkbox if the user will perform
clip gen"; "reuse whats already in r2 like h3 model").

Off by default: a Studio machine only cuts out and trains, and clips are made on the PC. Switched on from the page
(Interviewer > Generate, "Make clips on this machine"), remote/clips_setup.sh unpacks ComfyUI (boot pack comfy-env) and
fetches MiniMax H3's files through the site (kinetic-models, read only, and the turbo LoRA from midsentence-boot; about
50 GB), once. Then this module starts ComfyUI on 127.0.0.1:8188 and tells the caller that Splat Studio may make clips
(portraits are still drawn on the PC). Switched off, ComfyUI stops and Studio is back to training only; the files stay,
so switching on again is quick. The switch is kept in $DIR/clips.json, so a restart comes back the same.
"""
from __future__ import annotations

import json
import logging
import os
import subprocess
import threading
from pathlib import Path
from typing import Any

from . import tied
from .machine_purpose import machine_dir

log = logging.getLogger("midsentence.clips")

COMFY = Path(os.environ.get("MS_COMFY_DIR", "/root/ComfyUI"))
PORT = 8188


class Clips:
    def __init__(self) -> None:
        self.file = machine_dir() / "clips.json"
        try:
            self.on = bool(json.loads(self.file.read_text()).get("on"))
        except (OSError, ValueError, AttributeError):
            self.on = False
        self.lock = threading.Lock()
        self.setup_proc: subprocess.Popen[bytes] | None = None
        self.comfy: subprocess.Popen[bytes] | None = None
        self.failed = ""

    # ---- what is here
    def listed(self) -> bool:
        """Whether the site's bucket has ComfyUI's pack, i.e. whether this machine can make clips at all."""
        try:
            names = {p["name"] for p in json.loads((machine_dir() / "packs" / "manifest.json").read_text()).get("packs", [])}
        except (OSError, ValueError, KeyError, TypeError):
            return False
        return "comfy-env" in names

    def ready(self) -> bool:
        return (machine_dir() / "clips.ok").exists() and (COMFY / "main.py").exists() and (COMFY / ".venv" / "bin" / "python").exists()

    def setting_up(self) -> bool:
        return self.setup_proc is not None and self.setup_proc.poll() is None

    def making(self) -> bool:
        """Whether Splat Studio may make clips now: switched on, set up, ComfyUI started."""
        return self.on and self.ready() and self.comfy is not None and self.comfy.poll() is None

    def state(self) -> dict[str, Any]:
        out: dict[str, Any] = {"on": self.on, "available": self.listed()}
        if not self.on:
            out["state"] = "off"
        elif self.making():
            out["state"] = "ready"
        elif self.setting_up():
            out["state"] = "setting up"
            out["detail"] = self._progress()
        elif self.failed:
            out["state"], out["detail"] = "failed", self.failed
        elif self.ready():
            out["state"] = "starting"
        else:
            out["state"] = "waiting"
        return out

    def _progress(self) -> str:
        """What the set-up is doing, with how much of H3 has arrived (the parts being fetched count)."""
        said = []
        for f in sorted((machine_dir() / "tasks").glob("clips_*")):
            try:
                said.append(f.read_text().strip())
            except OSError:
                pass
        try:
            total = int((machine_dir() / "clips_total").read_text().strip())
            done = sum(p.stat().st_size for p in (COMFY / "models").rglob("*") if p.is_file())
            said.append(f"MiniMax H3: {done / 1e9:.1f} of {total / 1e9:.1f} GB")
        except (OSError, ValueError):
            pass
        return "; ".join(s for s in said if s) or "setting up ComfyUI and MiniMax H3"

    # ---- the switch
    def set(self, on: bool, script: Path) -> None:
        with self.lock:
            self.on = on
            try:
                self.file.write_text(json.dumps({"on": on}))
            except OSError:
                pass
        if on:
            self.prepare(script)
        else:
            self.stop_comfy()

    def prepare(self, script: Path) -> None:
        """Sets up ComfyUI and H3 when they are not here yet (once; a second call while it runs does nothing), then starts
        ComfyUI. remote/clips_setup.sh holds a lock and skips what is already in place."""
        with self.lock:
            if not self.on:
                return
            if self.ready():
                self.start_comfy()
                return
            if self.setting_up():
                return
            if not script.exists():
                self.failed = "the set-up script is missing"
                return
            self.failed = ""
            with open(machine_dir() / "clips_setup.log", "ab") as out:   # the child keeps its own copy
                self.setup_proc = subprocess.Popen(["bash", str(script)], stdout=out, stderr=subprocess.STDOUT,
                                                   stdin=subprocess.DEVNULL, start_new_session=True)
            log.info("clips: setting up ComfyUI and MiniMax H3")
        threading.Thread(target=self._watch_setup, daemon=True).start()

    def _watch_setup(self) -> None:
        p = self.setup_proc
        if p is None:
            return
        code = p.wait()
        if code == 0 and self.ready():
            with self.lock:
                if self.on:
                    self.start_comfy()
            return
        try:
            said = (machine_dir() / "clips_failed").read_text().strip()
        except OSError:
            said = ""
        self.failed = said or ("the site's bucket has no ComfyUI pack" if code == 3 else "the set-up stopped (clips_setup.log)")
        log.warning("clips: set-up ended with %s", code)

    # ---- ComfyUI
    def start_comfy(self) -> None:
        """Called with the lock held."""
        if self.comfy is not None and self.comfy.poll() is None:
            return
        with open(machine_dir() / "comfyui.log", "ab") as out:   # the child keeps its own copy
            self.comfy = tied.spawn([str(COMFY / ".venv" / "bin" / "python"), "main.py", "--listen", "127.0.0.1", "--port", str(PORT)],
                                    cwd=str(COMFY), stdout=out, stderr=out, stdin=None)
        log.info("clips: started ComfyUI (pid %s)", self.comfy.pid)

    def stop_comfy(self) -> None:
        with self.lock:
            if self.comfy is not None and self.comfy.poll() is None:
                tied.stop(self.comfy)
            self.comfy = None

    def close(self) -> None:
        self.stop_comfy()
