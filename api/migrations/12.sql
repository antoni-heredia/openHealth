-- 12: what was deleted for good without leaving its own tombstone (a band forgotten with its data, a stretch of sleep that
-- went into another), so that a device that still holds it learns it went instead of sending it again (api/sync.js).
CREATE TABLE dropped (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL CHECK (kind IN ('curves', 'sleeps')),
  key     TEXT NOT NULL,
  at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, key)
) WITHOUT ROWID;
-- What changed lately, and each curve's version, without reading the points of every one.
CREATE INDEX IF NOT EXISTS curves_changed ON curves (user_id, updated_at);
