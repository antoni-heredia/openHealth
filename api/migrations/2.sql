-- 2: links to the sister apps (openGym first): the address and the scoped token openHealth reads them with.
CREATE TABLE links (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app          TEXT NOT NULL CHECK (app IN ('opengym', 'openrunning', 'opennutrition')),
  url          TEXT NOT NULL,
  token        TEXT NOT NULL,                     -- the other app's scoped, read-only token: never in an answer or a log
  created_at   INTEGER NOT NULL,
  last_sync_at INTEGER,
  last_error   TEXT,
  PRIMARY KEY (user_id, app)
);
