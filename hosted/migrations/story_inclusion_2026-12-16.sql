ALTER TABLE midsentence_stories ADD COLUMN included INTEGER NOT NULL DEFAULT 1 CHECK(included IN (0,1));
