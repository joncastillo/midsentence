-- When a role was first kept, to the second (user, 2026-12-19: "Recently found" knew only the day, so a whole day's finds
-- fell back to best match and the same roles stayed on top). Rows kept before get the order they were added in.
ALTER TABLE midsentence_jobs ADD COLUMN found_at TEXT NOT NULL DEFAULT '';
UPDATE midsentence_jobs SET found_at = found || 'T00:' || printf('%02d:%02d', (id / 60) % 60, id % 60) || '.000Z' WHERE found_at = '';
