-- Which employers never list a role for the member's search (user, 2026-12-19: "find roles 8 weeks, and if there is no
-- match... flag the company for potential removal from our list"): when scans of it began, how many there were, and
-- the last day it listed a role that passed the title and place rules (or one was kept as a match).
ALTER TABLE midsentence_companies ADD COLUMN first_scanned TEXT NOT NULL DEFAULT '';
ALTER TABLE midsentence_companies ADD COLUMN scans INTEGER NOT NULL DEFAULT 0;
ALTER TABLE midsentence_companies ADD COLUMN last_role TEXT NOT NULL DEFAULT '';
UPDATE midsentence_companies SET last_role = COALESCE((SELECT MAX(j.found) FROM midsentence_jobs j
  WHERE j.user_id = midsentence_companies.user_id AND j.company_slug = midsentence_companies.slug AND j.company_slug != ''), '');
