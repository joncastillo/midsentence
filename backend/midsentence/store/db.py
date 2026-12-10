"""SQLite access. One connection per call site; WAL so the recorder and API can write concurrently."""

from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA_VERSION = 1
_SCHEMA = Path(__file__).with_name("schema.sql")


def connect(db_file: Path) -> sqlite3.Connection:
    db_file.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_file, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db(db_file: Path) -> int:
    """Create or migrate the database. Returns the schema version now in place."""
    conn = connect(db_file)
    try:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version > SCHEMA_VERSION:
            raise RuntimeError(f"database is schema v{version}, newer than this app (v{SCHEMA_VERSION})")
        if version < 1:
            conn.executescript(_SCHEMA.read_text(encoding="utf-8"))
            conn.execute("INSERT INTO candidates (id) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM candidates)")
            conn.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
            conn.commit()
        return SCHEMA_VERSION
    finally:
        conn.close()
