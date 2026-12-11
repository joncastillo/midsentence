"""Child programs that cannot outlive the program that started them (user, 2026-12-12: a face worker kept 6 GB of the
graphics card for hours after its companion had died, and stopping it ended only the venv's launcher, not the Python
doing the work).

On Windows each child is started suspended, put in a job object of its own that kills everything in it when its last
handle closes, then resumed. This process holds that handle, so when it ends for any reason (Ctrl+C, a closed window,
a crash, Task Manager), Windows ends the child and everything the child started. `stop` ends the whole job at once.
Elsewhere the child leads a session of its own and `stop` ends that process group; a child there does not die with
a parent that is killed outright (a rented machine is destroyed by the site instead).
"""

from __future__ import annotations

import logging
import os
import signal
import subprocess
import sys
from typing import Any

log = logging.getLogger("midsentence.tied")

if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    _k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _ntdll = ctypes.WinDLL("ntdll")

    class _Basic(ctypes.Structure):
        _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                    ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                    ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                    ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD)]

    class _Io(ctypes.Structure):
        _fields_ = [(n, ctypes.c_uint64) for n in ("ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                                                   "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

    class _Extended(ctypes.Structure):
        _fields_ = [("BasicLimitInformation", _Basic), ("IoInfo", _Io), ("ProcessMemoryLimit", ctypes.c_size_t),
                    ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                    ("PeakJobMemoryUsed", ctypes.c_size_t)]

    _k32.CreateJobObjectW.restype = wintypes.HANDLE
    _k32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    _k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
    _k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    _k32.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
    _k32.CloseHandle.argtypes = [wintypes.HANDLE]
    _ntdll.NtResumeProcess.argtypes = [wintypes.HANDLE]

    _KILL_ON_JOB_CLOSE = 0x2000
    _EXTENDED_LIMITS = 9
    _CREATE_SUSPENDED = 0x4

    def _new_job() -> int | None:
        job = _k32.CreateJobObjectW(None, None)
        if not job:
            return None
        info = _Extended()
        info.BasicLimitInformation.LimitFlags = _KILL_ON_JOB_CLOSE
        if not _k32.SetInformationJobObject(job, _EXTENDED_LIMITS, ctypes.byref(info), ctypes.sizeof(info)):
            _k32.CloseHandle(job)
            return None
        return job


_jobs: dict[int, int] = {}   # child pid -> its job handle (Windows)


def spawn(args: Any, **kwargs: Any) -> subprocess.Popen:
    """subprocess.Popen, tied to this process (see the module's notes). Stop it with `stop`."""
    if sys.platform != "win32":
        return subprocess.Popen(args, start_new_session=True, **kwargs)
    job = _new_job()
    flags = kwargs.pop("creationflags", 0)
    proc = subprocess.Popen(args, creationflags=flags | (_CREATE_SUSPENDED if job else 0), **kwargs)
    if job:
        handle = int(proc._handle)  # type: ignore[attr-defined]
        if _k32.AssignProcessToJobObject(job, handle):
            _jobs[proc.pid] = job
        else:
            log.warning("could not tie pid %s to this process (error %s); it is stopped by its tree instead",
                        proc.pid, ctypes.get_last_error())
            _k32.CloseHandle(job)
        _ntdll.NtResumeProcess(handle)
    return proc


def stop(proc: subprocess.Popen | None, timeout: float = 15) -> None:
    """Ends the child and everything it started."""
    if proc is None:
        return
    if sys.platform == "win32":
        job = _jobs.pop(proc.pid, None)
        if job:
            _k32.TerminateJobObject(job, 1)
            _k32.CloseHandle(job)
        elif proc.poll() is None:
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, check=False)
    else:
        try:   # the whole group, even when its leader has already gone
            os.killpg(proc.pid, signal.SIGTERM)
        except OSError:
            if proc.poll() is None:
                proc.terminate()
    try:
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        if sys.platform != "win32":
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                pass
        proc.kill()
        proc.wait(timeout=5)
