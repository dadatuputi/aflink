-- Links visitors suggest (src/feedback.js), until a person handles them
CREATE TABLE suggestions (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,                      -- add, correct or remove
  content_id TEXT,                         -- the link to correct or remove
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  address TEXT NOT NULL,                   -- url without scheme and www, to spot repeats
  note TEXT NOT NULL,
  tags TEXT NOT NULL,
  closer_look INTEGER NOT NULL,            -- 1: not a .mil or .gov site
  status TEXT NOT NULL DEFAULT 'new'
);
CREATE INDEX suggestions_waiting ON suggestions (status, address);
