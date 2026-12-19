-- MidSentence's own D1 database `midsentence` (binding DB in hosted/wrangler.jsonc; its own since 2026-12-16, moved out of
-- `utility-forge`). The accounts stay shared with the user's other sites: `users`, `sessions` and `attempts` are read and
-- written in `shared-accounts` (binding ACCOUNTS) and never changed in shape from here. Run on a fresh database with
-- `wrangler d1 execute midsentence --remote --file schema.sql`; changes go in migrations/ and are run the same way.
-- The members' ids and names (no passwords), so the tables below can refer to users(id); `join` in index.ts fills it.
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, -- the shared account's id
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at INTEGER NOT NULL
);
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
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    application_id INTEGER NOT NULL DEFAULT 0 -- the job practised for (migrations/practice_per_job_2026-12-15.sql)
);
CREATE INDEX IF NOT EXISTS midsentence_attempts_question ON midsentence_attempts (user_id, section_id, group_id, question_id, attempt_no);
-- Model use per day (Cloudflare "neurons"), so the Worker can stop before the free daily allowance runs out.
CREATE TABLE IF NOT EXISTS midsentence_usage (
    day TEXT PRIMARY KEY,
    neurons REAL NOT NULL DEFAULT 0,
    calls INTEGER NOT NULL DEFAULT 0
);
-- Machines rented from the site (user, 2026-12-12: several at once, a shared pool; hosted/src/rentals.ts). One row each,
-- keyed by the Vast instance.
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
-- location, gpu and reason (user, 2026-12-13: "show flag in blocked machines"; migrations/blocklist_where_2026-12-13.sql).
CREATE TABLE IF NOT EXISTS midsentence_blocklist (machine_id INTEGER PRIMARY KEY, mbps REAL NOT NULL, at INTEGER NOT NULL, location TEXT, gpu TEXT, reason TEXT);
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
    included INTEGER NOT NULL DEFAULT 1 CHECK(included IN (0,1)),
    updated_at TEXT NOT NULL, advice TEXT NOT NULL DEFAULT '' -- the coach's advice on it (JSON), with a hash of the words it was for
);
CREATE INDEX IF NOT EXISTS midsentence_stories_user ON midsentence_stories (user_id);

-- Assist (user, 2026-12-14): a conversation heard live on the page, with the answer written for each question, kept to read
-- again. turns_json: [{ role: 'interviewer' | 'you' | 'answer', text, at (seconds from the start), by }].
CREATE TABLE IF NOT EXISTS midsentence_assist (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL, turns_json TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_assist_user ON midsentence_assist (user_id, updated_at);

-- Job search (user, 2026-12-15): per-member companies, scanned roles and applications (migrations/jobs_2026-12-15.sql).
CREATE TABLE IF NOT EXISTS midsentence_companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, slug TEXT NOT NULL, name TEXT NOT NULL,
    sector TEXT NOT NULL DEFAULT '', size TEXT NOT NULL DEFAULT '', sydney INTEGER NOT NULL DEFAULT 0, remote INTEGER NOT NULL DEFAULT 0,
    careers_url TEXT NOT NULL DEFAULT '', ats TEXT NOT NULL DEFAULT '', ats_slug TEXT NOT NULL DEFAULT '',
    site_how TEXT NOT NULL DEFAULT '', -- how to list the jobs on its careers site (a recipe the scanner reuses)
    last_checked TEXT NOT NULL DEFAULT '', site_checked TEXT NOT NULL DEFAULT '', added_on TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
    -- for "No fitting roles in 8 weeks": the day scans of it began, how many, the last day it listed a fitting role
    first_scanned TEXT NOT NULL DEFAULT '', scans INTEGER NOT NULL DEFAULT 0, last_role TEXT NOT NULL DEFAULT '',
    lookups INTEGER NOT NULL DEFAULT 0, -- careers page lookups that found nothing; at 3 the employer leaves the list
    UNIQUE (user_id, slug)
);
CREATE TABLE IF NOT EXISTS midsentence_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, key TEXT NOT NULL, -- key: the role's address, tidied, so a role is kept once
    company TEXT NOT NULL, company_slug TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, location TEXT NOT NULL DEFAULT '',
    work_mode TEXT NOT NULL DEFAULT '', employment_type TEXT NOT NULL DEFAULT 'perm', salary TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
    posted TEXT NOT NULL DEFAULT '', -- YYYY-MM-DD, or '' when the site gives no posting date (the page says "Posting date unknown")
    direct INTEGER NOT NULL DEFAULT 0, -- 1 when found on the employer's own careers site or job feed, not a job board
    found TEXT NOT NULL, pre_score REAL, fit INTEGER, fit_reason TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
    scored_by TEXT NOT NULL DEFAULT '', -- the model that judged the match, as the page names writers
    found_at TEXT NOT NULL DEFAULT '', -- when it was first kept (ISO, to the second); roles of one save share it
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','interested','applied','not_interested')),
    notes TEXT NOT NULL DEFAULT '', cover_letter TEXT NOT NULL DEFAULT '', cover_letter_at TEXT NOT NULL DEFAULT '',
    UNIQUE (user_id, key)
);
CREATE INDEX IF NOT EXISTS midsentence_jobs_user ON midsentence_jobs (user_id, found);
CREATE TABLE IF NOT EXISTS midsentence_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, in_search INTEGER NOT NULL DEFAULT 0, job_id INTEGER, -- the scanned role it came from, if any
    company TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL DEFAULT '',
    job_description TEXT NOT NULL DEFAULT '', resume_name TEXT NOT NULL DEFAULT '', resume TEXT NOT NULL DEFAULT '', -- copies as sent
    cover_letter TEXT NOT NULL DEFAULT '', documents_json TEXT NOT NULL DEFAULT '[]',
    generated_json TEXT NOT NULL DEFAULT '{}', -- its Bespoke Questions while another job is practised for (jobs.ts practise)
    context TEXT NOT NULL DEFAULT '', -- research on its interview (migrations/job_context_2026-12-15.sql)
    status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','interviewing','offer','rejected','withdrawn')),
    notes TEXT NOT NULL DEFAULT '', applied_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_applications_user ON midsentence_applications (user_id, updated_at);
-- The file each job's research or job description came from, for download (migrations/job_context_2026-12-15.sql).
CREATE TABLE IF NOT EXISTS midsentence_job_files (
    user_id INTEGER NOT NULL, application_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('context','job_description')),
    name TEXT NOT NULL, type TEXT NOT NULL, data_b64 TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, application_id, kind)
);
-- Tailored resumes, one row a job: owner 'job:<id>' or 'app:<id>' (tailor.ts, migrations/tailored_2026-12-16.sql).
CREATE TABLE IF NOT EXISTS midsentence_tailored (
    user_id INTEGER NOT NULL, owner TEXT NOT NULL, state_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, owner)
);

CREATE TABLE IF NOT EXISTS midsentence_job_file_parts (
  user_id INTEGER NOT NULL, application_id INTEGER NOT NULL, kind TEXT NOT NULL,
  seq INTEGER NOT NULL, data_b64 TEXT NOT NULL,
  PRIMARY KEY(user_id, application_id, kind, seq),
  FOREIGN KEY(user_id, application_id, kind) REFERENCES midsentence_job_files(user_id, application_id, kind) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS midsentence_letters (
  review_json TEXT NOT NULL DEFAULT '',
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, owner TEXT NOT NULL,
  draft TEXT NOT NULL, ask TEXT NOT NULL, reply TEXT NOT NULL, writer TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_letters_owner ON midsentence_letters(user_id, owner, id);
CREATE TRIGGER IF NOT EXISTS midsentence_letter_shortlist AFTER INSERT ON midsentence_applications
WHEN NEW.job_id IS NOT NULL BEGIN
  UPDATE midsentence_letters SET owner='app:'||NEW.id WHERE user_id=NEW.user_id AND owner='job:'||NEW.job_id;
END;
CREATE TRIGGER IF NOT EXISTS midsentence_letter_remove_job AFTER DELETE ON midsentence_jobs BEGIN
  DELETE FROM midsentence_letters WHERE user_id=OLD.user_id AND owner='job:'||OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS midsentence_letter_remove_app AFTER DELETE ON midsentence_applications BEGIN
  DELETE FROM midsentence_letters WHERE user_id=OLD.user_id AND owner='app:'||OLD.id;
END;
CREATE TABLE IF NOT EXISTS midsentence_application_uploads (
  user_id INTEGER NOT NULL,
  application_id INTEGER NOT NULL REFERENCES midsentence_applications(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('resume','cover_letter')),
  digest TEXT NOT NULL,
  seq INTEGER NOT NULL,
  name TEXT NOT NULL,
  data_b64 TEXT NOT NULL,
  PRIMARY KEY(user_id,application_id,kind,digest,seq)
);

CREATE TABLE IF NOT EXISTS midsentence_resume_files (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 digest TEXT NOT NULL, layout_digest TEXT NOT NULL DEFAULT '',
 seq INTEGER NOT NULL, name TEXT NOT NULL, data_b64 TEXT NOT NULL,
 PRIMARY KEY(user_id,digest,seq)
);

CREATE TABLE IF NOT EXISTS midsentence_application_chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  application_id INTEGER NOT NULL REFERENCES midsentence_applications(id) ON DELETE CASCADE,
  previous INTEGER NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL,
  writer TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(user_id, application_id, previous)
);
CREATE TABLE IF NOT EXISTS midsentence_research_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  application_id INTEGER NOT NULL REFERENCES midsentence_applications(id) ON DELETE CASCADE,
  body TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
  question TEXT NOT NULL, reply TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_research_owner ON midsentence_research_versions(user_id,application_id,id);
CREATE TABLE IF NOT EXISTS midsentence_research_parts (
  version_id INTEGER NOT NULL REFERENCES midsentence_research_versions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, data_b64 TEXT NOT NULL, PRIMARY KEY(version_id,seq)
);
