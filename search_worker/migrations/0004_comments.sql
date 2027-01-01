-- What visitors say about the site itself (src/feedback.js). Kept until a
-- person deletes it; nothing here opens an issue or changes the site.
CREATE TABLE comments (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  page TEXT NOT NULL,                      -- the page the form was opened from
  note TEXT NOT NULL,
  net TEXT NOT NULL,                       -- mil, isolated or other (votes.js)
  status TEXT NOT NULL DEFAULT 'new'
);
