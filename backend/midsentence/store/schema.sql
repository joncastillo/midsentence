-- Midsentence schema v1. Timestamps are ISO-8601 UTC text; *_s columns are seconds on the session clock.

CREATE TABLE IF NOT EXISTS candidates (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL DEFAULT 'me',
    profile_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS rentals (
    id INTEGER PRIMARY KEY,
    vast_instance_id INTEGER UNIQUE,
    machine_id INTEGER,
    label TEXT NOT NULL,
    pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('on_demand','interruptible')),
    dph_total REAL NOT NULL,
    offer_json TEXT NOT NULL,
    status TEXT NOT NULL,              -- creating | speedtest | bootstrapping | ready | stopped | destroyed | failed
    end_reason TEXT,
    cost_usd REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ended_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,               -- <timestamp>_<slug>, also the folder name
    candidate_id INTEGER NOT NULL REFERENCES candidates(id),
    rental_id INTEGER REFERENCES rentals(id),
    dir TEXT NOT NULL,
    preset TEXT NOT NULL,
    brief TEXT NOT NULL,
    resume_hash TEXT,
    jd_hash TEXT,
    model_build TEXT,
    difficulty TEXT,
    coaching_mode TEXT,
    camera_on INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',  -- active | paused | complete | aborted
    summary_json TEXT NOT NULL DEFAULT '{}',
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ended_at TEXT
);

CREATE TABLE IF NOT EXISTS qa_pairs (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    theme TEXT,
    question TEXT NOT NULL,
    question_start_s REAL,
    question_end_s REAL,
    answer TEXT NOT NULL DEFAULT '',
    answer_start_s REAL,
    answer_end_s REAL,
    redo_of INTEGER REFERENCES qa_pairs(id),
    delivery_json TEXT NOT NULL DEFAULT '{}',
    body_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE (session_id, idx)
);

CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY,
    qa_id INTEGER NOT NULL REFERENCES qa_pairs(id) ON DELETE CASCADE,
    feedback_json TEXT NOT NULL,
    coach_model TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- One row per dimension per session; the skill model and progress dashboard read from this.
CREATE TABLE IF NOT EXISTS skill_scores (
    id INTEGER PRIMARY KEY,
    candidate_id INTEGER NOT NULL REFERENCES candidates(id),
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    dimension TEXT NOT NULL,
    score REAL NOT NULL,               -- normalised 0..1
    n_answers INTEGER NOT NULL DEFAULT 1,
    UNIQUE (session_id, dimension)
);

-- Spaced repetition over question themes.
CREATE TABLE IF NOT EXISTS theme_schedule (
    candidate_id INTEGER NOT NULL REFERENCES candidates(id),
    theme TEXT NOT NULL,
    last_score REAL,
    interval_sessions INTEGER NOT NULL DEFAULT 1,
    due_after_session_count INTEGER NOT NULL DEFAULT 0,
    times_asked INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (candidate_id, theme)
);

CREATE TABLE IF NOT EXISTS stories (
    id INTEGER PRIMARY KEY,
    candidate_id INTEGER NOT NULL REFERENCES candidates(id),
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    best_qa_id INTEGER REFERENCES qa_pairs(id) ON DELETE SET NULL,
    in_story_bank INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS story_uses (
    story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
    qa_id INTEGER NOT NULL REFERENCES qa_pairs(id) ON DELETE CASCADE,
    PRIMARY KEY (story_id, qa_id)
);

-- Every offer fetch is cached for the price-history chart.
CREATE TABLE IF NOT EXISTS offer_snapshots (
    id INTEGER PRIMARY KEY,
    fetched_at TEXT NOT NULL,
    offer_id INTEGER NOT NULL,
    machine_id INTEGER,
    gpu_name TEXT,
    offer_type TEXT NOT NULL,          -- ondemand | bid
    dph_total REAL,
    min_bid REAL,
    inet_down REAL,
    reliability REAL,
    geolocation TEXT,
    eligible INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS offer_snapshots_time ON offer_snapshots (fetched_at);

CREATE TABLE IF NOT EXISTS machine_blocklist (
    machine_id INTEGER PRIMARY KEY,
    median_mbps REAL,
    p10_mbps REAL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Cross-session search.
CREATE VIRTUAL TABLE IF NOT EXISTS transcript_fts USING fts5 (
    session_id UNINDEXED, qa_id UNINDEXED, speaker UNINDEXED, text
);
