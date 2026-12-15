-- Additional context per job (user, 2026-12-15): the research on the interview (process, questions candidates report,
-- advice), with the file it came from kept for download. Run once: the ALTER fails if the column is already there.
ALTER TABLE midsentence_applications ADD COLUMN context TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS midsentence_job_files (
    user_id INTEGER NOT NULL, application_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('context','job_description')),
    name TEXT NOT NULL, type TEXT NOT NULL, data_b64 TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, application_id, kind)
);
