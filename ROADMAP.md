# Roadmap

Where openHealth is going, in order. Version numbers are milestones, not dates.

**Now: v0.1.**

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

- [ ] Android app (Capacitor), paired with a code like openRunning's; works without a server too (standalone mode,
      the same `core/`), connecting copies everything up, disconnecting brings it back
- [ ] Blood-pressure monitors with the standard Bluetooth service (0x1810, e.g. Medisana): the stored readings on
      connect, the time set
- [ ] Xiaomi body-composition scales (Mi Body Composition Scale 2 and 1): weight and impedance from their
      advertisements, without connecting; composition from the impedance (`core/body.ts`), the impedance kept
- [ ] Standard scales (0x181D / 0x181B); other scales through openScale and Health Connect
- [ ] Health Connect: read weight, body fat, blood pressure, resting heart rate, SpO2, steps, active calories;
      write what came by Bluetooth (`clientRecordId` = `openhealth-<id>`), so openGym and openNutrition read the
      weigh-ins from there

## v0.3: The sister apps

- [ ] openGym: a read-only `ogt_` token (Workouts, Body weight), sessions on the calendar
- [ ] openRunning: its integration endpoint (`openrunning.activities.v1`, built in openRunning, with `kcal` as an
      additive field)
- [ ] openNutrition: its `summary:read` link; energy balance (eaten − basal − active)
- [ ] Calendar of everything, a day's sheet with links to each app; "Connected apps" to see and revoke every link

## v0.4: ECG

- [ ] ESP32 + AD8232 firmware (`firmware/ecg/`): 30 s strips at 500 Hz, Wi-Fi, paired with a code, queue on flash
- [ ] Upload route for paired devices; strips in `data/ecg/<user>/`
- [ ] `core/ecg.ts`: filters, R peaks (Pan-Tompkins), heart rate, RR, RMSSD, signal quality; tested on PhysioNet
- [ ] The strip on ECG paper (25 mm/s, 10 mm/mV)

## v0.5: One account for every app

- [ ] openHealth as an OpenID Connect provider (`oidc-provider`): code + PKCE, discovery, JWKS, groups
- [ ] openGym signs in with it (its OIDC client exists: settings only); existing accounts link from their settings
- [ ] openRunning gets the same OIDC client as openGym
- [ ] openNutrition: offer the client upstream, or leave its own sign-in

## Later

- An ESP32 at home that hears the scale and the monitor and uploads without the phone
- A 7-day blood-pressure report for the doctor (PDF)
- Scoped tokens and an MCP server, so an assistant can answer "how was my blood pressure this week?"
