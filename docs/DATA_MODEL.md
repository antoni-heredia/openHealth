# Data model

SQLite through `node:sqlite`, one file: `data/openhealth.db`. The schema is [api/schema.sql](../api/schema.sql);
`PRAGMA user_version` is its version (3), and each later change is a numbered file in `api/migrations/`.

Times are UTC epoch milliseconds. Weights in kilograms, pressures in mmHg, heights in centimetres.

## Accounts

`users`, `passkeys`, `invites`, `pairing_codes`, `recovery_codes`, `tokens` and `audit` are openRunning's, which are
openGym's moved to SQLite. `users.id` is random and never changes: it will be the `sub` of the account when
openHealth signs people in to the other apps. The admin's views read only these tables.

## profiles

One row per person: `units`, `birth_date`, `sex` (only for the formulas that need it), `height_cm`,
`goal_weight_kg`, `composition_method` (`xiaomi`, `wu2015`, `sun2003`: docs/HEALTH.md#body-composition). Changing the
method, the height, the sex or the date of birth works out again every weigh-in that has an impedance.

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
`docker compose exec -T -u node api node api/import-zepp.js "name" Europe/Madrid < BODY_….csv`; on the web, You → Import.

## changes

Every insert or update of a measurement, in order (triggers). The cursor a phone or a linked app reads changes with.
