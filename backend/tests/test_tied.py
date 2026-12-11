"""A tied child and everything it starts end with `stop`, and on Windows with the program that started it
(user, 2026-12-12: a face worker outlived its companion)."""

from __future__ import annotations

import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from midsentence import tied

BACKEND = Path(__file__).resolve().parents[1]
# A child that starts a grandchild, prints its pid and waits: like the venv's python.exe launcher and the real worker.
TREE = ("import subprocess, sys, time; "
        "p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)']); "
        "print(p.pid, flush=True); time.sleep(120)")


def alive(pid: int) -> bool:
    if sys.platform == "win32":
        import ctypes
        k32 = ctypes.WinDLL("kernel32")
        k32.OpenProcess.restype = ctypes.c_void_p
        h = k32.OpenProcess(0x00100000 | 0x1000, False, pid)   # SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        try:
            return k32.WaitForSingleObject(ctypes.c_void_p(h), 0) == 0x102   # WAIT_TIMEOUT: still running
        finally:
            k32.CloseHandle(ctypes.c_void_p(h))
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    try:   # a zombie waiting for its parent counts as gone
        return Path(f"/proc/{pid}/stat").read_text().split()[2] != "Z"
    except OSError:
        return True


def gone_within(pid: int, seconds: float = 10) -> bool:
    end = time.time() + seconds
    while time.time() < end:
        if not alive(pid):
            return True
        time.sleep(0.2)
    return False


def test_stop_ends_the_whole_tree() -> None:
    proc = tied.spawn([sys.executable, "-c", TREE], stdout=subprocess.PIPE, stdin=subprocess.DEVNULL, text=True)
    assert proc.stdout
    grandchild = int(proc.stdout.readline())
    assert alive(grandchild)
    tied.stop(proc)
    assert proc.poll() is not None
    assert gone_within(grandchild)


@pytest.mark.skipif(sys.platform != "win32", reason="only Windows ties a child to its parent's life")
def test_children_end_when_their_owner_is_killed() -> None:
    owner_code = ("import subprocess, sys, time; from midsentence import tied; "
                  f"p = tied.spawn([sys.executable, '-c', {TREE!r}], stdout=subprocess.PIPE, stdin=subprocess.DEVNULL, text=True); "
                  "print(p.pid, p.stdout.readline().strip(), flush=True); time.sleep(120)")
    owner = subprocess.Popen([sys.executable, "-c", owner_code], stdout=subprocess.PIPE, text=True, cwd=BACKEND)
    assert owner.stdout
    child, grandchild = (int(x) for x in owner.stdout.readline().split())
    assert alive(child) and alive(grandchild)
    owner.kill()   # no clean-up runs: as when a companion's window is closed
    owner.wait(10)
    assert gone_within(child)
    assert gone_within(grandchild)
