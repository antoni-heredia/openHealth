-- 8: what a band measures (core/curves.ts, core/sleep.ts): its curves, a row per device, metric and day, and its nights.
CREATE TABLE curves (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  metric     TEXT NOT NULL,
  day        TEXT NOT NULL,
  device     TEXT NOT NULL,
  tz         TEXT NOT NULL,
  points     TEXT NOT NULL,
  n          INTEGER NOT NULL,
  min        REAL NOT NULL,
  max        REAL NOT NULL,
  avg        REAL NOT NULL,
  sum        REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, metric, day, device)
) WITHOUT ROWID;

CREATE TABLE sleeps (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        TEXT NOT NULL,
  start_at   INTEGER NOT NULL,
  end_at     INTEGER NOT NULL,
  tz         TEXT NOT NULL,
  stages     TEXT NOT NULL DEFAULT '[]',
  device     TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX sleeps_user ON sleeps (user_id, day);
