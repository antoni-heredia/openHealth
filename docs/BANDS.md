# Bands

openHealth reads a band or a ring straight from the phone, without its maker's app or cloud. This page is how that is put
together and **how to add one**.

| Band | How it is called by Bluetooth | Its maker's app | State |
|---|---|---|---|
| H59 (sold as LIGE and others), H59 MAX | `H59_…`, `H59MAX_…` | QWatch Pro | written, waiting to be tried with a real one |
| Colmi R02, R03, R06, R07, R09, R10, R12; Yawell R05, R10, R11, Y27 (rings) | `R02_…`, `COLMI R07_…`, `R05_XXXX`… | QRing | the same protocol; nobody has tried them |
| H59 Ultra (sold as the H59 too) | `H59 Ultra`, `H59 Ultra(ID-XXXX)` | GloryFit | tried with a real one: heart rate, oxygen, variability and stress every ten minutes and measured when asked, steps, battery; a night, the alarms and its blood pressure still to be seen |

Two bands that look the same, sold with the same photo, may speak differently, and it cannot be changed: it is in the band.
The Bluetooth name says which it may be (`recognise`), and when a name may be of two families the band itself decides on
connecting: of the ways whose channels it has and that it answers to (`speaks`), the first that hands something over. The
H59 Ultra is asked in QWatch Pro's way first, then in GloryFit's. Its screen says which it was ("Speaks like").

## Three layers

1. **The radio** (`frontend/android/…/ble/GattPlugin.kt`): look around, connect, subscribe, read, write. It knows no brand
   and reads no byte. One GATT operation at a time, each with a time limit (`GattQueue.kt`).
2. **The driver** (`core/bands/<family>.ts`): one file per family that speaks its protocol and hands over what it reads in
   openHealth's terms. `core/bands/index.ts` finds it by the Bluetooth name; `link.ts` is the conversation (a question and
   the notifications that answer it); `read.ts` drops what was read before or is in the future and saves piece by piece.
3. **Neutral data** ([DATA_MODEL.md](DATA_MODEL.md)): `curves` (a value every few minutes: `core/curves.ts`) and `sleeps`
   (nights with their stages: `core/sleep.ts`). From here up, nothing knows which band it was.

`frontend/src/lib/bands.ts` ties them on the phone: it reads the band when the app opens (if the last read is older than
ten minutes) or the screen is pulled down, keeps each piece on the phone until the server takes it, and sends the alarms
and what it measures by itself when they changed. Not in the background: the H59 keeps about a week (how long the H59
Ultra does is not known yet; a band that kept less than a few days would need another answer).

## Adding a band

**A new model of a family that is there** is one line in its driver's `models`: the pattern of its name, how it is shown, what
it reads, what it measures when asked to, how many alarms it keeps and whether it can be found.

**A new brand** is one file:

1. **See what it says.** In the app, You → Add a band → *My band is not in the list*: its name and, on tapping it, its
   services. Copy the list.
2. **Look for its protocol.** [Gadgetbridge](https://codeberg.org/Freeyourgadget/Gadgetbridge) (AGPL-3.0, as openHealth, so its
   code can be ported) knows hundreds. Credit it in the file's header and in [NOTICE.md](../NOTICE.md).
3. **Write `core/bands/<family>.ts`**, a `BandDriver` (`core/bands/driver.ts` explains each part):
   - `app`, its maker's; `models`; and `notify`, the characteristics it listens to. A device without them is not one of these.
   - `answers`: does it speak this? One harmless question, such as its battery; any answer will do.
   - `setup`: sets its clock and turns on what it measures by itself. Only what is needed, and nothing about the person: a
     band that wants to know who wears it is told somebody made up (`NOBODY` in `gloryfit.ts`). A step the band does not
     answer must not stop the rest.
   - `sync`: yields what the band kept, `{ kind: 'curve' | 'sleep' }`, and `{ kind: 'read', what }` once *all* there was of
     something has been handed over: from then on it is not asked for again, but for the last hour (`late`, when the band
     takes longer to hand over what it measured).
   - `automatic`, if what it measures by itself (the model's `byItself`) can be turned off: `setup` does it too, and it answers
     what the band did not confirm.
   - `setWarnings`, if it can warn of something by itself (the model's `warns`): having been still, a heart rate above or below a
     figure. All off until the person turns them on.
   - `setAlarms` and `find`, if it can; and `measure`, one of the model's `measures` (with the seconds each takes: the screen
     shows how far it is) there and then: it tells each value as it comes, until the band ends or it is told to stop, and
     leaves the band measuring by itself as it was.
4. **Add it to `DRIVERS`** in `core/bands/index.ts`.
5. **Test it** in `core/bands/`: each packet by hand, the empty ones, an answer cut half way, a night that begins before
   midnight. `core/bands/bands.test.ts` has them for the H59, and a made-up brand that proves this list is complete;
   `gloryfit.test.ts`, for the H59 Ultra.

Things to know:

- **Its clock.** A band keeps local times and does not say where. `bandClock` turns them into real time, flights and clock
  changes included: use it, never `Date` on your own.
- **Not every band of a family does the same.** GloryFit's say what they can do in two lists of bits (`abilities`): what one
  does not have is not asked for, and how often it measures comes from there too.
- **It measures by itself only once told to.** Just added, a band has kept nothing: the first values come minutes later, and a
  night, the next morning. "Measure now" is there to see that it works.
- **Measuring now is not live in all of them.** The H59 Ultra says nothing for about a minute and then its only value; stopped
  before some 20 seconds (50 for the variability), that it has none. It does not even listen to the order for the heart
  rate while it is measuring the whole day's: that is turned off first, and on again after.
- **Blood pressure without a cuff goes apart.** It is a band's own curve, `bp_sys` with `bp_dia`, called "estimated" and with its own
  colour; it never becomes a reading of the monitor's (`measurements`), nor counts in its averages or categories
  ([HEALTH.md](HEALTH.md#a-bands-readings)). `measure` tells its two numbers at once. The H59 Ultra takes it only when asked, up to
  two minutes (`c7 11`; `c7 00` stops it; `c7 00 00 <high> <low>` is the result), and says in its first list that it can. That comes from
  what its maker's app does, which keeps the result itself because this band does not; it asks for older ones with `c8 fa`. Not
  seen yet from a real one.
- **What the H59 Ultra does not have**, by its own lists: a temperature sensor, an ECG, blood sugar, and blood pressure by itself (GloryFit
  has an order for that, `ce 03`, only for bands that say they can: this one does not, so it is not sent one). With each stress it
  sends a mood and a tiredness, always the same in the one tried: not kept.
- **What the H59 Ultra warns of.** Not having moved: `d3 <on> <every, in minutes> 02 03 01 00 <from h> <m> <to h> <m> 00`, and it answers
  `d3 01` or `d3 00`. A high or low heart rate goes with who wears it (`a9`, bytes 11 and 18), so it is said on every connection. Both
  come from what its maker's app sends; when it goes off on a real one is still to be seen. Reminders to drink it does not have.
- **Walking and running.** Each hour of steps (`b2`) brings what was run and what was walked: the minute it began, the one it
  ended, how many minutes and how many steps (`walk_min`, `run_min`). A few steps here and there are no minute.
- **It does not notice a workout.** The H59 Ultra records one (heart rate and steps) only when a phone tells it to begin and to end: `fd 11
  <sport> <minutes between two heart rates>`, `fd 00 …`, and `fd fa` hands them over. openHealth does not do it.
- **It talks without being asked.** Match each answer by its command, not by its turn.
- **Its button may say nothing.** The H59 Ultra's sends nothing pressed once, twice or three times: it only lights up its LED. With
  the maker's camera mode open (`c4 01`; `c4 03` closes it) each press sends `c4 02`, but so does a shake of the wrist, so it is
  no good for telling the app something. Once, after a burst of quick presses in that mode, it sent `d1 0a`, which GloryFit takes as
  "find my phone"; which presses it takes is not known.
- **It may go away half way.** What had come of an answer is in the `BandError` (`got`): `gloryfit.ts` saves it.
- **One connection at a time.** With its maker's app connected, the band does not even show up.
- **What is not kept**: blood sugar, which some of them claim to measure. The wrist does not measure it
  ([HEALTH.md](HEALTH.md#a-bands-readings)).

## Trying it without a band

`core/bands/fake.ts` is an H59 made of code that answers the bytes a real one would, and `fakeUltra.ts` an H59 Ultra. `scripts/try-band.sh` opens the whole app
in a browser that believes it is a phone, with one of them at the other end, against the test copy, and takes screenshots:

```sh
scripts/test-copy.sh up && scripts/try-band.sh ~/band-shots; scripts/test-copy.sh down
```

## When something does not fit

You → the band → Diagnostics (or, when it could not be added, You → Add a band → *My band is not in the list*) keeps the last
conversation while the app is open, to copy: its channels, which ways of talking were tried, and every packet. **It holds what the
band measured**: never paste it in a public issue, and never commit it.
