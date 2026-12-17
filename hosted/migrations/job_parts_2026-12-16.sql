CREATE TABLE IF NOT EXISTS midsentence_job_file_parts (
  user_id INTEGER NOT NULL, application_id INTEGER NOT NULL, kind TEXT NOT NULL,
  seq INTEGER NOT NULL, data_b64 TEXT NOT NULL,
  PRIMARY KEY(user_id, application_id, kind, seq),
  FOREIGN KEY(user_id, application_id, kind) REFERENCES midsentence_job_files(user_id, application_id, kind) ON DELETE CASCADE
);
