# AGENTS.md

Guidance for AI coding agents (and a quick map for people) working in this repository.

## What this is

openHealth is the self-hosted hub of the openGym family: body readings (weight and composition, blood pressure,
resting heart rate, SpO2, later an ESP32 ECG) plus, once linked, openGym's training, openRunning's runs and
openNutrition's food on one screen. Later it is also the single sign-in (OpenID Connect provider) of those apps.
**Status: v0.3 released, v0.4 in betas** ([ROADMAP.md](ROADMAP.md), [CHANGELOG.md](CHANGELOG.md)).

It follows openRunning, which follows openGym: when in doubt about layout, naming, style or behaviour, do what
they do, and read the matching openRunning file first (`~/src/openRunning` on the server).

## Layout

```
core/       shared TypeScript, no dependencies: measurements.ts (types, checks), health.ts (blood-pressure categories,
            weight trend, BMI, age), summary.ts (what Today asks for), today.ts (its cards), profile.ts; gatt.ts (standard Bluetooth health
            devices), xiaomi.ts (the scale's advertisements), body.ts (composition from impedance);
            curves.ts and sleep.ts (what a band measures), bands/ (a driver per brand of band: docs/BANDS.md). Erasable syntax only: Node 24 runs it
            as it is, Vite bundles it. Tests: *.test.ts with node:test
api/        server.js (node:http, routes as keys of one object), db.js (node:sqlite), auth.js and friends (ported
            from openGym through openRunning), profile.js, measurements.js; schema.sql, openapi.yaml; test/
frontend/   React 19 + Vite + TypeScript: src/views (one per screen), src/components, src/lib, api.ts, endpoints.ts
            src/lib/local.ts answers the api's routes on the device; lib/replica.ts is the device's copy of a server's
            account, which every screen reads and writes (docs/ARCHITECTURE.md#without-the-server); lib/sync.ts moves a
            phone on its own to a server and back, lib/devices.ts turns the radio's bytes into readings, lib/native.ts is the bridge
frontend/android/  the Capacitor app; its Kotlin in app/src/main/java/com/toniheredia/openhealth/: ble/ (the scale's
            advertisements, the monitor's GATT, a plain radio for the bands; raw bytes only, read in core/) and health/ (Health Connect)
firmware/ecg/  the ECG device (ESP32 + AD8232, PlatformIO): one environment and one boards/<board>.h per board;
            src/protocol.h is docs/ECG_BLE.md in C; its own version (OH_FW_VERSION), images on every release
web/        nginx image: builds the frontend, serves it at BASE_PATH, proxies /api
docs/       guides; docs/dev/ design notes (DESIGN_SYSTEM.md before touching a screen: a colour means a measure)
```

## Commands

```sh
cp .env.example .env && docker compose up -d --build              # the whole stack on WEB_PORT
docker run --rm -u 1000:1000 -e HOME=/tmp -v "$PWD:/r" -w /r node:24-alpine node --test "core/**/*.test.ts"
docker run --rm -u 1000:1000 -e HOME=/tmp -v "$PWD:/r" -w /r/api node:24-alpine sh -c 'npm ci && npm test'
docker run --rm -u 1000:1000 -e HOME=/tmp -v "$PWD:/r" -w /r/frontend node:24-slim sh -c 'npm ci && npm test && npm run typecheck && npm run build'
```

There is no Node on the server itself: run everything in those containers, as uid 1000 (or root-owned caches break).

The Android app: `scripts/android.sh build | test | install [IP:PORT] | apk` (a container with the JDK and the SDK; `apk` is
signed with the release key, where it is). Without
the devices, try the phone screens in a browser by mocking Capacitor's bridge (`window.androidBridge` and
`window.Capacitor.PluginHeaders`, then Capacitor's native-bridge.js), with a fake scale and monitor that send the bytes
the real ones would. `scripts/try-band.sh` does it for the band and `scripts/try-offline.sh` for the app without its server,
against the test copy, and leave screenshots (`scripts/fake-phone.mjs` is the phone).

## Branches, versions and releases

The whole process is [docs/RELEASING.md](docs/RELEASING.md). In short:

- **Work on a short branch, never straight on `main`.** Commit and push to the branch as you go (CI runs on every
  branch); merge into `main` when it is done, tested on the test copy and green. `main` is always releasable.
- **Every change merged into `main` adds a line under "Unreleased" in `CHANGELOG.md`.** Don't touch the version:
  only `scripts/release.sh` changes it.
- **A release is `scripts/release.sh <version>`** from `main`: `0.4.0-beta.1` is a beta (a GitHub pre-release, only for
  whoever turned on "I want betas"), `0.4.0` the stable release for everyone. It tags; the tag makes GitHub publish
  the server's images and build the APK, which is signed and released once the maintainer approves it there.
- **Release only when asked** (or when the owner's standing instructions say so): betas whenever something is worth
  trying on a phone, a stable release once a beta has been fine for a few days.
- **Production runs a published version: `scripts/deploy.sh <version>`.** Never `docker compose up` in this
  checkout's root on server-legion (that compose file is the self-hosting one and its project is production's).
- **Try every change on the test copy** (`scripts/test-copy.sh up`, http://localhost:8112), never on production.
- **Don't break older apps**: a route is added, not changed; the app may be a beta on a stable server or the other way
  round.

## Rules

- **Centralise, don't duplicate.** Training belongs to openGym, runs to openRunning, food to openNutrition: read
  them, never copy their logic or keep a second editable copy. openHealth owns body readings, the band's, the ECG and identity.
- **Health data is private to its person.** Every route that reads readings filters by the signed-in user. Admin
  routes never return readings or anything derived from them. Never log a reading's value.
- **Not a medical device.** Show readings with the published thresholds and their source (docs/HEALTH.md); never
  diagnose. A new threshold or formula goes in core/ with a test and in docs/HEALTH.md with its source.
- **Identity is forever.** `users.id` becomes the OIDC `sub`: never reuse, rewrite or expose it as something else.
  `ORIGIN` (the passkeys' RP ID) is fixed once people sign up.
- **Docs and code agree.** A table change goes in `api/schema.sql` (and a numbered migration in `api/migrations/`
  once instances hold data) and `docs/DATA_MODEL.md`; a route in `api/openapi.yaml` (`api/test/openapi.test.js`
  fails otherwise; unbuilt routes carry `x-status: planned`).
- **Every UI string through `t()`**, with its Spanish in `core/locales/es.ts`; the locale test fails otherwise, and
  also when a key is no longer used.
- **Everything goes through `api`** (`frontend/src/api.ts`), never straight to the server, so it works without it. What only the
  server can do says so (`components/SyncBar.tsx` NeedsServer). A row the server deletes for good leaves its mark in `dropped`.
- **`core/` stays erasable TypeScript** with `.ts` imports and no dependencies.
- **Bytes are read in `core/`, never in Kotlin.** The plugins hand over raw advertisements and indications; the
  parsers live in core/gatt.ts, core/xiaomi.ts and core/bands/ with tests, so they are the same everywhere.
- **Few dependencies.** Prefer what Node 24 ships. The planned exception is `oidc-provider` for the sign-in of the
  other apps (docs/dev/DECISIONS.md).
- **Secrets and data never in the repo**: `.env`, `data/`. `.gitignore` covers them.
- **Language**: code, docs, commit messages and UI source strings in English; Spanish through the pack.

## On server-legion

Deployed at health.toniheredia.com (127.0.0.1:8110, compose project `openhealth`, data in `./data`, in the nightly
backup) from **published images**: `scripts/deploy.sh <version>` (`deploy/docker-compose.prod.yml`), `scripts/deploy.sh`
alone says which version runs. Test on the disposable copy (`scripts/test-copy.sh up`: project `ohprueba`,
http://localhost:8112, its own data and images), never against production. A migration leaves a copy of the database
before it in `data/snapshots/pre-migration-<n>.db` by itself; take one by hand too (node:sqlite backup) before anything
else that rewrites data. The Android release key is in `~/.local/share/openhealth-android` (backed up; never print it).
