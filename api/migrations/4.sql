-- 4: training sessions (core/sessions.ts) and the days' steps and active energy, from Health Connect and the
-- sister apps; openSlope joins the apps a link can be to.

CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sport       TEXT NOT NULL,
  start_at    INTEGER NOT NULL,
  end_at      INTEGER NOT NULL,
  tz          TEXT,
  title       TEXT NOT NULL DEFAULT '',
  kcal        REAL,
  distance_m  REAL,
  elev_gain_m REAL,
  hr_avg      REAL,
  hr_max      REAL,
  details     TEXT NOT NULL DEFAULT '{}',
  source      TEXT NOT NULL CHECK (source IN ('healthconnect', 'opengym', 'openrunning', 'openslope', 'manual')),
  source_ref  TEXT,
  origin      TEXT,
  app_ref     TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE UNIQUE INDEX sessions_source ON sessions (user_id, source, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX sessions_user ON sessions (user_id, start_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX sessions_app ON sessions (user_id, app_ref) WHERE app_ref IS NOT NULL;

CREATE TABLE daily_activity (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day         TEXT NOT NULL,
  steps       INTEGER,
  active_kcal INTEGER,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE links_v4 (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app          TEXT NOT NULL CHECK (app IN ('opengym', 'openrunning', 'openslope', 'opennutrition')),
  url          TEXT NOT NULL,
  token        TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  last_sync_at INTEGER,
  last_error   TEXT,
  PRIMARY KEY (user_id, app)
);
INSERT INTO links_v4 SELECT user_id, app, url, token, created_at, last_sync_at, last_error FROM links;
DROP TABLE links;
ALTER TABLE links_v4 RENAME TO links;
