"""What a rented machine's graphics card is used for (user, 2026-12-13: "enable/disable face/voice in the gpu. disabling
frees it for other things ... assign gpu for training splat ... or face and duplex voice").

Two purposes, switchable at any time from the rented GPU's details on the site:
  interview  the moving face, the live (full-duplex) voice and Kokoro, as every rental did before; the face and the live
             voice can each be switched off, which unloads it from the card at once.
  studio     splat training (Splat Studio, its environment unpacked from the site's bucket the first time).

The site keeps the purpose in the rental's details and tells the machine at every registration; the machine keeps it in
$DIR/purpose.json so a restart of the companion comes back the same. This module holds the state, the card's memory and
the splat set-up; companion.py does the loading and unloading.
"""
from __future__ import annotations

import json
import logging
import os
import subprocess
import threading
import time
from pathlib import Path
from typing import Any

log = logging.getLogger("midsentence.purpose")

PURPOSES = ("interview", "studio")
SPLAT_PACKS = ("splat-env", "splat-files")
SPLAT_ROOT = Path(os.environ.get("MS_SPLAT_ROOT", "/root/splat_poc"))
STUDIO_SCRIPT = SPLAT_ROOT / "src" / "clipgen" / "splat_studio.py"
STUDIO_PYTHON = SPLAT_ROOT / "src" / "likeness-splat" / "trainer" / ".venv" / "bin" / "python"


def machine_dir() -> Path:
    return Path(os.environ.get("MS_MACHINE_DIR", "/root/midsentence"))


def clean(state: Any, default: str = "interview") -> dict[str, Any]:
    """A purpose as the site or the file gives it, made safe: unknown values fall back."""
    s = state if isinstance(state, dict) else {}
    purpose = s.get("purpose") if s.get("purpose") in PURPOSES else (default if default in PURPOSES else "interview")
    return {"purpose": purpose, "face": s.get("face") is not False, "duplex": s.get("duplex") is not False}


def gpu_memory() -> dict[str, float] | None:
    """The card's memory in GB: total, in use, free. None without nvidia-smi."""
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.total,memory.used,memory.free", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=10).stdout
        total, used, free = (float(x) / 1024 for x in out.splitlines()[0].split(","))
        return {"total_gb": round(total, 1), "used_gb": round(used, 1), "free_gb": round(free, 1)}
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        return None


class Purpose:
    def __init__(self, initial: str = "interview"):
        self.file = machine_dir() / "purpose.json"
        try:
            saved = json.loads(self.file.read_text())
        except (OSError, ValueError):
            saved = None
        self.state = clean(saved, initial)
        self.lock = threading.Lock()
        self.setup_proc: subprocess.Popen | None = None
        self.setup_failed = ""
        self._gpu: tuple[float, dict[str, float] | None] = (0.0, None)

    def save(self) -> None:
        try:
            self.file.parent.mkdir(parents=True, exist_ok=True)
            self.file.write_text(json.dumps(self.state))
        except OSError:
            log.warning("purpose: could not keep %s", self.file)

    @property
    def wants_face(self) -> bool:
        return self.state["purpose"] == "interview" and self.state["face"]

    @property
    def wants_duplex(self) -> bool:
        return self.state["purpose"] == "interview" and self.state["duplex"]

    def gpu(self) -> dict[str, float] | None:
        at, value = self._gpu
        if time.monotonic() - at > 4:
            self._gpu = (time.monotonic(), gpu_memory())
        return self._gpu[1]

    # ---- splat training's own files (remote/splat_setup.sh unpacks them from the site's bucket)
    def splat_listed(self) -> bool:
        """Whether the site's bucket has the splat packs, i.e. whether this machine can train at all."""
        try:
            names = {p["name"] for p in json.loads((machine_dir() / "packs" / "manifest.json").read_text()).get("packs", [])}
        except (OSError, ValueError, KeyError, TypeError):
            return STUDIO_SCRIPT.exists()
        return all(n in names for n in SPLAT_PACKS) or STUDIO_SCRIPT.exists()

    def splat_ready(self) -> bool:
        return STUDIO_SCRIPT.exists() and STUDIO_PYTHON.exists() and all((machine_dir() / "packs" / f"{n}.ok").exists() for n in SPLAT_PACKS)

    def setup_state(self) -> dict[str, Any]:
        if self.splat_ready():
            return {"state": "ready"}
        if self.setup_proc is not None and self.setup_proc.poll() is None:
            said = []
            for n in SPLAT_PACKS:
                try:
                    said.append((machine_dir() / "tasks" / f"pack_{n}").read_text().strip())
                except OSError:
                    pass
            return {"state": "unpacking", "detail": "; ".join(s for s in said if s) or "unpacking splat training"}
        if self.setup_failed:
            return {"state": "failed", "detail": self.setup_failed}
        return {"state": "not unpacked" if self.splat_listed() else "unavailable"}

    def prepare_splat(self, script: Path) -> None:
        """Unpacks splat training's environment and files when they are not here yet (once; a second call while it runs
        does nothing). remote/splat_setup.sh holds a lock, so a run companion.sh started is waited for, not repeated."""
        with self.lock:
            if self.splat_ready() or (self.setup_proc is not None and self.setup_proc.poll() is None):
                return
            if not script.exists():
                self.setup_failed = "the set-up script is missing"
                return
            self.setup_failed = ""
            out = open(machine_dir() / "splat_setup.log", "ab")
            self.setup_proc = subprocess.Popen(["bash", str(script)], stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                               start_new_session=True)
            log.info("purpose: unpacking splat training")
        threading.Thread(target=self._watch_setup, daemon=True).start()

    def _watch_setup(self) -> None:
        p = self.setup_proc
        if p is None:
            return
        code = p.wait()
        if code != 0 and not self.splat_ready():
            self.setup_failed = "the splat packs could not be unpacked (splat_setup.log)" if code != 3 else "the site's bucket has no splat packs"
            log.warning("purpose: splat set-up ended with %s", code)
