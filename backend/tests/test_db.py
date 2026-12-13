import sqlite3

from midsentence.store.db import SCHEMA_VERSION, connect, init_db

UNUSED = ("sessions", "qa_pairs", "feedback", "skill_scores", "theme_schedule", "stories", "story_uses", "candidates",
          "transcript_fts")


def test_init_is_idempotent_and_creates_tables(tmp_path):
    db = tmp_path / "t.db"
    assert init_db(db) == SCHEMA_VERSION
    assert init_db(db) == SCHEMA_VERSION
    conn = connect(db)
    names = {r["name"] for r in conn.execute("SELECT name FROM sqlite_master")}
    for t in ("rentals", "offer_snapshots", "machine_blocklist", "kv", "users", "user_sessions", "practice_profiles",
              "practice_attempts"):
        assert t in names
    assert not names & set(UNUSED)
    conn.close()


def test_v5_drops_the_unused_tables(tmp_path):
    """A v4 database made from the old schema loses the first design's tables and keeps everything else."""
    db = tmp_path / "t.db"
    conn = sqlite3.connect(db)
    conn.executescript("""
        CREATE TABLE candidates (id INTEGER PRIMARY KEY);
        CREATE TABLE rentals (id INTEGER PRIMARY KEY, label TEXT NOT NULL);
        CREATE TABLE sessions (id TEXT PRIMARY KEY, candidate_id INTEGER NOT NULL REFERENCES candidates(id));
        CREATE TABLE qa_pairs (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE);
        CREATE TABLE feedback (id INTEGER PRIMARY KEY, qa_id INTEGER NOT NULL REFERENCES qa_pairs(id) ON DELETE CASCADE);
        CREATE TABLE skill_scores (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id));
        CREATE TABLE theme_schedule (candidate_id INTEGER NOT NULL REFERENCES candidates(id), theme TEXT NOT NULL);
        CREATE TABLE stories (id INTEGER PRIMARY KEY, candidate_id INTEGER NOT NULL REFERENCES candidates(id));
        CREATE TABLE story_uses (story_id INTEGER NOT NULL REFERENCES stories(id), qa_id INTEGER NOT NULL REFERENCES qa_pairs(id));
        CREATE VIRTUAL TABLE transcript_fts USING fts5 (session_id UNINDEXED, text);
        INSERT INTO candidates (id) VALUES (1);
        INSERT INTO sessions (id, candidate_id) VALUES ('s1', 1);
        INSERT INTO qa_pairs (id, session_id) VALUES (1, 's1');
        INSERT INTO rentals (label) VALUES ('kept');
        PRAGMA user_version = 4;
    """)
    conn.close()
    assert init_db(db) == SCHEMA_VERSION == 5
    conn = connect(db)
    names = {r["name"] for r in conn.execute("SELECT name FROM sqlite_master")}
    assert not names & set(UNUSED)
    assert conn.execute("SELECT label FROM rentals").fetchone()[0] == "kept"
    conn.close()
