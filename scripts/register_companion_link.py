"""Lets the site start the companion on this computer: registers the link type midsentence:// for your Windows account.

    python scripts/register_companion_link.py            # register (no administrator rights needed)
    python scripts/register_companion_link.py --remove   # take it away again

After that, pressing "Connect companion" on the site while nothing is running opens midsentence://start; the browser
asks whether to open MidSentence, and on yes Windows runs this script with --start, which opens the companion in a
window of its own. The link carries nothing: whatever follows midsentence:// is ignored, so a page can at most cause
the companion to start, and the companion still answers only the MidSentence pages.
"""

from __future__ import annotations

import argparse
import shutil
import socket
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
KEY = r"Software\Classes\midsentence"
PORT = 8766


def start() -> None:
    with socket.socket() as s:
        s.settimeout(0.5)
        if s.connect_ex(("127.0.0.1", PORT)) == 0:
            return  # already running
    uv = shutil.which("uv")
    if not uv:
        sys.exit("uv was not found, so the companion cannot be started from the link.")
    # A console of its own: its lines stay readable and closing the window stops it. Nothing from the link is passed on.
    subprocess.Popen([uv, "run", "--project", "backend", "python", "-m", "midsentence.companion"], cwd=REPO,
                     creationflags=subprocess.CREATE_NEW_CONSOLE)


def main() -> None:
    p = argparse.ArgumentParser(description="Register the midsentence:// link that starts the companion.")
    p.add_argument("--remove", action="store_true")
    p.add_argument("--start", nargs="?", const="", help="used by Windows when the link is opened; its value is ignored")
    a = p.parse_args()
    if a.start is not None:
        return start()
    if sys.platform != "win32":
        sys.exit("This registers a Windows link type; on other systems start the companion by hand.")
    import winreg

    if a.remove:
        for sub in (r"\shell\open\command", r"\shell\open", r"\shell", ""):
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, KEY + sub)
            except FileNotFoundError:
                pass
        return print("Removed: midsentence:// links no longer start anything.")
    command = f'"{sys.executable}" "{Path(__file__).resolve()}" --start "%1"'
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, KEY) as k:
        winreg.SetValueEx(k, None, 0, winreg.REG_SZ, "URL:MidSentence companion")
        winreg.SetValueEx(k, "URL Protocol", 0, winreg.REG_SZ, "")
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, KEY + r"\shell\open\command") as k:
        winreg.SetValueEx(k, None, 0, winreg.REG_SZ, command)
    print("Registered. \"Connect companion\" on the site can now start the companion on this computer.")
    print(f"It runs: {command}")


if __name__ == "__main__":
    main()
