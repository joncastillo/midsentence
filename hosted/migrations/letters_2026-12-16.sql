CREATE TABLE IF NOT EXISTS midsentence_letters (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, owner TEXT NOT NULL,
  draft TEXT NOT NULL, ask TEXT NOT NULL, reply TEXT NOT NULL, writer TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS midsentence_letters_owner ON midsentence_letters(user_id, owner, id);
CREATE TRIGGER IF NOT EXISTS midsentence_letter_shortlist AFTER INSERT ON midsentence_applications
WHEN NEW.job_id IS NOT NULL BEGIN
  UPDATE midsentence_letters SET owner='app:'||NEW.id WHERE user_id=NEW.user_id AND owner='job:'||NEW.job_id;
END;
CREATE TRIGGER IF NOT EXISTS midsentence_letter_remove_job AFTER DELETE ON midsentence_jobs BEGIN
  DELETE FROM midsentence_letters WHERE user_id=OLD.user_id AND owner='job:'||OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS midsentence_letter_remove_app AFTER DELETE ON midsentence_applications BEGIN
  DELETE FROM midsentence_letters WHERE user_id=OLD.user_id AND owner='app:'||OLD.id;
END;
