"""SSH to the rented instance with a dedicated key. Key-only auth, host keys pinned per app in data/keys."""

from __future__ import annotations

import asyncio
import os
import subprocess
import sys
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Protocol


class Remote(Protocol):
    async def run(self, cmd: str, timeout: float = 30) -> tuple[int, str]: ...
    def stream(self, cmd: str) -> AsyncIterator[str]: ...
    async def upload(self, local: Path, remote_dir: str) -> None: ...


def ensure_keypair(keys_dir: Path) -> tuple[Path, str]:
    """Create data/keys/midsentence_ed25519 once. Returns (private key path, public key text)."""
    keys_dir.mkdir(parents=True, exist_ok=True)
    key = keys_dir / "midsentence_ed25519"
    if not key.exists():
        subprocess.run(["ssh-keygen", "-t", "ed25519", "-N", "", "-C", "midsentence-app", "-f", str(key)],
                       check=True, capture_output=True)
        if sys.platform == "win32":
            # OpenSSH refuses keys readable by other principals; drives other than C: often inherit broad ACLs.
            user = os.environ.get("USERNAME", "")
            subprocess.run(["icacls", str(key), "/inheritance:r", "/grant:r", f"{user}:F"], check=True, capture_output=True)
    return key, key.with_suffix(".pub").read_text(encoding="utf-8").strip()


class SshRemote:
    def __init__(self, host: str, port: int, key: Path):
        self.host, self.port, self.key = host, port, key
        self._base = [
            "-i", str(key), "-o", "BatchMode=yes", "-o", "PasswordAuthentication=no", "-o", "IdentitiesOnly=yes",
            "-o", "StrictHostKeyChecking=accept-new", "-o", f"UserKnownHostsFile={key.parent / 'known_hosts'}",
            "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "LogLevel=ERROR",
        ]

    def _ssh(self, cmd: str) -> list[str]:
        return ["ssh", *self._base, "-p", str(self.port), f"root@{self.host}", cmd]

    async def run(self, cmd: str, timeout: float = 30) -> tuple[int, str]:
        p = await asyncio.create_subprocess_exec(*self._ssh(cmd), stdout=asyncio.subprocess.PIPE,
                                                 stderr=asyncio.subprocess.STDOUT, stdin=asyncio.subprocess.DEVNULL)
        try:
            out, _ = await asyncio.wait_for(p.communicate(), timeout)
        except asyncio.TimeoutError:
            p.kill()
            return 124, "timeout"
        return p.returncode or 0, out.decode(errors="replace")

    async def stream(self, cmd: str) -> AsyncIterator[str]:
        p = await asyncio.create_subprocess_exec(*self._ssh(cmd), stdout=asyncio.subprocess.PIPE,
                                                 stderr=asyncio.subprocess.STDOUT, stdin=asyncio.subprocess.DEVNULL)
        try:
            assert p.stdout
            async for line in p.stdout:
                yield line.decode(errors="replace").rstrip()
        finally:
            if p.returncode is None:
                p.kill()

    async def upload(self, local: Path, remote_dir: str) -> None:
        await self.run(f"mkdir -p {remote_dir}")
        files = [str(f) for f in sorted(local.iterdir()) if f.is_file() and f.name != ".gitkeep"]
        p = await asyncio.create_subprocess_exec("scp", *self._base, "-P", str(self.port), *files,
                                                 f"root@{self.host}:{remote_dir}/", stdout=asyncio.subprocess.PIPE,
                                                 stderr=asyncio.subprocess.STDOUT)
        out, _ = await asyncio.wait_for(p.communicate(), 120)
        if p.returncode:
            raise RuntimeError(f"scp failed: {out.decode(errors='replace')[:300]}")
