# Architecture

How the pieces fit. The tables are [DATA_MODEL.md](DATA_MODEL.md), the routes [api/openapi.yaml](../api/openapi.yaml), and why it is
so, [dev/DECISIONS.md](dev/DECISIONS.md).

- **`core/`**: what both sides must agree on (checks, parsers, formulas), in TypeScript without dependencies. The server runs it as
  it is, the app bundles it.
- **`api/`**: the server.
- **`frontend/`**: one app for the web and for Android (Capacitor). On the phone it reads the devices and Health Connect.
- **`web/`**: nginx with the built app, which passes `/api` to the server.

## The server

One `node:http` process with one SQLite file, and the routes as the keys of one object (`api/server.js`). It decides what each thing
is: a reading is the one of its id or of its source's (`source_ref`), two reports of one workout are one session
(`core/sessions.ts`), a stretch of sleep read again is the one there was (`core/sleep.ts`), and a day of a band is laid over the
same day (`core/curves.ts`). Sending something twice is never two things.

## Without the server

As in openGym and openRunning, each device keeps its own copy of the account, and every screen reads and writes there. The server can
be down, or the phone without coverage, and nothing changes but a line on top that says so.

- **The copy** (`frontend/src/lib/replica.ts`) is an IndexedDB of its own per account (`lib/kv.ts`). `lib/local.ts` answers the api's
  routes from it, the same code as the phone on its own. What weighs, the points of the curves and the samples of the ECG, is
  kept apart: the phone app and the installed web app bring it all, a browser tab only that of the days and strips it opens.
- **Going up.** Each change is noted in the same write, with the thing as it was before, and sent at once or when the server answers
  again (every 30 seconds, on coming back to the app, or with Try again and You → Server → Sync now). Then `GET /api/v1/sync`
  brings what changed elsewhere.
- **The server decides, and the device follows.** What is sent may be there already under another id (the same weigh-in from
  another phone, a run that came from its own app too), or may not be taken: the device keeps the server's row in place of its
  own, and does not send it again.
- **No copy yet and no server** (an app updated while it was down): the phone starts the copy from the server's last answers
  (`frontend/src/lib/kept.ts`), so what it had seen is there together with what is added. The first whole answer goes over it, and
  what the server lost by then goes up. Of the days' totals only what was worked out is known: shown, never sent.
- **Two devices.** In the profile and in notes, only what changed here goes up. What was deleted on one is deleted on the other, and an
  undo brings it back on both. Two readings of the same day of a band are put together point by point; of steps and of the day's
  totals the higher stays, and of a night, the one that goes on for longer.
- **Forgetting a band**, or two stretches of sleep becoming one, leaves a mark on the server (the table `dropped`), so that another
  device does not take what is gone for something lost and send it again. If the server comes back from an older backup, what
  it lost goes up again.
- **What is worked out is not a change.** Changing the height or the method works out the composition of every weigh-in again, on the
  device and on the server each: only the profile goes up.
- **A phone left on its own** ("On this phone only") that is still paired joins the account when the server answers: what each had is
  put together, nothing twice, and what the phone's profile never had set does not touch the account's. Not while something is being
  measured, read from a band or written, and not if it is told to stay on this phone only (You → Server).
- **Being signed out** takes the server's own word (its 401). An error page of the proxy in front is not that, nor is a request that
  takes too long. A browser then asks to sign in and keeps the copy; the phone keeps working and offers to connect again. Signing out
  deletes the copy, unless something had not gone up yet: then it asks first and keeps it.
- **Opening the web app** with the server down needs its files too: a service worker keeps them (`frontend/sw.js`), never what
  `/api` answers. Browsers allow that over https (or on localhost) only.
- **What still needs the server**, and says so: signing in, passkeys and passwords, pairing, invites and the admin's screens, linking
  openGym and reading it, importing from Zepp Life, reading a lab's PDF, and the first copy after signing in.
- **A server from before this** (no `/api/v1/sync`): the app works straight with it, as it did, and what is measured while it does not
  answer is kept and goes up.

`scripts/try-offline.sh` tries all this in a browser against the test copy.
