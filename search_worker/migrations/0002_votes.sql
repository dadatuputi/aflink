-- What visitors say about a listed thing (src/votes.js), one row a vote, with
-- nothing about who cast it
CREATE TABLE votes (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL,                   -- such as mcp:Military pay
  kind TEXT NOT NULL,                      -- star or down
  day TEXT NOT NULL
);
CREATE INDEX votes_subject ON votes (subject, kind, day);

-- The last daily answer of each hosted MCP server (src/votes.js)
CREATE TABLE mcp_checks (
  server TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  ok INTEGER NOT NULL,                     -- 1: it listed its tools
  tools INTEGER NOT NULL,
  detail TEXT NOT NULL                     -- why not, such as 401 or TimeoutError
);
