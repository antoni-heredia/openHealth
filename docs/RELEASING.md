# Branches, versions and releases

How a change goes from an idea to the phones and the server, without a new version for every commit.

## Branches

- **`main` is always releasable**: whatever is in it could be published as it is.
- **Work happens on a short branch** per change (`feat/labs-pdfjs`, `fix/add-row`), pushed as it goes; CI runs on every
  branch (`.github/workflows/test.yml`). When it is done and green, it is merged into `main` (fast-forward or a merge
  commit; a pull request when someone wants to look first).
- **No `develop` branch**: `main` plus short branches is enough.
- **A fix for a published version** that can't wait for `main`: a branch from its tag (`hotfix/0.4.1` from `v0.4.0`),
  released from there as `0.4.1`, then merged back into `main`.

Each change merged into `main` adds its line to **`CHANGELOG.md`, under "Unreleased"**: what it brings, in a sentence.
The version does not change with it.

## Versions

`MAJOR.MINOR.PATCH`, and betas of the next one as `MAJOR.MINOR.PATCH-beta.N` (N from 1 to 98). The version lives in
`frontend/package.json` (the app, the web) and `api/package.json` (the server, at `/api/health`); only
`scripts/release.sh` changes them.

Android's versionCode leaves room for the betas before each version (`frontend/android/app/build.gradle`):
`1.2.3-beta.4` → 1020304, `1.2.3` → 1020399. So a beta updates to the next beta and to its own release, and every
version is higher than the one before: Android never installs a lower one over a higher one.

## Channels

| | Who | Where it comes from |
|---|---|---|
| **Stable** | everyone, by default | GitHub releases; the first-install link `releases/latest/download/openHealth.apk` is always the latest stable |
| **Beta** | whoever turns on **I want betas** (phone: You → App) | GitHub pre-releases, as well as the releases |

The phone app asks GitHub for the releases once a session and offers its channel's newest (`frontend/src/lib/update.ts`).
Off the beta channel, betas never show. Turning it off on a phone that has a beta warns that it cannot go back: it
moves to the next stable release when it comes out (or uninstall and install the stable one). On the web, You → Phone
app links the newest beta when there is one newer than the stable release.

Betas are public: anyone can try them, by the switch or by the pre-release's link.

## Releasing

From `main`, clean, pushed, with CI green on that commit:

```sh
scripts/release.sh 0.4.0-beta.1    # a beta: a pre-release
scripts/release.sh 0.4.0           # the stable release
```

It sets the version, turns "Unreleased" into the version's section of `CHANGELOG.md` (with the date), commits
`Release <version>`, tags `v<version>` and pushes both. It refuses a version that is not after the last one. The rest is GitHub's
(`.github/workflows/apk.yml`): it builds the APK without the key, then **waits for the maintainer's approval** to sign it and
publish the release with `openHealth.apk`, `openHealth.apk.sha256`, the changelog section as its notes (a stable release also lists
what its betas brought) and the ECG's images.

The tag makes CI build and publish the server's images (`.github/workflows/images.yml`):
`ghcr.io/antoni-heredia/openhealth-api` and `openhealth-web`, tagged with the version and its channel (`:beta` for a
beta; `:latest` and `:beta` for a stable release).

**When**: a beta whenever something is worth trying on a phone; a stable release when a change has been fine on the
beta for a few days; a hotfix only when something is broken on the stable one.

### The signing key

Android only updates an app signed with the same key, so there is one, made once with `scripts/android.sh keystore`. GitHub has it
in the **`release` environment**, never as a secret of the repository, which any workflow on any branch could use: the environment
only takes `v*` tags and asks the maintainer each time, and the job that signs runs no npm and no Gradle. A secret can't be
read back: keep a backup. The workflow refuses to publish with any other key than the one the phones know. To set it up:

```sh
repo=antoni-heredia/openHealth
gh api -X PUT repos/$repo/environments/release --input - <<< "{\"reviewers\":[{\"type\":\"User\",\"id\":$(gh api user -q .id)}],\"deployment_branch_policy\":{\"protected_branches\":false,\"custom_branch_policies\":true}}"
gh api -X POST repos/$repo/environments/release/deployment-branch-policies -f name='v*' -f type=tag
cd ~/.local/share/openhealth-android
base64 -w0 release.jks | gh secret set ANDROID_KEYSTORE --env release -R $repo
sed -n 's/^storePassword=//p' release-signing.properties | tr -d '\n' | gh secret set ANDROID_KEYSTORE_PASSWORD --env release -R $repo
```

## Production (server-legion)

Production runs **a published version**, never this checkout's own build: working on a branch here does not change
what runs.

```sh
scripts/deploy.sh 0.4.0     # that version's images (a beta too), then waits for /api/health to say it
scripts/deploy.sh           # which version runs
```

It uses `deploy/docker-compose.prod.yml` (the same project `openhealth`, containers, `.env` and `data/` as before) with
the images pinned to the version. **Going back** is deploying the version before. A version with a database migration
first leaves a copy of the database as it was in `data/snapshots/pre-migration-<n>.db` (`api/db.js`); going back past a
migration means restoring that copy (stop the api, copy it over `data/openhealth.db`, deploy the older version).

**Never `docker compose up` in this checkout's root on server-legion**: that compose file is the self-hosting one (it
builds, and its project is production's) and would put this checkout in production.

## The test copy

Every change is tried on the disposable copy before it is released, never on production:

```sh
scripts/test-copy.sh up        # this checkout, built, on http://localhost:8112 (project ohprueba, its own data and images)
scripts/test-copy.sh invite    # the first account's code (password sign-in is on, for browser tests)
scripts/test-copy.sh down      # stopped, its data gone
```

On it, `scripts/try-band.sh` tries a band and `scripts/try-offline.sh` the app without its server, in a browser that believes it is
a phone.

Open it as `localhost` (its ORIGIN), not `127.0.0.1`, or the api refuses what the browser sends.

## The app with a newer or older server

A beta app may talk to a stable server, or the other way round. The app asks the server's version (`/api/health`)
when it needs a route newer than the server: it hides what the server does not have yet instead of failing. A server
change keeps old apps working (routes are added, not changed; a change that can't be is a new route).
