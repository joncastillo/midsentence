-- Bespoke Questions and Progress per job (user, 2026-12-15): each practice answer belongs to the application practised for
-- (0: the member's earlier single job description). Run once: ALTER TABLE fails if the column is already there.
-- midsentence_attempts is MidSentence's own table (the shared Utility Forge table is `attempts`, untouched).
ALTER TABLE midsentence_attempts ADD COLUMN application_id INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS midsentence_attempts_app ON midsentence_attempts (user_id, application_id);
