CREATE TABLE IF NOT EXISTS midsentence_research_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  application_id INTEGER NOT NULL REFERENCES midsentence_applications(id) ON DELETE CASCADE,
  body TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
  question TEXT NOT NULL, reply TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_research_owner ON midsentence_research_versions(user_id,application_id,id);
CREATE TABLE IF NOT EXISTS midsentence_research_parts (
  version_id INTEGER NOT NULL REFERENCES midsentence_research_versions(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, data_b64 TEXT NOT NULL, PRIMARY KEY(version_id,seq)
);
