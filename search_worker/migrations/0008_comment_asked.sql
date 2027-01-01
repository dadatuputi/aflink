-- Whether the homepage asked for the thumb (1) or the visitor opened Feedback (0)
ALTER TABLE comments ADD COLUMN asked INTEGER NOT NULL DEFAULT 0;
