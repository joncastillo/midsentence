CREATE TABLE IF NOT EXISTS midsentence_application_chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  application_id INTEGER NOT NULL REFERENCES midsentence_applications(id) ON DELETE CASCADE,
  previous INTEGER NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL,
  writer TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(user_id, application_id, previous)
);
