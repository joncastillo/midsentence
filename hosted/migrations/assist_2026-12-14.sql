-- Assist sessions (user, 2026-12-14). Only a midsentence_* table: the shared users/sessions/attempts tables are untouched.
CREATE TABLE IF NOT EXISTS midsentence_assist (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL, turns_json TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_assist_user ON midsentence_assist (user_id, updated_at);
