-- The live table was made before this column was in jobs_2026-12-15.sql (CREATE TABLE IF NOT EXISTS added nothing), so
-- "Practise for this job" failed with "no such column". Run once: the ALTER fails if the column is already there.
ALTER TABLE midsentence_applications ADD COLUMN generated_json TEXT NOT NULL DEFAULT '{}';
