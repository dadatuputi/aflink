-- Where a report on a link came from (src/votes.js). The address itself is
-- never kept.
ALTER TABLE votes ADD COLUMN place TEXT NOT NULL DEFAULT '';  -- what the visitor said: gov, home or nothing
ALTER TABLE votes ADD COLUMN net TEXT NOT NULL DEFAULT '';    -- what their network is: mil, isolated or other
