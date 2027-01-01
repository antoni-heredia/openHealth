-- openHealth database, schema version 12 (api/migrations/ brings older databases here).
--
-- SQLite through node:sqlite (Node 24). api/db.js applies this file to an empty database; every later change is a
-- numbered migration in api/migrations/ and bumps PRAGMA user_version. docs/DATA_MODEL.md explains each table.
--
-- Conventions: times are UTC epoch milliseconds (INTEGER). Weights in kilograms, pressures in mmHg, heights in
-- centimetres. JSON columns hold small values only.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- ---------- Accounts (the model and the code come from openGym) ----------

CREATE TABLE users (
  id            TEXT PRIMARY KEY,                 -- random, 16 bytes base64url
  handle        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name  TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  password_hash TEXT,                             -- scrypt, only when PASSWORD_LOGIN is on
  session_version INTEGER NOT NULL DEFAULT 0,     -- bumped by "sign out everywhere": old sessions stop verifying
  created_at    INTEGER NOT NULL,
  disabled_at   INTEGER,
  owner         INTEGER NOT NULL DEFAULT 0        -- 1: the admin who made the instance (one at a time)
);

CREATE TABLE passkeys (
  id           TEXT PRIMARY KEY,                  -- credential id, base64url
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key   BLOB NOT NULL,
  counter      INTEGER NOT NULL DEFAULT 0,
  transports   TEXT,                              -- JSON array
  name         TEXT,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE TABLE invites (
  code       TEXT PRIMARY KEY,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  used_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  used_at    INTEGER
);

-- One-time codes, valid 10 minutes: pair a phone ('device') or link another app such as openGym
-- ('integration', with its scopes) or an ESP32 ('device' too, with its own scopes). Only a hash is stored.
CREATE TABLE pairing_codes (
  code_hash  TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('device', 'integration')),
  scopes     TEXT NOT NULL DEFAULT '[]',          -- JSON array, e.g. ["activities:read"]
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);

-- A one-time way back in for someone who lost every passkey: made by an admin or by recover.js on the server,
-- valid 24 hours, only a hash is stored. Making one signs the account out everywhere.
CREATE TABLE recovery_codes (
  code_hash  TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,   -- null: made on the server by recover.js
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);
CREATE INDEX recovery_codes_user ON recovery_codes (user_id);

-- Bearer tokens: phones and gadgets ('device'), linked apps ('integration', prefix oh_) and tokens made by hand
-- ('personal'). Only a hash is stored; the token is shown once.
CREATE TABLE tokens (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL CHECK (kind IN ('device', 'integration', 'personal')),
  app          TEXT,                              -- 'opengym', 'android', …
  scopes       TEXT NOT NULL,                     -- JSON array; device tokens: ["*"]
  name         TEXT,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at   INTEGER
);

-- ---------- The person ----------

-- users.id is random and never changes: it is the account's `sub` when openHealth signs people in to the other
-- apps (OpenID Connect, ROADMAP.md). Never reuse or rewrite it.

CREATE TABLE profiles (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  units          TEXT NOT NULL DEFAULT 'metric' CHECK (units IN ('metric', 'imperial')),
  birth_date     TEXT,                            -- YYYY-MM-DD: the age follows it (body composition, BMR)
  sex            TEXT CHECK (sex IN ('f', 'm')),  -- only for the formulas that need it (composition, BMR)
  height_cm      REAL,
  goal_weight_kg REAL,
  composition_method TEXT NOT NULL DEFAULT 'xiaomi'  -- how composition comes from the impedance (core/body.ts)
                 CHECK (composition_method IN ('xiaomi', 'wu2015', 'sun2003')),
  activity_level TEXT                               -- a day without exercise (core/energy.ts), for the energy estimate
                 CHECK (activity_level IN ('sedentary', 'light', 'active', 'heavy')),
  updated_at     INTEGER NOT NULL,
  today_cards    TEXT,                              -- JSON { order, hidden }: the cards of Today (core/today.ts); null, as they come
  activity_goals TEXT                               -- JSON { move, points, steps }: the goals of Activity's rings (core/rings.ts); null, the usual
);

-- ---------- Measurements ----------

-- One reading of the body: a weigh-in (with its composition when the scale gives one), a blood pressure, a
-- resting heart rate, an oxygen saturation. core/measurements.ts checks each type's value; docs/DATA_MODEL.md lists them.
CREATE TABLE measurements (
  id          TEXT PRIMARY KEY,                   -- uuid, made where it was read (phone, gadget, server): a retried
                                                  -- upload is the same measurement
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('weight', 'bp', 'resting_hr', 'spo2')),
  at          INTEGER NOT NULL,                   -- when it was taken
  tz          TEXT,                               -- IANA zone where it was taken (morning or evening reading)
  value       TEXT NOT NULL,                      -- JSON, by type: { kg, fatPct, … } · { sys, dia, pulse, … } · { bpm } · { pct }
  source      TEXT NOT NULL CHECK (source IN ('manual', 'ble', 'healthconnect', 'opengym', 'device', 'import')),
  source_ref  TEXT,                               -- the source's own id: reading it again never adds a second
  device      TEXT,                               -- "Mi Body Composition Scale 2", "Medisana BU 546"
  note        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER                             -- tombstone, so a phone or a linked app learns it went
);
CREATE UNIQUE INDEX measurements_source ON measurements (user_id, source, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX measurements_user ON measurements (user_id, type, at DESC) WHERE deleted_at IS NULL;

-- Every change to a measurement, in order: the cursor phones and linked apps read with.
CREATE TABLE changes (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        TEXT NOT NULL,
  measurement_id TEXT NOT NULL,
  at             INTEGER NOT NULL
);
CREATE INDEX changes_user ON changes (user_id, seq);
CREATE TRIGGER measurements_ins AFTER INSERT ON measurements BEGIN
  INSERT INTO changes (user_id, measurement_id, at) VALUES (NEW.user_id, NEW.id, NEW.updated_at);
END;
CREATE TRIGGER measurements_upd AFTER UPDATE ON measurements BEGIN
  INSERT INTO changes (user_id, measurement_id, at) VALUES (NEW.user_id, NEW.id, NEW.updated_at);
END;

-- ---------- Sessions and days ----------

-- A training session (core/sessions.ts): gym, a run, a ski day, a watch's workout. A summary of it, from Health Connect
-- or from the app that owns it (app_ref says which session there: the same one arriving both ways is kept once).
CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sport       TEXT NOT NULL,                      -- strength, run, walk, hike, ride, swim, ski, snowboard, yoga, hiit, row, other
  start_at    INTEGER NOT NULL,
  end_at      INTEGER NOT NULL,
  tz          TEXT,
  title       TEXT NOT NULL DEFAULT '',
  kcal        REAL,                               -- active energy
  total_kcal  REAL,                               -- active + basal, when an app saved it (a watch)
  distance_m  REAL,
  elev_gain_m REAL,
  hr_avg      REAL,
  hr_max      REAL,
  details     TEXT NOT NULL DEFAULT '{}',         -- JSON, what only its app knows (a workout's volume, a ski day's runs)
  source      TEXT NOT NULL CHECK (source IN ('healthconnect', 'opengym', 'openrunning', 'openslope', 'manual')),
  source_ref  TEXT,                               -- the source's id: Health Connect's record id, the app's own
  origin      TEXT,                               -- the Android package that wrote it to Health Connect
  app_ref     TEXT,                               -- opengym:w-<id>, openrunning:<uuid>, openslope:<uuid>
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER                             -- tombstone: deleted here, or superseded by its app's own copy
);
CREATE UNIQUE INDEX sessions_source ON sessions (user_id, source, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX sessions_user ON sessions (user_id, start_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX sessions_app ON sessions (user_id, app_ref) WHERE app_ref IS NOT NULL;

-- A day's steps and active energy, as Health Connect adds them up (every app, without counting twice).
CREATE TABLE daily_activity (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day         TEXT NOT NULL,                      -- YYYY-MM-DD where the person was
  steps       INTEGER,
  active_kcal INTEGER,
  total_kcal  INTEGER,                            -- basal + active, when an app saved it (otherwise core/energy.ts estimates it)
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);

-- ---------- Lab tests ----------

-- A lab report of a day (core/labs.ts): its results as JSON, each a marker with its value, unit and the lab's range. Read
-- from the lab's PDF (which is dropped, never kept) and checked by the person, or typed in.
CREATE TABLE lab_reports (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,                       -- YYYY-MM-DD of the sample
  title      TEXT NOT NULL DEFAULT '',
  note       TEXT NOT NULL DEFAULT '',
  source     TEXT NOT NULL CHECK (source IN ('pdf', 'manual')),
  results    TEXT NOT NULL,                       -- JSON: [{ marker, name, section, value, text, unit, refLow, refHigh, refNote, marked }]
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX lab_reports_user ON lab_reports (user_id, date DESC) WHERE deleted_at IS NULL;

-- ---------- ECG ----------

-- A single-lead ECG strip (core/ecg.ts): what it says, analysed when it arrived; its samples compressed in
-- data/ecg/<user>/<id>.i16.gz (int16 little-endian, unit_uv µV each), so this table stays small.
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
  lead_off    REAL NOT NULL DEFAULT 0,                -- share of the strip with an electrode off (the device says it)
  summary     TEXT NOT NULL,                          -- JSON: core/ecg.ts EcgSummary (rate, RR, RMSSD, SDNN, quality, peaks)
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE INDEX ecg_strips_user ON ecg_strips (user_id, start_at DESC) WHERE deleted_at IS NULL;

-- ---------- What a band measures ----------

-- A device's curve of a day (core/curves.ts): heart rate, oxygen, HRV, stress, temperature, steps, a point every few
-- minutes. Whatever a band gives fits: a new metric is a line in core/curves.ts, not a migration. The five numbers beside
-- the points let a list of months read none of them.
CREATE TABLE curves (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  metric     TEXT NOT NULL,                       -- hr, spo2, spo2_low, hrv, stress, temp, bp_sys, bp_dia, steps, steps_hc, walk_min, run_min
  day        TEXT NOT NULL,                       -- YYYY-MM-DD where the person was
  device     TEXT NOT NULL,                       -- the band's Bluetooth name
  tz         TEXT NOT NULL,                       -- IANA zone the band's clock was in
  points     TEXT NOT NULL,                       -- JSON: [[minute since the epoch, value], …] in order
  n          INTEGER NOT NULL,
  min        REAL NOT NULL,
  max        REAL NOT NULL,
  avg        REAL NOT NULL,
  sum        REAL NOT NULL,                       -- the day's steps
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, metric, day, device)
) WITHOUT ROWID;
CREATE INDEX curves_changed ON curves (user_id, updated_at); -- GET /api/v1/sync: each one's version, without reading its points

-- A stretch of sleep (core/sleep.ts): the night, or a nap, and its stages as the band estimates them.
CREATE TABLE sleeps (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        TEXT NOT NULL,                       -- YYYY-MM-DD the person woke up in
  start_at   INTEGER NOT NULL,
  end_at     INTEGER NOT NULL,
  tz         TEXT NOT NULL,
  stages     TEXT NOT NULL DEFAULT '[]',          -- JSON: [[minutes, deep | light | rem | awake | asleep], …] from the start
  device     TEXT NOT NULL,
  own_start  INTEGER,                             -- when the person says they fell asleep and woke up, over the band's
  own_end    INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER                              -- tombstone: reading the band again does not bring it back
);
CREATE INDEX sleeps_user ON sleeps (user_id, day);

-- What was deleted for good without a tombstone of its own (a band forgotten with its data, a stretch of sleep that went
-- into another): a device that still holds it learns it went (GET /api/v1/sync) instead of sending it again.
CREATE TABLE dropped (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL CHECK (kind IN ('curves', 'sleeps')),
  key     TEXT NOT NULL,                          -- a curve's metric|day|device, a sleep's id
  at      INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, key)
) WITHOUT ROWID;

-- ---------- Links to the sister apps ----------

-- The address and the scoped, read-only token openHealth reads another app with (openGym's ogt_ token). The token
-- never leaves the server: not in an answer, not in a log.
CREATE TABLE links (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app          TEXT NOT NULL CHECK (app IN ('opengym', 'openrunning', 'openslope', 'opennutrition')),
  url          TEXT NOT NULL,
  token        TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  last_sync_at INTEGER,
  last_error   TEXT,
  PRIMARY KEY (user_id, app)
);

-- ---------- Housekeeping ----------

-- Sign-ins, pairings, token use, deletions: the instance's activity log, as in openGym.
CREATE TABLE audit (
  id      INTEGER PRIMARY KEY,
  at      INTEGER NOT NULL,
  user_id TEXT,
  action  TEXT NOT NULL,
  detail  TEXT,
  ip      TEXT
);
CREATE INDEX audit_at ON audit (at);
