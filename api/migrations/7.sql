-- 7: ECG strips (core/ecg.ts): what each says, here; its samples compressed in data/ecg/<user>/<id>.i16.gz.
CREATE TABLE ecg_strips (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_at    INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  hz          REAL NOT NULL,
  unit_uv     REAL NOT NULL,
  lead        TEXT NOT NULL DEFAULT 'I',
  source      TEXT NOT NULL CHECK (source IN ('esp32', 'polar', 'import')),
  device      TEXT,
  note        TEXT NOT NULL DEFAULT '',
  lead_off    REAL NOT NULL DEFAULT 0,
  summary     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE INDEX ecg_strips_user ON ecg_strips (user_id, start_at DESC) WHERE deleted_at IS NULL;
