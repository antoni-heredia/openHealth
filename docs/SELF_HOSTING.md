# Self-hosting

## Run it

```sh
git clone https://github.com/antoni-heredia/openHealth.git && cd openHealth
cp .env.example .env
docker compose up -d --build
docker compose logs api        # "Create the first one (the admin) with the invite code …"
```

Open `ORIGIN`, choose **Create account**, and use that code. The code also sits in `data/first-invite` until it is
used. That first account is the admin: it makes the invites for everyone else (You → People and invites).

## Settings

| Variable | Default | |
|---|---|---|
| `ORIGIN` | `http://localhost:8110` | The address people open. Passkeys are bound to its host: set it before the first sign-up |
| `WEB_PORT` | `8110` | Host port of the web container. Behind a tunnel or proxy: `127.0.0.1:8110` |
| `BASE_PATH` | empty | Serve under a path (`/health`) |
| `INVITE_ONLY` | `1` | Sign-up needs an invite code |
| `PASSWORD_LOGIN` | `0` | Name-and-password sign-in besides passkeys |
| `CLIENT_IP` | `$remote_addr` | Behind Cloudflare: `'$http_cf_connecting_ip'` (single quotes), only with `WEB_PORT` on 127.0.0.1 |
| `MAX_UPLOAD_MB` | `16` | Largest request body nginx lets through |
| `SESSION_DAYS` | `90` | How long a sign-in lasts |

## The phone app

The Android app reads the Xiaomi scale and a standard Bluetooth blood-pressure monitor, and Health Connect. It works on
its own (everything stays on the phone) or with this server: on the web, You → Phone app → Connect the phone app shows a
QR code and a code valid for 10 minutes; in the app, Scan the QR code (or type the address and the code). Whatever the
phone kept on its own goes to the server then. With the server down or without coverage it goes on as usual, and what was done
meanwhile goes up when it is back ([ARCHITECTURE.md](ARCHITECTURE.md#without-the-server)); the web does too, over https. Build it with `scripts/android.sh build` (needs Docker only).

**Getting it and keeping it up to date.** Each release on GitHub carries the APK as `openHealth.apk`, so
<https://github.com/antoni-heredia/openHealth/releases/latest/download/openHealth.apk> is always the latest (the web
shows it as a QR code in You → Phone app, and the sign-in screen links it). Android asks once to allow installs from
the browser. From then on the app updates itself, as openGym does (`frontend/src/lib/update.ts`): once a session it
asks GitHub for the newest release of its channel; when it is newer than the one installed, Today shows it with an
Update button. The APK is downloaded natively, checked against its SHA-256 and handed to Android's installer (Android
asks the first time to let openHealth install apps). Android only takes an update signed with the same key as the app
installed. **Betas**: You → App → I want betas, and the pre-releases are offered too (docs/RELEASING.md).

**Following releases on your own server**: the images are published for each version
(`ghcr.io/antoni-heredia/openhealth-api:0.4.0`, `:latest` for the newest stable, `:beta` for the newest of all), so
`docker compose pull && docker compose up -d` updates; pin a version in your compose file to choose when.

**Making a release** (the maintainer) is docs/RELEASING.md: branches, `CHANGELOG.md`, `scripts/release.sh <version>`.
Once, the release key: `scripts/android.sh keystore` (in ~/.local/share/openhealth-android: back it up). Losing it
means no phone can update any more: each would have to uninstall and install again. A build without the key there is
signed with the debug key, and a phone with one of those can't take a release over it (uninstall it first).

## Someone lost every passkey

An admin makes a recovery code in You → People and invites, or on the server:

```sh
docker compose exec -u node api node api/recover.js "their name"
```

## Backups

Everything is in `./data`: `openhealth.db` (SQLite in WAL mode), `session-secret` (signs the sessions: a secret),
and `snapshots/` (a consistent copy of the database every day, the last 7). A consistent copy while it runs:

```sh
docker compose exec api node -e "const s=require('node:sqlite');const d=new s.DatabaseSync('/data/openhealth.db');s.backup(d,'/tmp/oh.db').then(()=>d.close())"
docker compose cp api:/tmp/oh.db ./openhealth-backup.db
```

To restore, stop the stack, put the copy in place as `data/openhealth.db` (removing `openhealth.db-wal` and
`-shm`), and start it again. What people's phones and browsers have that the copy does not goes up again by itself.

## Update

```sh
git pull && docker compose up -d --build
```

Migrations run on start. Take a copy first.
