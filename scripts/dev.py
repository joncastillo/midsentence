"""Start the backend and the frontend together (cross-platform). Ctrl+C stops both.

    uv run --project backend python scripts/dev.py      (or: make dev)
"""

from __future__ import annotations

import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]


def kill_tree(p: subprocess.Popen) -> None:
    if p.poll() is not None:
        return
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/PID", str(p.pid), "/T", "/F"], capture_output=True)
    else:
        p.send_signal(signal.SIGTERM)


def main() -> int:
    server = yaml.safe_load((ROOT / "config" / "default.yaml").read_text(encoding="utf-8"))["server"]
    local = ROOT / "config" / "local.yaml"
    if local.exists():
        server.update((yaml.safe_load(local.read_text(encoding="utf-8")) or {}).get("server", {}))

    pnpm = shutil.which("pnpm") or shutil.which("npm")
    if not pnpm:
        print("pnpm (or npm) not found on PATH", file=sys.stderr)
        return 1

    procs = [
        subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "midsentence.main:app", "--host", server["host"],
             "--port", str(server["port"]), "--reload", "--reload-dir", "midsentence"],
            cwd=ROOT / "backend",
        ),
        subprocess.Popen(
            [pnpm, "run", "dev", "--port", str(server["frontend_port"]), "--strictPort"],
            cwd=ROOT / "frontend",
            env={**__import__("os").environ, "MIDSENTENCE_BACKEND": f"http://{server['host']}:{server['port']}"},
        ),
    ]
    print(f"\n  backend  http://{server['host']}:{server['port']}/api/health")
    print(f"  frontend http://localhost:{server['frontend_port']}\n")
    try:
        while all(p.poll() is None for p in procs):
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        for p in procs:
            kill_tree(p)
    return 0


if __name__ == "__main__":
    sys.exit(main())
