from midsentence.store.db import SCHEMA_VERSION, connect, init_db


def test_init_is_idempotent_and_creates_tables(tmp_path):
    db = tmp_path / "t.db"
    assert init_db(db) == SCHEMA_VERSION
    assert init_db(db) == SCHEMA_VERSION
    conn = connect(db)
    names = {r["name"] for r in conn.execute("SELECT name FROM sqlite_master")}
    for t in ("sessions", "qa_pairs", "feedback", "skill_scores", "stories", "rentals",
              "offer_snapshots", "machine_blocklist", "transcript_fts"):
        assert t in names
    assert conn.execute("SELECT COUNT(*) FROM candidates").fetchone()[0] == 1
    conn.close()


def test_deleting_session_cascades(tmp_path):
    db = tmp_path / "t.db"
    init_db(db)
    conn = connect(db)
    conn.execute("INSERT INTO sessions (id, candidate_id, dir, preset, brief) VALUES ('s1', 1, 'd', 'behavioural', 'b')")
    conn.execute("INSERT INTO qa_pairs (session_id, idx, question) VALUES ('s1', 0, 'q')")
    conn.execute("INSERT INTO feedback (qa_id, feedback_json) VALUES (1, '{}')")
    conn.execute("DELETE FROM sessions WHERE id='s1'")
    assert conn.execute("SELECT COUNT(*) FROM feedback").fetchone()[0] == 0
    conn.close()
