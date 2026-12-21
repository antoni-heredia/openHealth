# AGENTS.md

Guidance for AI coding agents (and a quick map for people) working in this repository.

## What this is

openHealth is the self-hosted hub of the openGym family: body readings (weight and composition, blood pressure,
resting heart rate, SpO2, later an ESP32 ECG) plus, once linked, openGym's training, openRunning's runs and
openNutrition's food on one screen. Later it is also the single sign-in (OpenID Connect provider) of those apps.
**Status: v0.1 in progress** ([ROADMAP.md](ROADMAP.md)).

It follows openRunning, which follows openGym: when in doubt about layout, naming, style or behaviour, do what
they do, and read the matching openRunning file first (`~/src/openRunning` on the server).

## Layout

```
core/       shared TypeScript, no dependencies: measurements.ts (types, checks), health.ts (blood-pressure categories,
            weight trend, BMI, age), summary.ts (the Today screen), profile.ts; gatt.ts (standard Bluetooth health
            devices), xiaomi.ts (the scale's advertisements), body.ts (composition from impedance). Erasable syntax only: Node 24 runs it
            as it is, Vite bundles it. Tests: *.test.ts with node:test
api/        server.js (node:http, routes as keys of one object), db.js (node:sqlite), auth.js and friends (ported
            from openGym through openRunning), profile.js, measurements.js; schema.sql, openapi.yaml; test/
frontend/   React 19 + Vite + TypeScript: src/views (one per screen), src/components, src/lib, api.ts, endpoints.ts
            src/lib/local.ts answers the api's routes on the phone (standalone mode), lib/sync.ts moves everything to
            a server and back, lib/devices.ts turns the radio's bytes into readings, lib/native.ts is the bridge
frontend/android/  the Capacitor app; its Kotlin in app/src/main/java/com/toniheredia/openhealth/: ble/ (the scale's
            advertisements, the monitor's GATT; raw bytes only, read in core/) and health/ (Health Connect)
web/        nginx image: builds the frontend, serves it at BASE_PATH, proxies /api
docs/       guides; docs/dev/ design notes
```

## Commands

```sh
cp .env.example .env && docker compose up -d --build              # the whole stack on WEB_PORT
docker run --rm -u 1000:1000 -e HOME=/tmp -v "$PWD:/r" -w /r node:24-alpine node --test "core/**/*.test.ts"
docker run --rm -u 1000:1000 -e HOME=/tmp -v "$PWD:/r" -w /r/api node:24-alpine sh -c 'npm ci && npm test'
docker run --rm -u 1000:1000 -e HOME=/tmp -v "$PWD:/r" -w /r/frontend node:24-slim sh -c 'npm ci && npm test && npm run typecheck && npm run build'
```

There is no Node on the server itself: run everything in those containers, as uid 1000 (or root-owned caches break).

The Android app: `scripts/android.sh build | test | install [IP:PORT]` (a container with the JDK and the SDK). Without
the devices, try the phone screens in a browser by mocking Capacitor's bridge (`window.androidBridge` and
`window.Capacitor.PluginHeaders`, then Capacitor's native-bridge.js), with a fake scale and monitor that send the bytes
the real ones would.

## Rules

- **Centralise, don't duplicate.** Training belongs to openGym, runs to openRunning, food to openNutrition: read
  them, never copy their logic or keep a second editable copy. openHealth owns body readings, the ECG and identity.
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
- **`core/` stays erasable TypeScript** with `.ts` imports and no dependencies.
- **Bytes are read in `core/`, never in Kotlin.** The plugins hand over raw advertisements and indications; the
  parsers live in core/gatt.ts and core/xiaomi.ts with tests, so they are the same everywhere.
- **Few dependencies.** Prefer what Node 24 ships. The planned exception is `oidc-provider` for the sign-in of the
  other apps (docs/dev/DECISIONS.md).
- **Secrets and data never in the repo**: `.env`, `data/`. `.gitignore` covers them.
- **Language**: code, docs, commit messages and UI source strings in English; Spanish through the pack.

## On server-legion

Deployed at health.toniheredia.com (127.0.0.1:8110, compose project `openhealth`, data in `./data`, in the nightly
backup). Test on a disposable copy (`-p ohprueba`, 127.0.0.1:8112, its own env file and data folder), never against
production. Take a snapshot of `data/openhealth.db` (node:sqlite backup) before deploying a migration.
