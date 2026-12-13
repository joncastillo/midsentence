-- MidSentence's own tables in the shared accounts database (`utility-forge`), beside `users`, `sessions` and `attempts`,
-- which belong to Utility Forge and are never changed from this project. Everything here is prefixed `midsentence_`.
CREATE TABLE IF NOT EXISTS midsentence_members (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    is_admin INTEGER NOT NULL DEFAULT 0,
    joined_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS midsentence_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    resume TEXT NOT NULL DEFAULT '',
    resume_name TEXT NOT NULL DEFAULT '',
    job_description TEXT NOT NULL DEFAULT '',
    job_description_name TEXT NOT NULL DEFAULT '',
    context TEXT NOT NULL DEFAULT '', -- the person's own notes about the interview (added later: ALTER TABLE ... ADD COLUMN on an existing database)
    generated_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS midsentence_attempts (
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
CREATE INDEX IF NOT EXISTS midsentence_attempts_question ON midsentence_attempts (user_id, section_id, group_id, question_id, attempt_no);
-- Model use per day (Cloudflare "neurons"), so the Worker can stop before the free daily allowance runs out.
CREATE TABLE IF NOT EXISTS midsentence_usage (
    day TEXT PRIMARY KEY,
    neurons REAL NOT NULL DEFAULT 0,
    calls INTEGER NOT NULL DEFAULT 0
);
-- The rented GPU currently serving live conversations (at most one). Written by the renting PC, read by the relay.
CREATE TABLE IF NOT EXISTS midsentence_runtime (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    url TEXT NOT NULL,
    token TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    voice TEXT NOT NULL DEFAULT '',
    instance_id INTEGER NOT NULL,
    dph REAL NOT NULL,
    budget_usd REAL NOT NULL,
    started_at INTEGER NOT NULL,
    heartbeat_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    details TEXT NOT NULL DEFAULT '{}',  -- JSON: gpu, location, pricing, download and upload price per GB, stage, percent
    report_key TEXT                      -- set when the site rented the machine: the machine's own key for reports and files
);
-- Machines rented from the site (user, 2026-12-12: several at once, a shared pool; hosted/src/rentals.ts). One row each,
-- keyed by the Vast instance. midsentence_runtime above is only for a machine the PC app rented and told the site about.
CREATE TABLE IF NOT EXISTS midsentence_rentals (
    id INTEGER PRIMARY KEY,                   -- the Vast instance
    owner INTEGER NOT NULL DEFAULT 0,         -- the member who rented it
    own_key TEXT,                             -- their own Vast key, sealed; NULL when rented on the site's key
    report_key TEXT NOT NULL UNIQUE,          -- the machine's own key for reports, files and registration
    dph REAL NOT NULL,
    budget_usd REAL NOT NULL,
    started_at INTEGER NOT NULL,
    heartbeat_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    details TEXT NOT NULL DEFAULT '{}',       -- JSON: gpu, location, stage, percent, keep, duplex, price cap...
    cf_url TEXT NOT NULL DEFAULT '',          -- its companion's address: a throwaway tunnel, or vpc:<n> (an owner's rent tunnel)
    cf_token TEXT NOT NULL DEFAULT '',        -- that companion's token for this run
    cf_at INTEGER NOT NULL DEFAULT 0,
    holder TEXT NOT NULL DEFAULT '',          -- the member using it ('' = nobody)
    holder_user INTEGER NOT NULL DEFAULT 0,
    held_at INTEGER NOT NULL DEFAULT 0
);
-- Renting from the site: limits the administrator set, the price history for the graph, machines that downloaded too slowly.
CREATE TABLE IF NOT EXISTS midsentence_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS midsentence_price_history (
    fetched_at TEXT NOT NULL, gpu_name TEXT NOT NULL, offer_type TEXT NOT NULL, min_rate REAL NOT NULL, avg_rate REAL NOT NULL,
    n INTEGER NOT NULL, n_eligible INTEGER NOT NULL
);
-- A person's own projects, read by the hints, the advice, the coach and the interviewer. readme is read from a GitHub address
-- when the project is saved (a private one with the member's stored token).
CREATE TABLE IF NOT EXISTS midsentence_projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '', readme TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_projects_user ON midsentence_projects (user_id);
CREATE TABLE IF NOT EXISTS midsentence_blocklist (machine_id INTEGER PRIMARY KEY, mbps REAL NOT NULL, at INTEGER NOT NULL);
-- Saved versions of a person's resume or job description (the one in use stays in midsentence_profiles).
CREATE TABLE IF NOT EXISTS midsentence_documents (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('resume','job_description')),
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_documents_user ON midsentence_documents (user_id, kind);
-- A finished interview, kept so the person can read it again and delete it (practice answers are in midsentence_attempts).
CREATE TABLE IF NOT EXISTS midsentence_interviews (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    turns_json TEXT NOT NULL,
    review TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_interviews_user ON midsentence_interviews (user_id, id);
-- Advice and a model answer written for one question, kept with the account so every device shows the same one.
CREATE TABLE IF NOT EXISTS midsentence_advice (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    question_key TEXT NOT NULL,
    body_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, question_key)
);
-- The faces drawn for the interviewer (768 px JPEG, base64), kept on the site too so the Interviewer tab shows them from
-- any device; the PC keeps the full pictures her moving face is made from.
CREATE TABLE IF NOT EXISTS midsentence_faces (
    id TEXT PRIMARY KEY,
    description TEXT NOT NULL DEFAULT '',
    voice TEXT,
    made INTEGER NOT NULL,
    current INTEGER NOT NULL DEFAULT 0,
    jpg TEXT NOT NULL
);

-- "Regenerate all questions" running on the server (a Workflow): its progress, for the page to read after a reload.
CREATE TABLE IF NOT EXISTS midsentence_regen (
  user_id INTEGER PRIMARY KEY,
  instance TEXT,
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- The candidate's own stories: situations in their words, read by the advice and the coach (user, 2026-12-13).
CREATE TABLE IF NOT EXISTS midsentence_stories (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL, story TEXT NOT NULL,
    updated_at TEXT NOT NULL, advice TEXT NOT NULL DEFAULT '' -- the coach's advice on it (JSON), with a hash of the words it was for
);
CREATE INDEX IF NOT EXISTS midsentence_stories_user ON midsentence_stories (user_id);
