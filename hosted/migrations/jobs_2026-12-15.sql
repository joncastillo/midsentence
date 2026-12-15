-- Job search (user, 2026-12-15): each member's tracked companies, the roles their scans found, and the jobs they applied to.
-- Every row belongs to one member (user_id) and every query filters on it: no member sees another's companies, jobs or
-- applications. Only midsentence_* tables: the shared users/sessions/attempts tables are untouched.
CREATE TABLE IF NOT EXISTS midsentence_companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, slug TEXT NOT NULL, name TEXT NOT NULL,
    sector TEXT NOT NULL DEFAULT '', size TEXT NOT NULL DEFAULT '', sydney INTEGER NOT NULL DEFAULT 0, remote INTEGER NOT NULL DEFAULT 0,
    careers_url TEXT NOT NULL DEFAULT '', ats TEXT NOT NULL DEFAULT '', ats_slug TEXT NOT NULL DEFAULT '',
    site_how TEXT NOT NULL DEFAULT '', -- how to list the jobs on its careers site (a recipe the scanner reuses)
    last_checked TEXT NOT NULL DEFAULT '', site_checked TEXT NOT NULL DEFAULT '', added_on TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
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
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','interested','applied','not_interested')),
    notes TEXT NOT NULL DEFAULT '', cover_letter TEXT NOT NULL DEFAULT '', cover_letter_at TEXT NOT NULL DEFAULT '',
    UNIQUE (user_id, key)
);
CREATE INDEX IF NOT EXISTS midsentence_jobs_user ON midsentence_jobs (user_id, found);
CREATE TABLE IF NOT EXISTS midsentence_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, job_id INTEGER, -- the scanned role it came from, if any
    company TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL DEFAULT '',
    job_description TEXT NOT NULL DEFAULT '', resume_name TEXT NOT NULL DEFAULT '', resume TEXT NOT NULL DEFAULT '', -- copies as sent
    cover_letter TEXT NOT NULL DEFAULT '', documents_json TEXT NOT NULL DEFAULT '[]',
    generated_json TEXT NOT NULL DEFAULT '{}', -- its Bespoke Questions while another job is practised for (jobs.ts practise)
    status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','interviewing','offer','rejected','withdrawn')),
    notes TEXT NOT NULL DEFAULT '', applied_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_applications_user ON midsentence_applications (user_id, updated_at);
