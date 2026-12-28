# Bands

openHealth reads a band or a ring straight from the phone, without its maker's app or cloud. This page is how that is put
together and **how to add one**.

| Band | How it is called by Bluetooth | Its maker's app | State |
|---|---|---|---|
| H59 (sold as LIGE and others), H59 MAX | `H59_…`, `H59MAX_…` | QWatch Pro | written, waiting to be tried with a real one |
| Colmi R02, R03, R06, R07, R09, R10, R12; Yawell R05, R10, R11, Y27 (rings) | `R02_…`, `COLMI R07_…`, `R05_XXXX`… | QRing | the same protocol; nobody has tried them |
| H59 Ultra | `H59 Ultra(ID-XXXX)` | GloryFit | recognised by name, not read yet |

Two bands that look the same may speak differently: **the Bluetooth name decides**, not the box or the advert.

## Three layers

1. **The radio** (`frontend/android/…/ble/GattPlugin.kt`): look around, connect, subscribe, read, write. It knows no brand
   and reads no byte. One GATT operation at a time, each with a time limit (`GattQueue.kt`).
2. **The driver** (`core/bands/<family>.ts`): one file per family that speaks its protocol and hands over what it reads in
   openHealth's terms. `core/bands/index.ts` finds it by the Bluetooth name; `link.ts` is the conversation (a question and
   the notifications that answer it); `read.ts` drops what was read before or is in the future and saves piece by piece.
3. **Neutral data** ([DATA_MODEL.md](DATA_MODEL.md)): `curves` (a value every few minutes: `core/curves.ts`) and `sleeps`
   (nights with their stages: `core/sleep.ts`). From here up, nothing knows which band it was.

`frontend/src/lib/bands.ts` ties them on the phone: it reads the band when the app opens (if the last read is older than ten
minutes), keeps each piece on the phone until the server takes it, and sends the alarms when they changed. Not in the
background: the H59 keeps about a week (a band that kept less would need another answer).

## Adding a band

**A new model of a family that is there** is one line in its driver's `models`: the pattern of its name, how it is shown, what
it reads, how many alarms it keeps and whether it can be found.

**A new brand** is one file:

1. **See what it says.** In the app, You → Add a band → *My band is not in the list*: its name and, on tapping it, its
   services. Copy the list.
2. **Look for its protocol.** [Gadgetbridge](https://codeberg.org/Freeyourgadget/Gadgetbridge) (AGPL-3.0, as openHealth, so its
   code can be ported) knows hundreds. Credit it in the file's header and in [NOTICE.md](../NOTICE.md).
3. **Write `core/bands/<family>.ts`**, a `BandDriver` (`core/bands/driver.ts` explains each part):
   - `models` and `notify`, the characteristics it listens to. A device without them is refused.
   - `setup`: sets its clock and turns on what it measures by itself. Only what is needed: no name, no personal details. A
     step the band does not answer must not stop the rest.
   - `sync`: yields what the band kept, `{ kind: 'curve' | 'sleep' }`, and `{ kind: 'read', what }` once *all* there was of
     something has been handed over: from then on it is not asked for again.
   - `setAlarms` and `find`, if it can.
4. **Add it to `DRIVERS`** in `core/bands/index.ts`.
5. **Test it** in `core/bands/`: each packet by hand, the empty ones, an answer cut half way, a night that begins before
   midnight. `core/bands/bands.test.ts` has them for the H59, and a made-up brand that proves this list is complete.

Things to know:

- **Its clock.** A band keeps local times and does not say where. `bandClock` turns them into real time, flights and clock
  changes included: use it, never `Date` on your own.
- **It talks without being asked.** Match each answer by its command, not by its turn.
- **One connection at a time.** With its maker's app connected, the band does not even show up.
- **What is not kept**: blood pressure without a cuff and blood sugar, which some of them claim to measure. The wrist does not
  measure them ([HEALTH.md](HEALTH.md#a-bands-readings)).

## Trying it without a band

`core/bands/fake.ts` is an H59 made of code that answers the bytes a real one would. `scripts/try-band.sh` opens the whole app
in a browser that believes it is a phone, with that band at the other end, against the test copy, and takes screenshots:

```sh
scripts/test-copy.sh up && scripts/try-band.sh ~/band-shots; scripts/test-copy.sh down
```

## When something does not fit

You → the band → Diagnostics keeps the last conversation while the app is open, packet by packet, to copy. **It holds what the
band measured**: never paste it in a public issue, and never commit it.
