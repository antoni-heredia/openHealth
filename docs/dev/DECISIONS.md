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

**D8. Bands: read by openHealth itself, one file per brand.** The phone talks to the band directly, without its
maker's app or cloud (docs/BANDS.md). Health Connect as the way in was left out: it needs the maker's app and its
account anyway, and gives only what that app chooses to write. The bytes are read in `core/bands/`, as every device's
are, and the radio in Kotlin knows no brand: a band is added without touching the app's native side, and is tested
without a phone. What they give is kept neutral (curves and nights), so changing band changes nothing above.

**D9. The band is read on opening the app, not in the background.** The H59 keeps about a week, so nothing is lost by
opening the app now and then, and there is no service to keep alive, no notification and no battery spent. The phone's
list of alarms is the good one: the band is told when it changed.

**D10. One device a day for each measure.** With two bands the day is the one's that has most of it: never mixed, never
added up. The steps of a band and of Health Connect are the exception: people carry one and then the other, so each
stretch of the day is the one's that counted more in it, the shortest stretch both tell (docs/HEALTH.md).

**D11. A colour is a measure, and the interface is ink.** With ten measures on one screen, an accent of its own for the
buttons was one more colour that meant nothing, and measures sharing one could not be told apart. Now each has its own
everywhere and nothing else is coloured (docs/dev/DESIGN_SYSTEM.md).

**D12. Today's cards belong to the person, not to the device.** Which show and their order are in the profile
(`today_cards`), so choosing on the phone changes the web too. The server only checks their shape: a card it does not know is
kept, so a newer app loses nothing on an older server, and a card that arrives later finds its place by itself.

**D13. Each device has the whole account, and the server still decides.** With the server down the app threw people out, when
what they had just measured mattered most. As in openRunning, the screens now read a copy on the device and changes go up
later. Not its code as it is, though: there, what is here and not on the server was lost and is sent again; here the server
may have it under another id or have said no, so the device takes the server's row. What the server deleted without a trace
(a band's data, a stretch of sleep joined to another) now leaves a mark for the same reason (docs/ARCHITECTURE.md#without-the-server).
