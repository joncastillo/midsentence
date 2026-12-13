-- MidSentence schema v1, as it stands after v5 dropped the unused interview-session tables (db.py). Timestamps are
-- ISO-8601 UTC text. Accounts and practice tables are added by the migrations in db.py.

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

