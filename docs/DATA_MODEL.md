# Data model

SQLite through `node:sqlite`, one file: `data/openhealth.db`. The schema is [api/schema.sql](../api/schema.sql);
`PRAGMA user_version` is its version (1), and each later change is a numbered file in `api/migrations/`.

Times are UTC epoch milliseconds. Weights in kilograms, pressures in mmHg, heights in centimetres.

## Accounts

`users`, `passkeys`, `invites`, `pairing_codes`, `recovery_codes`, `tokens` and `audit` are openRunning's, which are
openGym's moved to SQLite. `users.id` is random and never changes: it will be the `sub` of the account when
openHealth signs people in to the other apps. The admin's views read only these tables.

## profiles

One row per person: `units`, `birth_date`, `sex` (only for the formulas that need it), `height_cm`,
`goal_weight_kg`.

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
| `weight` | `kg` (required), `fatPct`, `muscleKg`, `waterPct`, `boneKg`, `visceralFat`, `bmrKcal`, `impedance` (ohms, kept as measured) |
| `bp` | `sys`, `dia` (required, `dia` < `sys`), `pulse`, `irregular`, `movement`, `arm` (`left`, `right`) |
| `resting_hr` | `bpm` |
| `spo2` | `pct` |

## changes

Every insert or update of a measurement, in order (triggers). The cursor a phone or a linked app reads changes with.
