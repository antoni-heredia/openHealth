# Decisions

**D1. A sister app built like openRunning.** Same stack (node:http, node:sqlite, React, nginx, later Capacitor), the
accounts copied from openRunning (which ported them from openGym). One way of doing things across the family.

**D2. Centralise, don't duplicate.** Each app keeps its data: training in openGym, runs in openRunning, food in
openNutrition. openHealth reads them through their own integration contracts (openGym's
`docs/dev/SISTER_APPS.md`) and keeps no editable copy. It owns only what none of them keeps: body readings, ECG.
Weigh-ins reach openGym and openNutrition through Health Connect (they already read it), not through their APIs.

**D3. Readings, not records per field.** One `measurements` table with a JSON value per type: a scale's weigh-in
with its composition is one reading, a monitor's systolic, diastolic and pulse are one reading. Adding a type is a
check in `core/measurements.ts`, not a migration.

**D4. A reading is never stored twice.** The id is made where the reading is taken; a source's own id (`source_ref`)
is unique per person and source. Deletions are tombstones, so a source read again does not bring a reading back.

**D5. The admin never sees health data.** Admin routes work on accounts only.

**D6. openHealth will be the sign-in of the family (OpenID Connect).** Planned for v0.5 with `oidc-provider` (panva,
MIT, certified) rather than a hand-written provider. To make that painless, from v0.1: multi-user with invites,
`users.id` stable (the future `sub`), `ORIGIN` fixed (passkeys are bound to it). openGym is already an OIDC client;
existing accounts link openHealth from their settings and keep their profile; each app keeps its own sign-in as a
fallback, so openHealth being down never locks anyone out of a session they have.

**D7. Devices: standard Bluetooth first.** The blood-pressure monitor uses the standard service (0x1810). Xiaomi's
body-composition scales broadcast weight and impedance in their advertisements (read without connecting); the
composition is worked out from the impedance with published formulas and the impedance is kept. Other scales go
through openScale and Health Connect.
