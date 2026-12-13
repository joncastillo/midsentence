"""SQLite access. One connection per call site; WAL so the API and the rental manager's ticker can write at once."""

from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA_VERSION = 5

# v5 (2026-12-13): drop the tables of the first design (interview sessions, answers, feedback, skill model, story bank,
# transcript search) that nothing reads or writes. Children first, so the foreign keys never object.
_V5 = """
DROP TABLE IF EXISTS story_uses;
DROP TABLE IF EXISTS stories;
DROP TABLE IF EXISTS feedback;
DROP TABLE IF EXISTS skill_scores;
DROP TABLE IF EXISTS theme_schedule;
DROP TABLE IF EXISTS qa_pairs;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS candidates;
DROP TABLE IF EXISTS transcript_fts;
"""

# v4: the first account is the administrator (rentals, settings). Later accounts are ordinary.
_V4 = """
ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
UPDATE users SET is_admin = 1 WHERE id = (SELECT MIN(id) FROM users);
"""

# v3: local accounts; practice data belongs to a user. Attempts made before accounts existed (development only) are dropped
# by recreating the table: SQLite cannot add a NOT NULL foreign key column to existing rows.
_V3 = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS user_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS practice_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    resume TEXT NOT NULL DEFAULT '',
    resume_name TEXT NOT NULL DEFAULT '',
    job_description TEXT NOT NULL DEFAULT '',
    job_description_name TEXT NOT NULL DEFAULT '',
    generated_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
DROP TABLE IF EXISTS practice_attempts;
CREATE TABLE practice_attempts (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    section_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    question_text TEXT NOT NULL,
    attempt_no INTEGER NOT NULL,
    transcript TEXT NOT NULL,
    seconds REAL NOT NULL,
    scores_json TEXT NOT NULL,
    average REAL NOT NULL,
    passed INTEGER NOT NULL,
    delivery_json TEXT NOT NULL,
    face_json TEXT,
    feedback_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS practice_attempts_question ON practice_attempts (user_id, section_id, group_id, question_id, attempt_no);
"""

_V2 = """
CREATE TABLE IF NOT EXISTS practice_attempts (
    id INTEGER PRIMARY KEY,
    section_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    question_text TEXT NOT NULL,
    attempt_no INTEGER NOT NULL,
    transcript TEXT NOT NULL,
    seconds REAL NOT NULL,
    scores_json TEXT NOT NULL,
    average REAL NOT NULL,
    passed INTEGER NOT NULL,
    delivery_json TEXT NOT NULL,
    face_json TEXT,
    feedback_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS practice_attempts_question ON practice_attempts (section_id, group_id, question_id, attempt_no);
"""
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
        if version < 2:
            conn.executescript(_V2)
        if version < 3:
            conn.executescript(_V3)
        if version < 4:
            conn.executescript(_V4)
        if version < 5:
            conn.executescript(_V5)
        if version < SCHEMA_VERSION:
            conn.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
            conn.commit()
        return SCHEMA_VERSION
    finally:
        conn.close()
