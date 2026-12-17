CREATE TABLE IF NOT EXISTS midsentence_application_uploads (
  user_id INTEGER NOT NULL,
  application_id INTEGER NOT NULL REFERENCES midsentence_applications(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('resume','cover_letter')),
  digest TEXT NOT NULL,
  seq INTEGER NOT NULL,
  name TEXT NOT NULL,
  data_b64 TEXT NOT NULL,
  PRIMARY KEY(user_id,application_id,kind,digest,seq)
);
