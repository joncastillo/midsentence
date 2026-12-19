-- Which model judged a match (user, 2026-12-19: a pill on the role). '' for roles kept before, or kept by the pre-score alone.
ALTER TABLE midsentence_jobs ADD COLUMN scored_by TEXT NOT NULL DEFAULT '';
