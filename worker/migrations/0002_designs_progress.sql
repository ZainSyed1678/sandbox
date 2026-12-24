-- D42(d–f). AUTOINCREMENT: a deleted design's id is never used again, so an old tab can't save over a newer design.
CREATE TABLE designs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  document TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX designs_user ON designs (user_id);
CREATE TABLE progress (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('scenario', 'lesson')),
  item TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, item)
) WITHOUT ROWID;
-- The day's saves, for the limit of 200.
ALTER TABLE users ADD COLUMN saves_day TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN saves INTEGER NOT NULL DEFAULT 0;
