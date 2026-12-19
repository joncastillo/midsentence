-- How many careers page lookups found neither a job feed nor a careers page (user, 2026-12-19: "if we cant find the career
-- page 3x remove the company from the list"). Those already looked up once with nothing found start at 1.
ALTER TABLE midsentence_companies ADD COLUMN lookups INTEGER NOT NULL DEFAULT 0;
UPDATE midsentence_companies SET lookups = 1 WHERE site_checked != '' AND ats = '' AND careers_url = '';
