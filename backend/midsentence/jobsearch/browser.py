"""MidSentence's own Chrome profiles (user, 2026-12-15: selectable). Chrome refuses automation of the everyday profile
folder, so each profile here is a separate folder under data/chrome-profiles/<name>, signed in once by the member
(LinkedIn, SEEK, Google) in a visible window, then reused by scans. One browser per profile at a time."""
from __future__ import annotations

import re
import threading
from pathlib import Path
from typing import Any

from ..config import REPO_ROOT

PROFILES = REPO_ROOT / "data" / "chrome-profiles"
NAME = re.compile(r"^[A-Za-z0-9 _-]{1,40}$")
SIGN_IN_PAGES = ["https://www.linkedin.com/login", "https://www.seek.com.au/oauth/login", "https://accounts.google.com/"]
_locks: dict[str, threading.Lock] = {}


def profiles() -> list[str]:
    return sorted(p.name for p in PROFILES.iterdir() if p.is_dir()) if PROFILES.is_dir() else []


def chrome_profiles() -> list[dict[str, str]]:
    """The person's own Chrome profiles (name and sign-in address, from Chrome's Local State), for "Use my Chrome"."""
    import json
    import os

    path = Path(os.environ.get("LOCALAPPDATA", "")) / "Google" / "Chrome" / "User Data" / "Local State"
    try:
        info = json.loads(path.read_text(encoding="utf-8"))["profile"]["info_cache"]
    except (OSError, ValueError, KeyError):
        return []
    ext = path.parent / "{dir}" / "Extensions" / "fcoeoabgfenejglbffodgkkbkcdhcgfn"  # the Claude in Chrome extension
    return sorted(({"dir": k, "name": str(v.get("name") or k), "email": str(v.get("user_name") or ""),
                    "claude": Path(str(ext).replace("{dir}", k)).is_dir()} for k, v in info.items()),
                  key=lambda p: (p["dir"] != "Default", p["name"].lower(), p["dir"]))


def open_chrome_profile(profile_dir: str) -> bool:
    """Opens a window of the person's everyday Chrome in that profile (a normal start, no automation), so the Claude in
    Chrome extension installed there can be driven. Only a profile Chrome itself lists."""
    import shutil
    import subprocess

    if profile_dir not in {p["dir"] for p in chrome_profiles()}:
        return False
    exe = shutil.which("chrome") or next((p for p in (r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                                                       r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe") if Path(p).is_file()), "")
    if not exe:
        return False
    subprocess.Popen([exe, f"--profile-directory={profile_dir}"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return True


def folder(name: str) -> Path:
    if not NAME.match(name or ""):
        raise ValueError("A profile name is letters, digits, spaces, - and _ (up to 40).")
    return PROFILES / name


def create(name: str) -> list[str]:
    folder(name).mkdir(parents=True, exist_ok=True)
    return profiles()


def lock(name: str) -> threading.Lock:
    return _locks.setdefault(name, threading.Lock())


def available() -> str | None:
    """None when Playwright and a Chrome are here; else what to install."""
    try:
        import playwright.sync_api  # noqa: F401
    except ImportError:
        return "Playwright is not installed for the companion: run `uv add --project backend playwright` (it uses the installed Chrome)."
    return None


class Browser:
    """A persistent Chrome context for one profile, opened on first use and closed by `close()`."""

    def __init__(self, name: str, headless: bool = True):
        self.name, self.headless = name, headless
        self._pw: Any = None
        self.context: Any = None

    def open(self) -> Any:
        if self.context is None:
            from playwright.sync_api import sync_playwright

            self._pw = sync_playwright().start()
            args = dict(user_data_dir=str(folder(self.name)), headless=self.headless, viewport={"width": 1280, "height": 900},
                        args=["--disable-blink-features=AutomationControlled"])
            try:
                self.context = self._pw.chromium.launch_persistent_context(channel="chrome", **args)
            except Exception:  # no Chrome installed: Playwright's own Chromium, if it was downloaded
                self.context = self._pw.chromium.launch_persistent_context(**args)
        return self.context

    def page(self) -> Any:
        return self.open().new_page()

    def close(self) -> None:
        try:
            if self.context is not None:
                self.context.close()
        finally:
            if self._pw is not None:
                self._pw.stop()
            self.context = self._pw = None


def sign_in(name: str) -> None:
    """Opens the profile in a visible window with the sign-in pages; returns when the member closes the window."""
    b = Browser(name, headless=False)
    try:
        ctx = b.open()
        for i, url in enumerate(SIGN_IN_PAGES):
            p = ctx.pages[0] if i == 0 and ctx.pages else ctx.new_page()
            p.goto(url)
        ctx.wait_for_event("close", timeout=0)
    finally:
        b.close()
