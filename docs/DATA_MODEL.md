# Data model

SQLite through `node:sqlite`, one file: `data/openhealth.db`. The schema is [api/schema.sql](../api/schema.sql);
`PRAGMA user_version` is its version (12), and each later change is a numbered file in `api/migrations/`.

Times are UTC epoch milliseconds. Weights in kilograms, pressures in mmHg, heights in centimetres.

## Accounts

`users`, `passkeys`, `invites`, `pairing_codes`, `recovery_codes`, `tokens` and `audit` are openRunning's, which are
openGym's moved to SQLite. `users.id` is random and never changes: it will be the `sub` of the account when
openHealth signs people in to the other apps. The admin's views read only these tables.

## profiles

One row per person: `units`, `birth_date`, `sex` (only for the formulas that need it), `height_cm`,
`goal_weight_kg`, `composition_method` (`xiaomi`, `wu2015`, `sun2003`: docs/HEALTH.md#body-composition). Changing the
method, the height, the sex or the date of birth works out again every weigh-in that has an impedance.

`today_cards` is which cards Today shows and in what order (`core/today.ts`), as JSON `{ order, hidden }`: `order` has every
card, shown or not; null is the order they come in. It is the person's, not the device's: the app and the web show the same. A
card the server does not know is kept as it is, so a newer app loses nothing.

`activity_goals` is the goals of Activity's rings (`core/rings.ts`), as JSON `{ move, points, steps }`: active kcal a day
(null: the median of the last four weeks), cardio points a week and steps a day; null, the usual ones.

## measurements

One reading of the body.

| Column | |
|---|---|
| `id` | uuid, made where the reading was taken (phone, device, browser): a retried upload is the same reading |
| `type` | `weight`, `bp`, `resting_hr`, `spo2` |
| `at`, `tz` | when, and the IANA zone where (the day it belongs to, morning or evening) |
| `value` | JSON, by type (below) |
| `source` | `manual`, `ble`, `healthconnect`, `opengym`, `device`, `import` |
| `source_ref` | the source's own id (a Health Connect record, a monitor's memory slot). With `source`, unique per person: read again, it is not added twice |
| `device`, `note` | the device's name; the person's note |
| `deleted_at` | a tombstone: a deleted reading read again from its source is not brought back |

`value` by type, as `core/measurements.ts` checks it (unknown keys are dropped, numbers rounded):

| Type | Fields |
|---|---|
| `weight` | `kg` (required), `fatPct`, `muscleKg`, `waterPct`, `boneKg`, `visceralFat`, `bmrKcal`, `impedance` (ohms, as measured or worked back from Zepp's numbers), `method` (how the composition was worked out: a method, or `zepp`) |
| `bp` | `sys`, `dia` (required, `dia` < `sys`), `pulse`, `irregular`, `movement`, `arm` (`left`, `right`) |
| `resting_hr` | `bpm` |
| `spo2` | `pct` |

## sessions

Training sessions (`core/sessions.ts`): gym, runs, rides, ski days, a watch's workouts. openHealth is not their owner:
it keeps a summary — sport, start and end, title, active kcal, distance, climb, heart rate (average and maximum) and
`details`, a small JSON of what only the session's own app knows (a workout's volume and sets, a ski day's runs and
vertical). Sports: `strength`, `run`, `walk`, `hike`, `ride`, `swim`, `ski`, `snowboard`, `yoga`, `hiit`, `row`, `other`.

Where one came from: `source` (`healthconnect`, or the app's own link: `opengym`, `openrunning`, `openslope`) and
`source_ref` (its id there; the pair is unique), `origin` (the Android package that wrote it to Health Connect) and
`app_ref`, the session in the app that owns it (`opengym:w-<id>`, `openrunning:<uuid>`, `openslope:<uuid>`, read from the
Health Connect record's `clientRecordId`). The same session arriving twice is kept once (`sessionDecision`):

- the same source and id: updated (edited in its app), unless it was deleted here — a deleted one never comes back;
- the same `app_ref`: the app's own link wins over Health Connect's copy, which is marked deleted when the link's arrives;
- the same app, the same sport, starting within 2 minutes: an app that wrote it twice, skipped.

What another app noticed by itself while one of ours was recording (Google Fit writes its own run over openRunning's) is
stored but not shown, counted or listed (`withoutCopies`): a Health Connect session without `app_ref`, with half of its time
or more inside one that has it, of the same sport or both on foot. `GET /api/v1/sessions/{id}` still answers it.

The phone reads Health Connect from the last read on (or everything, the first time and on `Import the whole
history`); a Health Connect session that started in that stretch and is not there any more was deleted there, and goes
here too (`prune`). Over each session Health Connect adds up kcal, distance, climb and heart rate from every app (a
watch's heart rate for a workout logged in openGym), without counting a source twice.

## daily_activity

Each day's `steps` and `active_kcal` (YYYY-MM-DD where the person was), as Health Connect adds them up from every other app
(the steps openHealth itself writes there are left out). The latest read wins. A band's own count is not here but in its
`steps` curve, and Health Connect's through the day in `steps_hc`: a day shows the higher of the two in each stretch
(`stepsTogether`), or this total when it is higher (`withBandSteps`), never both added.

## lab_reports

A lab report of a day (`core/labs.ts`): `date`, `title`, `note`, `source` (`pdf` or `manual`) and `results`, JSON:
`[{ marker, name, section, value, text, unit, refLow, refHigh, refNote, marked }]`. The PDF a report was read from is not
kept. Deleted ones are tombstones (`deleted_at`).

## ecg_strips

A single-lead ECG strip (`core/ecg.ts`): `start_at`, `duration_ms`, `hz`, `unit_uv` (µV per sample unit), `lead`,
`source` (`esp32`, `polar`, `import`), `device`, `note`, `lead_off` (the share of the strip with an electrode off, as the
device said) and `summary`, JSON, what `analyseEcg` found when it arrived: `{ hr, beats, rrMs, rmssd, sdnn, quality, sqi,
offRhythm, peaks }`. The samples are not in the table: `data/ecg/<user>/<id>.i16.gz`, int16 little-endian, gzipped
(a 30 s strip at 500 Hz is 30 kB raw). Deleted ones are tombstones; their file stays until the account goes.

## curves

What a band measures through the day (`core/curves.ts`): one row per person, `metric`, `day` (where the person was) and
`device` (the band's Bluetooth name).

| Column | |
|---|---|
| `metric` | `hr` (bpm), `spo2` and `spo2_low` (%, the mean and the lowest of each stretch), `hrv` (ms), `stress` (1–100, the band's own scale), `temp` (°C at the skin), `bp_sys` and `bp_dia` (mmHg, a band's estimate without a cuff, at the same minutes: never in `measurements`), `steps`, `steps_hc` (Health Connect's every quarter of an hour, device `Health Connect`: no band's, so not in the latest), `walk_min` and `run_min` (minutes of each hour walking and running), `awake` (1 at each minute the phone app came to the front, device `phone`: the person was awake then, for the nights' ends; not in the latest). Not checked by the table: a new one is a line in `METRICS` |
| `tz` | the zone the band's clock was in; bands keep local times without one |
| `points` | JSON, `[[minute since the epoch, value], …]` in order |
| `n`, `min`, `max`, `avg`, `sum` | the day in five numbers, so a list of months reads no points |

Reading a band again lays its points over the day's, minute by minute: nothing is added twice and nothing goes
(`mergeDay`). A day with two bands answers the one with more points (`bestCurves`); they are never mixed.

## sleeps

A stretch of sleep, a night or a nap (`core/sleep.ts`): `start_at`, `end_at`, `tz`, `device`, `day` (the one the person woke
up in) and `stages`, JSON, `[[minutes, deep | light | rem | awake | asleep], …]` from the start. One that overlaps another of
the same device replaces it (a night read half way, and then whole); a deleted one (`deleted_at`) is not brought back by
reading the band again (`sleepDecision`). Forgetting a band with its data deletes its rows here and in `curves` for good.
`own_start` and `own_end`: when the person says they fell asleep and woke up, set on every stretch of a night at once
(`POST /api/v1/sleeps/times`); reading the band again leaves them. A night as answered (`GET /api/v1/sleeps`, the vitals) is
worked out from these rows each time: stretches near each other joined (`parts`), its ends corrected by the pulse and the
app's open minutes, or set by the person's own times (`band` is what the band said, `fixed` what moved it); see
[HEALTH.md](HEALTH.md#sleep).

## dropped

What was deleted for good without a tombstone of its own: `kind` (`curves`, `sleeps`), `key` (a curve's `metric|day|device`, a
sleep's id) and `at`. Written when a band is forgotten with its data and when a stretch of sleep goes into another one. A
device that keeps its own copy of the account ([ARCHITECTURE.md](ARCHITECTURE.md#without-the-server)) learns from it that
they went, instead of taking them for lost and sending them again. A sleep with one of these ids is not taken back; a curve is
when a band is read anew, and then its mark goes.

## links

The sister apps openHealth reads, one row per person and app: `url` (https, a public name) and `token`, the other app's
own scoped, read-only token (openGym's `ogt_` with Body weight at See). The token never leaves the server. `last_sync_at`
and `last_error` (`revoked`, `unreachable`, `not-opengym`) say how the last read went.

openGym's weigh-ins come in through `core/opengym.ts`: one it read from Health Connect keeps that record's id
(source `healthconnect`), so the phone reading the same record adds nothing; a typed one is source `opengym`, named by
its day and id.

## Imports

`api/imports.js` brings in other apps' exports, today Zepp Life's `BODY/BODY_<n>.csv` (`core/zepp.ts`): source `import`,
`sourceRef` `zepp-<epoch ms>`. The export holds every profile of the Zepp account, so only the person's rows are kept
(by the height of their profile). A weigh-in within 3 minutes and 0.25 kg of one already here (Health Connect, the
scale) is the same one: it gets the composition it lacks instead of a second reading. On the server:
`docker compose exec -T -u node api node api/import-zepp.js "name" Europe/Madrid < BODY_….csv`; on the web, You → Connected apps and import.

## changes

Every insert or update of a measurement, in order (triggers). The cursor a phone or a linked app reads changes with.
