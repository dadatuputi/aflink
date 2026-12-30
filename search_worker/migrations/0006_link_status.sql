-- Whether a link seems to be down, kept by the heartbeat in src/status.js.
-- Times are milliseconds since 1970; 0 means none.
CREATE TABLE link_status (
  link   TEXT PRIMARY KEY,               -- contentId
  state  TEXT NOT NULL DEFAULT 'up',     -- up, checking, down, or reported (said by visitors, not checked)
  since  INTEGER NOT NULL DEFAULT 0,     -- when the trouble was first seen
  fails  INTEGER NOT NULL DEFAULT 0,     -- failed checks in a row
  oks    INTEGER NOT NULL DEFAULT 0,     -- good checks in a row while down
  opened INTEGER NOT NULL DEFAULT 0,     -- visitors who said a reported link opened
  due    INTEGER NOT NULL DEFAULT 0,     -- the next check, or when a report mark runs out
  rest   INTEGER NOT NULL DEFAULT 0,     -- reports start no check before this
  seen   INTEGER NOT NULL DEFAULT 0      -- when a check last got a good answer
);
CREATE INDEX link_status_due ON link_status (due);

-- What the heartbeat remembers between beats
CREATE TABLE heartbeat (
  name  TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
