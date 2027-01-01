# Changelog

What each version of openHealth brought. Every change merged into `main` adds its line under **Unreleased**;
`scripts/release.sh <version>` turns that section into the version's and publishes it (docs/RELEASING.md). A stable
release's notes say what its betas brought too.

## Unreleased

- A phone updated while its server was already down shows everything it had last seen, together with what is added meanwhile (before,
  that was kept but not shown until the server was back). If the server comes back from an older backup, what the phone had seen
  after it goes up again too, also from a phone that went on with "On this phone only".

## 0.4.0-beta.18 — 2027-01-01

- openHealth works without its server, on the phone and on the web. Each device keeps its own copy of the account: everything can be
  seen, measured, written, changed and deleted with the server down or without coverage, a line on top says so, and what was done
  goes up once when it is back, together with what other devices did. You → Server has Sync now and says what is left to send.
- The app no longer signs anyone out because the server does not answer. If the server itself ends the session, a browser asks to
  sign in again and a phone keeps everything and offers to connect again.
- A phone that was thrown out and went on with "On this phone only" joins its account by itself when the server answers, with
  nothing twice. You → Server → Stay on this phone only leaves it as it is. Joining no longer puts the units and the composition
  method the app comes with over the account's.
- The web app opens with the server down (over https). What only the server can do says so: linking openGym, importing from Zepp
  Life, reading a lab's PDF, passkeys and invites.
- Deleting a band's data on one device deletes it on the others too. For the server: a new route, `GET /api/v1/sync`, and a new
  table (the migration leaves a copy of the database first).
- The APK of each release is built and signed by GitHub, once the maintainer approves it.

## 0.4.0-beta.17 — 2026-12-30

- Activity: a run or a walk that Google Fit (or a watch) notices by itself while openRunning, openGym or openSlope is recording it is no longer shown or counted as a second session.

## 0.4.0-beta.16 — 2026-12-29

- Activity: three rings, today's and the week's: Move (active energy, against the median of your last four weeks or a goal of yours), Cardio points (a minute of moderate activity is one, of vigorous two, 150 a week as the WHO advises: from the sessions, the band's pulse and walking minutes, and Health Connect's steps, counted once) and Steps. The goals change from the rings.

## 0.4.0-beta.15 — 2026-12-29

- Sleep: a night the band cut in two (getting up for a while) is one night, awake in between, not a night and a nap. Its ends are corrected by the pulse (a band takes someone lying awake and still for light sleep: a pulse well over the night's at an end is someone awake) and by the minutes the app was opened. Times of the night sets them by hand; the band's own times are kept and shown.

## 0.4.0-beta.14 — 2026-12-29

- Lab tests: a result is flagged only when it is outside its range, or when a urine strip found something. The lab's own mark (an asterisk) no longer flags a result by itself, as labs also mark a positive serology or a value whose range is only in their notes.

## 0.4.0-beta.13 — 2026-12-29

- Weight: the change over the range is between the first and the latest weigh-in themselves, not the trend's: 133.6 to 103.6 kg is 30.0 kg lost.

## 0.4.0-beta.12 — 2026-12-28

- What goes to Health Connect is chosen, one by one, in You → Health Connect. Besides weight, body fat and blood pressure there are now
  heart rate, resting heart rate, oxygen, variability, sleep with its stages, steps, and the scale's lean mass, water and bone.
  What is turned on goes with all there is of it, then as it is read; what is turned off can be deleted there. openHealth does not
  count its own when it reads.
- Sharing as an image, as openGym does it. Five templates: classic, over a photo, a list of the readings, a see-through sticker, and
  a complete one as long as it takes. Three sizes (story, 4:5, square) and three looks: dark, light, and painted in the
  measure's own colour. The background, the text and the highlights can each be picked, also a colour of one's own, and each
  thing on it switched off; what does not fit at a size is said. The photo can be taken there and then.
- Everything with a chart can be shared, not only weight and blood pressure: what a band measures through the day and day by day,
  the night by its stages and the nights, the steps, the energy, the resting heart rate and the oxygen.
- With the figures of the charts hidden, the image starts without them too.
- The scale beside a chart no longer rounds its own lines: 7.5 said 8.

## 0.4.0-beta.11 — 2026-12-28

- The day's steps put the band's and Health Connect's together through the day, not only by its total: of each stretch, the
  higher of the two, never both added. The stretch is the shortest that both tell: a quarter of an hour, or the hour with a band
  that counts by the hour. With the band in the morning and the phone in the afternoon, both count. The first time, the last three
  months are read. Activity's steps by the hour show them together too, also without a band.

## 0.4.0-beta.10 — 2026-12-28

- Today's cards are chosen: which show and in what order, dragging them (You → Cards on Today, or the button on Today). The
  choice is in the profile, so the app and the web show the same. Lab tests and ECG are there too, off at first.
- Today, new: the latest of each thing in its own colour, with last night by its stages, the week's steps, the weight's trend and
  the buttons to measure first. Going back to it is instant and keeps the place.
- New colours, dark and light: a colour is always a measure, the same on its card, its row, its chart and its icon; buttons and
  tabs are in ink (docs/dev/DESIGN_SYSTEM.md).
- One menu to measure or type in anything, from every screen: with a device, with the band or by hand. Typing in starts on the
  first box with the last value as a hint, and the blood pressure goes to the next box by itself.
- Health by the part of the body, with each latest value, and what has nothing yet at the end, saying where it comes from.
  Resting heart rate and single oxygen readings have their own screen, with their chart and history.
- Activity starts with the week and the calendar. Steps are drawn as bars.
- You is a short list that says how each thing stands, with a screen for each.
- The web on a computer: the sections at the side, the cards across the width and the lists in two columns.
- The phone's back button closes a sheet instead of leaving the screen.
- Health no longer lists skin temperature among what is still to come: only some rings measure it, and it shows when one does.
- The band warns by vibrating, without the phone, when it is asked to (H59 Ultra): too long without moving, a high heart rate and a
  low one, each with its own figures, in the band's screen.
- Activity shows each day's steps by the hour, as the band counted them, with the minutes walking and running.

## 0.4.0-beta.9 — 2026-12-28

- Pulling the screen down looks for the band and reads what it has kept, whenever the last read was, and says how it went; with
  it, what waited on the phone and Health Connect. On Today, Health, Activity, sleep, each measure and the band's screen.
- What the band measures by itself (heart rate, oxygen, variability, stress) can be turned off and on, one by one, in its screen;
  what is off is still measured when asked for.
- The charts open with two fingers: one drags them, two quick taps come closer or see it whole again (with a mouse, Ctrl and the
  wheel or a double click). Open, the scale is that of what shows and each reading is a dot. The night and the weeks of nights too.
- The H59 Ultra's blood pressure, when asked for: "Estimated blood pressure", with its own colour, card and screen, apart from the
  monitor's readings and out of their averages and category. The band works it out without a cuff (docs/HEALTH.md). Not tried
  with a real one yet.

## 0.4.0-beta.8 — 2026-12-28

- The H59 Ultra, the other band sold as LIGE's H59: it speaks like GloryFit's, ported from Gadgetbridge. On connecting, both ways
  of talking are tried, QWatch Pro's first; the one that hands something over stays, and the band's
  screen says which it was. Tried with a real one; a whole night is still to be compared.
- Measure now, from the band's screen or a measure's: the H59 Ultra takes the heart rate, the oxygen, the variability or the
  stress there and then, in about a minute, and it is saved in that day's curve. Each has its own animation while it measures.
- Today: a card for each thing the band measured, in its colour, with the last value and the day's curve; the other cards
  shine in theirs.
- The H59 Ultra's heart rate variability and stress, every ten minutes; it is told to measure them, as its maker's app does, and
  asked what it can do before asking for it.
- docs/BANDS.md says what the H59 Ultra's side button sends to the phone: nothing the app can use.
- A band that answers in no known way is no longer added empty: it says so, and Diagnostics has its channels and what was tried.

## 0.4.0-beta.7 — 2026-12-28

- Room for what a band measures: curves through the day (heart rate, oxygen, HRV, stress, temperature, steps) and nights
  with their stages, on the server or on the phone alone. A day's steps are the higher of the band's and Health Connect's.
- Bands (docs/BANDS.md): the phone reads one without its maker's app: the H59 (LIGE and others, QWatch Pro) and the Colmi and
  Yawell rings, ported from Gadgetbridge; not tried with a real one yet. You → Add a band; it is read on opening the app.
- Sleep: the night by its stages and the nights of the weeks behind it. Heart rate, oxygen, variability and stress by the
  hours of a day and day by day. Last night and the pulse on Today.
- The band's alarms (it vibrates, with the phone off too) and making it buzz to find it.
- Diagnostics for bands openHealth does not know: what is around by Bluetooth and its services, to copy.

## 0.4.0-beta.6 — 2026-12-27

- Weight: the big number is the latest weigh-in, with the trend small under it, on Today, Weight and Health.

## 0.4.0-beta.5 — 2026-12-26

- Hacer un ECG shows where each electrode goes: a drawing of the chest with the three, in their cable's colours.
## 0.4.0-beta.4 — 2026-12-26

- Spanish: an ECG is made, not recorded: «Hacer un ECG», «Empezar», «Midiendo».
## 0.4.0-beta.3 — 2026-12-26

- ECG firmware 0.1.4: on the T-Display the trace goes to GPIO13 and LO+/LO− to 21/22 (the first one built had loose
  joints on its right row); an electrode off is also told by the trace held at a rail; the battery is no longer read
  during a strip (it showed on a loose trace pin as a perfect 60 bpm); at start the screen says what the trace's pin
  reads.
- A strip's figures (heart rate, beats, off the rhythm, RMSSD, SDNN, signal) say what they mean when tapped.
- ECG firmware 0.1.5: no power switch needed: 10 s without a phone it sleeps (screen, AD8232 and Bluetooth off) and its
  button wakes it (the T-Display's right one; any board's reset). SET_SLEEP (0x13) changes the time, or turns it off.

## 0.4.0-beta.2 — 2026-12-26

- ECG under Health: single-lead strips on ECG paper (25 mm/s, 10 mm/mV) with their beats, heart rate, RR, RMSSD and
  SDNN, the signal's quality (not the rhythm's) and the intervals off the rhythm counted. Beats found by Pan-Tompkins,
  checked on the MIT-BIH Arrhythmia Database. Kept on the server (samples compressed apart) or on the phone alone.
- The ECG device's firmware (`firmware/ecg/`): an AD8232 read by an ESP32 at 250 or 500 Hz, sent over Bluetooth LE as
  the standard Heart Rate Service (pulse, RR, electrode contact) plus its own service for the trace (docs/ECG_BLE.md).
  Ready for the LilyGO T-Display (pulse, trace and battery on its screen), the ESP32-C3 SuperMini and three more
  boards; wiring and safety in docs/ECG_HARDWARE.md. Each release carries one image per board.
- Health → ECG → Record an ECG (phone app): finds the ECG device, shows the pulse, the electrodes' contact and its
  battery, records 30 s, 1 or 2 min watching the trace, and keeps the strip only if it arrived whole.

## 0.4.0-beta.1 — 2026-12-24

- Two update channels for the phone app: stable for everyone, and betas for whoever turns on **I want betas** (You →
  App). The web's Android app section links the newest beta too.
- Versions only when releasing: work on branches, `CHANGELOG.md`, `scripts/release.sh` (a beta is a GitHub
  pre-release), the server's images published by CI for each tag, production on a version with `scripts/deploy.sh`,
  the test copy with `scripts/test-copy.sh`.
- A copy of the database before any migration, automatically (`data/snapshots/pre-migration-<n>.db`).
- The api says its real version at `/api/health`.

## 0.3.8 — 2026-12-24

- Lab tests: a second lab's layout (a public health service's: the mark before the value, headings in capitals, names
  with what they are in brackets); results read only between the table's heading and the signature.

## 0.3.7 — 2026-12-23

- Icons in links at the size of their text; a dashed row to add a result to a lab test.

## 0.3.6 — 2026-12-23

- Health tab: weight, blood pressure and lab tests together.
- Lab tests: a lab's PDF read on the server (never kept) into a draft to check, or typed in; each marker over the years.

## 0.3.5 — 2026-12-23

- Basal metabolism from the median lean mass of the last 4 weeks.

## 0.3.4 — 2026-12-23

- Without numbers: the weight's way (down, steady, up) and the composition's levels instead of figures.

## 0.3.3 — 2026-12-23

- Charts without numbers (You, or the eye on each chart).

## 0.3.2 — 2026-12-22

- Activity by day: the month on a calendar, and a day's sheet.

## 0.3.1 — 2026-12-22

- Active and total energy a day; the day without exercise asked in You.

## 0.3.0 — 2026-12-22

- Activity: sessions, steps and active energy from Health Connect; the Activity tab and a card on Today.

## 0.2.1 — 2026-12-22

- The download QR told apart from the pairing one.

## 0.2.0 — 2026-12-22

- The Android app updates itself from GitHub releases.
