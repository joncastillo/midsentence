-- Tailored resumes (user, 2026-12-16; tailor.ts): one row a job, owner 'job:<id>' (a scanned role) or 'app:<id>' (an
-- application). The state (questions, answers, versions with their changes, the conversation) is one JSON value.
CREATE TABLE IF NOT EXISTS midsentence_tailored (
    user_id INTEGER NOT NULL, owner TEXT NOT NULL, state_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, owner)
);
