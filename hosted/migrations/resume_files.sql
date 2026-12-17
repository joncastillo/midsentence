CREATE TABLE IF NOT EXISTS midsentence_resume_files (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 digest TEXT NOT NULL, layout_digest TEXT NOT NULL DEFAULT '',
 seq INTEGER NOT NULL, name TEXT NOT NULL, data_b64 TEXT NOT NULL,
 PRIMARY KEY(user_id,digest,seq)
);
