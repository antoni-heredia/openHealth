-- 6: lab tests (core/labs.ts): a report of a day with its results as JSON. The lab's PDF is read and dropped, never kept.
CREATE TABLE lab_reports (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,
  title      TEXT NOT NULL DEFAULT '',
  note       TEXT NOT NULL DEFAULT '',
  source     TEXT NOT NULL CHECK (source IN ('pdf', 'manual')),
  results    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX lab_reports_user ON lab_reports (user_id, date DESC) WHERE deleted_at IS NULL;
