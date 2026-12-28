# Roadmap

Where openHealth is going, in order. Version numbers are milestones, not dates.

**Now: v0.3.** The phone reads the devices and Health Connect, sessions and steps too. Next: the links with the sister apps.

## v0.1: The readings, by hand

- [x] Skeleton like openRunning's: `api/` (node:http, node:sqlite), `core/`, `frontend/` (React 19, Vite), `web/` (nginx)
- [x] Accounts from openGym through openRunning: passkeys, optional password, invites (the first one too), recovery
      codes, admin, sign out everywhere, activity log
- [x] Profile: date of birth, sex, height, goal weight, units
- [x] Readings: weight (with body composition), blood pressure, resting heart rate, SpO2; typed in; one reading
      never twice (id or source id), tombstones, change log
- [x] Today: weight trend (Hacker's Diet), BMI, distance to goal; blood-pressure category (ESH 2023) and the 7-day
      home average (135/85)
- [x] Weight and blood-pressure screens: chart, range, list, a reading's details, note, delete
- [x] English and Spanish
- [ ] CI and images on ghcr.io

## v0.2: The phone reads the devices

- [x] Android app (Capacitor), paired with a code or a QR like openRunning's; works without a server too
      (standalone mode, the same `core/`), connecting copies everything up, disconnecting brings it back
- [x] Updates itself from the GitHub releases, as openGym (`scripts/android.sh release`; download QR on the web)
- [x] Blood-pressure monitors with the standard Bluetooth service (0x1810, e.g. Medisana): the stored readings on
      connect, the clock set (Current Time 0x2A2B), pairing when the monitor asks, the user picked on two-user monitors
- [x] Xiaomi body-composition scales (Mi Body Composition Scale 2 and 1): weight and impedance from their
      advertisements, without connecting; composition from the impedance (`core/body.ts`), the impedance kept
- [x] Readings taken without a connection wait on the phone and go up on the next start
- [x] Health Connect: read weight, body fat, blood pressure, resting heart rate and SpO2 from other apps; write what
      came by Bluetooth or was typed in (`clientRecordId` = `openhealth-<id>-<kind>`), so openGym and openNutrition
      read the weigh-ins from there
- [x] Body composition on the Weight screen: what the weight is made of, each measure's change and reference range,
      a chart for each (fat, muscle, water, visceral fat, bone) with its trend
- [x] Health Connect's whole history imported once (with its "past data" permission, asked for again when missing), then only what is new
- [x] The monitor: the Pressure button saves only the latest reading; its whole memory from You → Devices
- [ ] Standard scales (Weight Scale 0x181D: the reader is in `core/gatt.ts`, the app does not scan for them yet);
      other scales through openScale and Health Connect
- [x] Zepp Life's export (BODY csv): the person's weigh-ins with composition, merged with those already here
- [x] Health Connect leaves out what openGym wrote there (it comes from the openGym link)
- [x] Body composition by method: Xiaomi's, Wu 2015 (validated foot-to-foot), Sun 2003 + Janssen; worked out again on
      changing it, Zepp Life's history included (its impedance worked back from its numbers)
- [x] A body filled with the weight's parts (muscle, bone, fat stacked) and one with the water, MuscleMap's outline as openGym draws it
- [x] Ranges: a month, three, a year, everything, or dates of your own (the trend warmed up on the two months before)
- [x] Delete readings one by one or many at once: select some, a whole week or a month; undo for a few seconds
- [x] Share a chart as an image (story or square; dark, light, transparent, or over a photo moved and zoomed into
      place, as openGym's share card), as openRunning shares its activities
- [ ] Steps and active calories from Health Connect (they come with the energy balance, v0.3)
- [ ] Tried with the real scale and monitor

## v0.3: The sister apps

- [x] openGym's weigh-ins: a read-only `ogt_` token (Body weight at See), read on linking and every 6 hours
- [x] Sessions from Health Connect (any app: openGym, openRunning, a watch) with kcal, distance, climb and heart rate,
      and each day's steps and active energy; the Activity tab and a card on Today. One session however it arrives
- [x] Active and total energy a day: Health Connect's total, or basal × the day without exercise (asked in You) + the
      sessions (docs/HEALTH.md#energy)
- [x] The month on a calendar (a dot per sport, shaded by active energy); a day opens with its steps, energy, sessions,
      weigh-in and blood pressure
- [x] Health tab: weight, blood pressure and lab tests together (the ECG will join them)
- [x] Lab tests: a lab's PDF read on the server (never kept) into a draft to check, or typed in; results by section with
      the out-of-range ones marked; each marker over the years against its range
- [x] Without numbers (You, or the eye on each chart): the charts' shape and dates, the weight's way (down, steady, up),
      the composition's levels and ways, no figures
- [ ] openGym's sessions through its link (Workouts at See): volume, sets, the routine
- [ ] openSlope: an integration endpoint like openRunning's (`os_` token, the ski days with runs and vertical)
- [ ] openRunning: its integration endpoint (`openrunning.activities.v1`, built in openRunning, with `kcal` as an
      additive field)
- [ ] openNutrition: its `summary:read` link; energy balance (eaten − basal − active)
- [ ] Calendar of everything, a day's sheet with links to each app; "Connected apps" to see and revoke every link

## v0.4: ECG and bands

- [x] `core/ecg.ts`: filters, R peaks (Pan-Tompkins), heart rate, RR, RMSSD, signal quality; tested on PhysioNet
- [x] Strips stored (`ecg_strips`, samples in `data/ecg/<user>/`), on the phone alone too; Health → ECG
- [x] The strip on ECG paper (25 mm/s, 10 mm/mV)
- [ ] Polar H10: its ECG stream (PMD) read by the phone app, as a strip
- [x] ESP32 firmware (`firmware/ecg/`), for the LilyGO T-Display and the ESP32-C3 SuperMini, configurable for other
      boards (a header and a PlatformIO environment per board): AD8232 at 250/500 Hz, electrodes-off, the standard
      Heart Rate Service (0x180D) and its own documented service for the trace (docs/ECG_BLE.md); battery only
- [x] The app records strips from it: `core/ecgBle.ts`, the Bluetooth plugin, Health → ECG → Record an ECG
- [x] Bands (docs/BANDS.md): a layer that reads any of them, one file per brand; the H59 (LIGE, QWatch Pro), the H59
      Ultra (LIGE, GloryFit) and the Colmi and Yawell rings, ported from Gadgetbridge. Read on opening the app; its alarms, making it buzz to find it, and measuring now
- [x] Sleep by its stages, and heart rate, oxygen, variability and stress through the day; its blood pressure when asked, apart
      from the monitor's
- [ ] Tried with a real H59 Ultra (what 0.4.0 waits for)
- [x] What goes to Health Connect is chosen: heart rate, oxygen, variability, sleep, steps and the scale's composition too
- [ ] Later: reading sleep and heart rate from Health Connect for bands without a driver; the resting heart rate from the
      night's curve
- [ ] Later: upload over Wi-Fi with a device token; Generic Health Sensor (0x1840) once phones and libraries take it

## v0.5: One account for every app

- [ ] openHealth as an OpenID Connect provider (`oidc-provider`): code + PKCE, discovery, JWKS, groups
- [ ] openGym signs in with it (its OIDC client exists: settings only); existing accounts link from their settings
- [ ] openRunning gets the same OIDC client as openGym
- [ ] openNutrition: offer the client upstream, or leave its own sign-in

## Later

- An ESP32 at home that hears the scale and the monitor and uploads without the phone
- A 7-day blood-pressure report for the doctor (PDF)
- Scoped tokens and an MCP server, so an assistant can answer "how was my blood pressure this week?"
