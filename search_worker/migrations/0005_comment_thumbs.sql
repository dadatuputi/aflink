-- A comment starts as a thumb; categories and text are added to it after
ALTER TABLE comments ADD COLUMN ref TEXT NOT NULL DEFAULT '';         -- what the form sends to add to its own comment
ALTER TABLE comments ADD COLUMN vote TEXT NOT NULL DEFAULT '';        -- up or down
ALTER TABLE comments ADD COLUMN categories TEXT NOT NULL DEFAULT '';  -- from ABOUT in src/feedback.js
CREATE INDEX comments_ref ON comments (ref);
