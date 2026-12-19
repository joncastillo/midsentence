"""Postings already read and found to be outside the member's search area, so a later scan does not open them again
(user, 2026-12-19: a scan "seems stuck" on employers whose job list is already known: a big employer lists dozens of
roles abroad, and each was opened and read again on every scan). Kept on the companion's computer, for 60 days, and
forgotten when the search area changes."""
from __future__ import annotations

import hashlib
import json
import threading
from datetime import date, timedelta

from ..config import REPO_ROOT

FILE = REPO_ROOT / "data" / "jobsearch" / "elsewhere.json"
KEEP_DAYS = 60
_lock = threading.Lock()


def _area(places: list[str], country: list[str], remote_ok: bool) -> str:
    return hashlib.sha256(json.dumps([sorted(places), sorted(country), remote_ok]).encode()).hexdigest()[:16]


class Seen:
    """The keys of one search area's out-of-area postings. `add` and `in` from any thread; `save` once at the end."""

    def __init__(self, places: list[str], country: list[str], remote_ok: bool):
        self.area = _area(places, country, remote_ok)
        self.keys: dict[str, str] = {}
        self.changed = False
        try:
            kept = json.loads(FILE.read_text(encoding="utf-8"))
            if kept.get("area") == self.area:
                since = (date.today() - timedelta(days=KEEP_DAYS)).isoformat()
                self.keys = {k: d for k, d in (kept.get("keys") or {}).items() if isinstance(d, str) and d >= since}
        except (OSError, ValueError, AttributeError):
            pass

    def __contains__(self, key: str) -> bool:
        return key in self.keys

    def add(self, key: str) -> None:
        with _lock:
            self.keys[key] = date.today().isoformat()
            self.changed = True

    def save(self) -> None:
        if not self.changed:
            return
        with _lock:
            try:
                FILE.parent.mkdir(parents=True, exist_ok=True)
                FILE.write_text(json.dumps({"area": self.area, "keys": self.keys}), encoding="utf-8")
                self.changed = False
            except OSError:
                pass
