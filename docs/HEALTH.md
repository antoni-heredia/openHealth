# How readings are interpreted

openHealth is not a medical device. It shows each reading with the published thresholds next to it. The code is
`core/health.ts`; each rule has a test in `core/health.test.ts`.

## Blood pressure

**Category of one reading**: the European Society of Hypertension's 2023 guidelines (Mancia et al., *J Hypertens*
2023;41:1874–2071), office thresholds, the higher of the systolic and diastolic levels:

| Category | Systolic | | Diastolic |
|---|---|---|---|
| Optimal | < 120 | and | < 80 |
| Normal | 120–129 | and/or | 80–84 |
| High normal | 130–139 | and/or | 85–89 |
| Grade 1 hypertension | 140–159 | and/or | 90–99 |
| Grade 2 | 160–179 | and/or | 100–109 |
| Grade 3 | ≥ 180 | and/or | ≥ 110 |

Systolic ≥ 140 with diastolic < 90 is also flagged as isolated systolic.

**Home average**: the same guidelines' home protocol, 7 days, morning and evening, two readings a minute apart; the
first day is left out when there are more (here: from four days on). An average of **135/85 or more** is high at
home, whatever each reading's category. The screen counts mornings (04:00–12:00) and evenings (17:00–04:00) in the
zone where each reading was taken.

## Weight

**Trend**: Holt's double exponential smoothing on the calendar (`core/health.ts` `trendDays`). A plain moving average
trails a steady loss by days (it sits above the weight while it goes down); Holt follows the level *and* how fast it
moves, so a steady loss is tracked without that lag, while one day's water or dinner barely moves it. Each day lets a
tenth of the surprise into the level and a twentieth into the slope; a gap between readings counts its days (weighing
every few days does not slow the trend down), the slope carries the level over two weeks of gap at most and fades after
them (0.9 a day), so a long break neither freezes the trend nor flings it. The same trend is used for every
body-composition measure. **Rate**: the trend's slope now, per week (with at least two weeks of readings).

Tried on a real history (78 days of weigh-ins over 19 months, from daily to weeks apart): the trend ends within 0.1 kg
of the last weigh-ins while losing about 0.4 kg a week; the earlier 10 %-per-reading average was 3.4 kg above them.

**BMI**: weight (the trend) / height² (m), WHO.

## Body composition

Xiaomi's scales measure only weight and impedance (a weak current from foot to foot, one frequency). Everything else is
worked out from the impedance with the person's height, age and sex, by the method chosen in You → Body composition and energy
(`core/body.ts`). No formula is exact for one person: they are population estimates that move with hydration, the time
of day and wet or dry feet, so the trend over weeks means more than one number. Keep one method and compare trends.

| Method | Source | What it gives | For this scale |
|---|---|---|---|
| **Xiaomi (Mi Fit)** | Xiaomi's own formulas, reverse-engineered by openScale (MiScaleLib.java) | fat, muscle (lean body mass, as Mi Fit names it), water, bone, visceral fat | the numbers Zepp Life shows; not published or validated |
| **Wu 2015** | Wu et al., *Nutr J* 2015;14:52. FFM = 13.055 + 0.204·W + 0.394·H²/Z − 0.136·age + 8.125·sex (cm, kg, Ω, male 1); DXA reference, 554 healthy adults aged 16–75, r² 0.92, SEE 3.17 kg | fat, water (the rest: below) | **validated with a foot-to-foot scale**, as this one; the subjects were Asian |
| **Sun 2003** | Sun et al., *Am J Clin Nutr* 2003;77:331 (NHANES III, four-compartment model). Men: FFM = −10.678 + 0.262·W + 0.652·H²/R + 0.015·R; women: −9.529 + 0.168·W + 0.696·H²/R + 0.016·R | fat, water (the rest: below) | made for hand-to-foot devices: not validated foot-to-foot; the scale's impedance stands for the resistance |

For Wu and Sun, water is the fat-free mass at its usual hydration, 73.2 % (Pace & Rathbun 1945), and the basal metabolism
Katch–McArdle's, 370 + 21.6 × fat-free mass. What they do not give comes from Xiaomi's formulas, so every method shows the
five measures: bone, and visceral fat (Xiaomi's rating uses no impedance at all, only weight, height, age and sex: it is
the same whatever the method). Muscle is what Mi Fit calls muscle, the lean mass without the bone (weight − fat − bone),
so it means the same with every method; skeletal muscle proper (Janssen et al., *J Appl Physiol* 2000;89:465,
SMM = 0.401·H²/R + 3.825·sex − 0.071·age + 5.102) is a smaller, different measure and is not mixed in.

Not offered: the Geneva equation (Kyle et al., *Nutrition* 2001;17:248), the one ESPEN recommends for healthy adults,
needs the reactance, which a single-frequency scale does not measure. Multi-frequency segmental devices (InBody, seca)
and, as the reference, DXA are what is more accurate than any of these.

Coefficients checked against the papers or secondary sources (2026-12-21): Wu 2015 from its full text (Table 3); Kyle and
Janssen from their abstracts and two summaries each; Sun 2003 from a 2020 review's table that cites NHANES III (the
original table could not be read).

**Weigh-ins from Zepp Life** come with Zepp's composition but no impedance. Zepp's composition is Xiaomi's formulas, so
the impedance can be worked back from its fat % exactly (fat is linear in it) — and checked: on a real export of a few
hundred weigh-ins, water, bone and muscle worked out again from that impedance matched Zepp's to the second decimal in 95 % of
them. The impedance is kept only when water and bone agree; then those weigh-ins are worked out again by the chosen
method like the scale's (`core/body.ts` `impedanceFromXiaomi`). Mi Fit and Zepp cut visceral fat to its whole number; so
does openHealth.

Checked against Zepp Life on real weigh-ins: fat, water, bone, muscle and visceral fat from the same impedance land on
Zepp's numbers, give or take the last decimal.

**Reference ranges** (the coloured bars on the Weight screen, `core/health.ts`):

- Body fat, adults by sex and age: Gallagher D. et al., *Healthy percentage body fat ranges: an approach for developing
  guidelines based on body mass index*, Am J Clin Nutr 2000;72:694–701 (the fat percentages that match a BMI of 18.5,
  25 and 30). Below the first: low; up to the second: healthy; up to the third: high; above: very high.

  | | 20–39 | 40–59 | 60–79 |
  |---|---|---|---|
  | Women | 21 · 33 · 39 | 23 · 34 · 40 | 24 · 36 · 42 |
  | Men | 8 · 20 · 25 | 11 · 22 · 28 | 13 · 25 · 30 |

- Visceral fat rating, as the scales grade it (Tanita's guide, which Xiaomi's follows): 1–9 healthy, 10–14 high, 15 and
  over very high. Graded on the whole number shown.

**Trends**: every measure (fat, muscle, water, visceral fat, bone) gets the same trend as the weight, and its change is
shown against the reading about four weeks earlier.

## Energy

The Activity screen shows each day's **active** and **total** kilocalories (`core/energy.ts`). Health Connect's own
numbers come first: an app that saves the total (a watch: basal + active, every app added up without counting twice)
is shown as it is. When none saved it, openHealth estimates it, marked ≈:

**total = basal metabolism × the day without exercise + the day's sessions**

- **Basal metabolism**: from the person's own lean mass when the scale gives a body composition: Katch–McArdle (1996),
  370 + 21.6 × fat-free mass, on the **median** lean mass of the weigh-ins of the 4 weeks before. The impedance swings
  with the body's water (a weigh-in can put the basal 150 kcal off); the median of a few does not. Without those, a
  weigh-in's own basal within 90 days; otherwise Mifflin–St Jeor (1990) with the latest weight then, the height, the age
  and the sex: 10·kg + 6.25·cm − 5·age + 5 (men) or − 161 (women). The lean mass is the better guide: two people of the
  same weight burn differently at rest by their muscle, not their fat.
- **The day without exercise** (You → Body composition and energy → Your day, without exercise), as a physical activity level of FAO/WHO/UNU, *Human
  energy requirements* (2004), whose ranges are sedentary 1.40–1.69, active 1.70–1.99 and vigorous 2.00–2.40; the low end
  of each is taken, as the ranges already hold some leisure activity, and the exercise is added apart: sitting most of
  the day 1.40 (the default), on your feet now and then 1.55, most of the day 1.70, hard physical work 1.90. These
  levels include the thermic effect of food.
- **The sessions**: their active kcal (as Health Connect added them up over each session). The steps are not added: a
  day's ordinary walking is what the level already counts, and adding Health Connect's active energy too would count it
  twice.

Today's estimate is so far: the share of the day gone of the basal part, as Health Connect's total is. The week's
averages are over the finished days. The active energy shown is Health Connect's, or the sessions' when it has none.

## Rings

Activity opens with three rings, each against its goal (`core/rings.ts`), today's big and the week's under them:

- **Move**: the day's active energy (as in Energy). Its goal, unless the person sets one, is the median of their last 28
  days, to 50 kcal: what they already do.
- **Cardio points**: a minute of moderate activity is one point and a minute of vigorous two, with 150 a week as the goal:
  the WHO's 150 minutes of moderate activity, or 75 of vigorous, a week (*WHO guidelines on physical activity and sedentary
  behaviour*, 2020, ISBN 978-92-4-001512-8). The day's ring goes against a seventh of the week's. Moderate is 3 to 6 METs
  and vigorous over 6, by the Compendium of Physical Activities (Ainsworth BE, et al. *2011 Compendium of Physical
  Activities*. Med Sci Sports Exerc 2011;43:1575–1581, [doi:10.1249/MSS.0b013e31821ece12](https://doi.org/10.1249/MSS.0b013e31821ece12)):
  - a session by its sport: running, intervals, rowing and swimming vigorous; the gym, cycling, hiking, skiing and the rest
    moderate; a walk only at 4.5 km/h or more (about a hundred steps a minute); yoga not at all;
  - a session's own average pulse, and in the gym and the like the band's readings minute by minute, by the share of the
    heart rate reserve (Karvonen): 40 % moderate, 60 % vigorous (ACSM's *Guidelines for Exercise Testing and
    Prescription*). The reserve is from 220 − age down to the resting pulse, the lowest the band saw in the week (60
    without one). A walk or a run keeps what its pace says; lifting, mostly rest between sets, is what the pulse says;
  - a band's walking minutes when that hour's pace was a hundred steps a minute or more, and its running minutes;
  - Health Connect's steps: a quarter of an hour with 1500 or more is fifteen moderate minutes.
  Each hour takes the most of what those sources give, so that the same walk is not counted twice.
- **Steps**: the day's, against 8000 unless the person sets another goal.

The goals are in the profile (`activityGoals`), changed from the rings.

## Lab tests

A lab report (`core/labs.ts`) is a day with its results: each a **marker** (glucose, HDL, uric acid…) with its value
(or a text result: Negativo, Normal), unit and the lab's reference range. The same marker is told apart across labs and
years by its key (`markerOf`: the names labs print, accents and dots aside; the urine's glucose is another marker than
the blood's), so each has a trend.

**From a PDF**: the server reads its text with pdftotext (`-layout`), in memory — the file is never written nor kept —
and `parseLabText` takes the rows: a name, a result, maybe a unit and a range, in columns; a name too long for its
column carries on alone on the next line; the lab's notes on a range in brackets below its row (a triglycerides' range
can be only there). Only the date and the results are taken: not the name, the ID number or the employer a work health
check prints. What was read is shown to be checked and fixed before anything is saved, as every lab lays its PDF out
its own way; a scanned PDF (an image) has no text to read. Results can be typed in too, and on the phone alone that is
the only way (reading needs the server).

**Out of range**: below or above the lab's range. HDL, the kidneys' filtration and vitamin D have a floor, printed as
"< 40" as often as "> 40": below it is low. A result the lab marked (\*) whose range could not be read is shown as out of
range without a side.

## ECG

A strip is a single lead's samples (int16, `unitUv` µV each, at its `hz`), from openHealth's own device (ESP32 +
AD8232, 500 Hz) or a Polar H10 chest strap (130 Hz). `core/ecg.ts` measures it whole when it arrives:

- **Cleaning**: the baseline's wander off (high-pass 0.5 Hz), the muscles' noise off (low-pass 40 Hz) and the mains'
  hum (notch 50 Hz) when the sampling allows; second-order Butterworth filters run forwards and backwards, so nothing
  is delayed. That is what the paper shows.
- **Beats**: Pan J, Tompkins WJ. *A real-time QRS detection algorithm*. IEEE Trans Biomed Eng 1985;32(3):230–236 — the
  QRS band (5–15 Hz), its slope squared and integrated over 150 ms, adaptive signal and noise thresholds, a 200 ms
  refractory period, a T wave told apart by its slope and a search back for a missed beat. Each beat is then placed at
  its R, the largest swing nearby either way (a lead placed upside down still works).
- **Rate and variability**: the heart rate from the median RR; RMSSD and SDNN only over the regular intervals (within
  20 % of the median), so an ectopic beat and the pause after it don't count as variability.
- **Signal quality — not rhythm**: each beat (±100 ms) against the strip's typical beat by correlation, the median of
  those (template matching, a usual ECG signal-quality index); plus electrodes off (the AD8232's LO+/LO−), saturation
  and gaps. An ectopic beat is still a clean one: a strip with them is "clean signal" with its intervals **off the
  rhythm** counted, and nothing is said about what they mean.
- **Checked** against the beats cardiologists annotated in the MIT-BIH Arrhythmia Database (records 100, 105 and 119,
  `core/fixtures/mitdb`): every annotated beat found within 150 ms, none made up, at the records' 360 Hz and resampled
  to 500 and 130 Hz.

**On paper**: 25 mm/s and 10 mm/mV, 1 mm and 5 mm squares, as a clinic prints it.

**Not a medical device**: it counts beats and measures intervals; it does not read rhythms (arrhythmias, atrial
fibrillation) or diagnose anything, and every ECG screen says so. **Safety**: the device runs on its battery only;
never with the electrodes on while it is plugged into a charger, a computer or the mains.

## Sleep

The hours asleep and the stages are the band's own estimate, from movement and pulse; openHealth adds them up and does not
work the stages out again. The night belongs to the day the person woke up in; a nap is its own stretch, added to the day.

**Where a night begins and ends** (`core/sleep.ts`, `corrected`). A band takes someone lying awake and still, going to sleep or
after waking up, for light sleep. What the band gave is kept as it came; each time a night is shown, its ends are corrected:

- Two stretches of a band less than two hours apart are one night, awake in between (a band that cuts a night in two when the
  person gets up). Further apart, the shorter one is a nap.
- The phone app opened (metric `awake`, the minute it came to the front, only with a band added): within 45 minutes of an
  end, the person was awake from the beginning up to then, or from then to the end; in the middle, for five minutes.
- The pulse, from the same band: at either end, two readings or more in a row at the night's median plus 8 bpm or 12 %
  (whichever is more) are someone awake; the end goes half way between the last calm reading and them, by 90 minutes at
  most. One high reading alone is not enough: it may be a moment awake or REM. Sleep lowers the heart rate below waking
  rest and waking raises it again, which is what this reads (Trinder J, et al. *Autonomic activity during human sleep as a
  function of time and sleep stage*. J Sleep Res 2001;10:253–264, [doi:10.1046/j.1365-2869.2001.00263.x](https://doi.org/10.1046/j.1365-2869.2001.00263.x)).
- The person's own times (Sleep → Times of the night) are over all of that, within what the band saw.

The Sleep screen says what moved them, and what the band said.

**How far to trust them**: compared at home with a sleep EEG headband, four devices of this kind (none of them the bands read
here) got the night's totals right on most nights, were better at detecting sleep than wake, and varied a lot in the stages:
"these devices, in their current form, are still best utilized for tracking sleep-wake outcomes and not sleep stages" (Chinoy
ED, Cuellar JA, Jameson JT, Markwald RR. *Performance of Four Commercial Wearable Sleep-Tracking Devices Tested Under
Unrestricted Conditions at Home in Healthy Young Adults*. Nat Sci Sleep 2022;14:493–516,
[doi:10.2147/NSS.S348795](https://doi.org/10.2147/NSS.S348795)). The Sleep screen says so, and no stage has a "good" amount.

## A band's readings

Heart rate, oxygen, variability, stress and skin temperature through the day are shown as the band gives them, with their day's
average, lowest and highest. There are no thresholds or colours on them.

- **Warnings on the wrist** (a band that vibrates by itself; all off until turned on) go by figures the person sets, not by a limit of
  openHealth's: nothing is said of what it means that one went off, and it is not kept.
  - *Heart rate*: they begin at 120 and 40 bpm, 20 beats outside the 60 to 100 of an adult at rest
    ([American Heart Association](https://www.heart.org/en/health-topics/high-blood-pressure/the-facts-about-high-blood-pressure/all-about-heart-rate-pulse)),
    so that an ordinary day does not set them off. The band measures every ten minutes and does not know whether one is at rest:
    sport sets it off, and a short rise may go unnoticed.
  - *Not having moved*: it begins at an hour, from 9:00 to 21:00, a habit and not a limit: the World Health Organization recommends
    less time sitting, and found too little evidence to say how much is too much (Bull FC et al. *World Health Organization 2020 guidelines on
    physical activity and sedentary behaviour*. Br J Sports Med 2020;54:1451–1462,
    [doi:10.1136/bjsports-2020-102955](https://doi.org/10.1136/bjsports-2020-102955)).

- **Oxygen** from the wrist is harder than from a finger: less blood reaches the skin there and the signal is noisier (e.g.
  *Prospective clinical validation of the Empatica EmbracePlus wristband as a reflective pulse oximeter*, Front Digit Health 2023,
  [PMC10726006](https://pmc.ncbi.nlm.nih.gov/articles/PMC10726006/)), and any pulse
  oximeter is affected by poor circulation and skin temperature
  ([FDA](https://www.fda.gov/consumers/consumer-updates/pulse-oximeters-and-oxygen-concentrators-what-know-about-home-oxygen-therapy)).
  A low value alone means little. It is not mixed with the SpO2 readings of a finger oximeter.
- **Stress** is a score of the band's maker, unpublished: shown as such.
- **Steps**: the band and Health Connect count the same steps, and each misses some, so they are never added: of each stretch of the
  day the higher of the two counts, and the day is the sum of its stretches (`stepsTogether`). The stretch is the shortest that both
  tell: a quarter of an hour, or an hour with a band that counts by the hour (the H59 Ultra). It can come out a little high (the
  same steps on either side of a change of stretch) or low (both worn at different times of one stretch), and high for days whose
  app wrote them into Health Connect as a single long record, which it spreads evenly. A day whose total in Health Connect is
  higher keeps that total. The minutes walking and running are the band's.
- **Days**: an average is only drawn for days that are over.
- **Blood pressure without a cuff** is worked out by the band from the pulse, and its maker does not say how. It is called
  "Estimated blood pressure", it is kept and drawn apart, and it never counts in the readings of the blood-pressure monitor, their
  averages or their category: no category, limit or colour is put on it. "Recent guidelines by the European Society of Hypertension do
  not recommend cuffless devices for the diagnosis and management of hypertension", and "fundamental questions regarding their
  accuracy, performance, and implementation need to be carefully addressed before they can be recommended for clinical use"
  (*Cuffless blood pressure measuring devices: review and statement by the European Society of Hypertension Working Group on Blood
  Pressure Monitoring and Cardiovascular Variability*, J Hypertens 2022,
  [doi:10.1097/HJH.0000000000003224](https://doi.org/10.1097/HJH.0000000000003224)). The FDA says
  [not to use them](https://www.fda.gov/medical-devices/safety-communications/do-not-use-unauthorized-devices-measuring-blood-pressure-fda-safety-communication)
  when they are not authorised, as this one is not known to be. Its screen says to decide nothing by it.
- **Not kept**: blood sugar, which some bands claim to give.

## Health Connect

What openHealth reads there comes from other apps; what it writes is chosen one by one in You → Health Connect
(`core/healthOut.ts`). Weight, body fat and blood pressure go from the start; the rest once turned on, with all there is of it.

| Goes as | From | |
|---|---|---|
| Weight, body fat, blood pressure, resting heart rate | the scale, the monitor, typed in | |
| Lean mass, water, bone | the scale | in kilos: lean mass is the weight without the fat |
| Oxygen saturation | the finger oximeter's readings and the band's | |
| Heart rate | the band | a record an hour, with its readings |
| Heart rate variability | the band | as RMSSD, the only one Health Connect has: the band's maker does not say how it works it out |
| Sleep | the band | with its stages; a night deleted here goes from there |
| Steps | the band | the band's alone, not what openHealth puts together with Health Connect's |

- **What does not go**: stress and the ECG, which Health Connect has no place for; a band's estimated blood pressure, which there would
  pass for a monitor's; and the basal metabolism, from which Health Connect works out the total energy that openHealth reads.
- **What came from another app is not written again**, and openHealth leaves its own records out of what it reads: the steps and a
  session's heart rate are asked for from the other apps only. So nothing is counted twice here.
- **In other apps** that show the steps of all, which app counts at each moment is Health Connect's own order (its data sources and
  priority, in its settings), not openHealth's.
- Each record has a name of its own (`openhealth-…`): writing it again replaces it. Turning one off leaves what went, or deletes it.
  A weigh-in or a reading deleted here stays there.

## Devices

- **Blood-pressure monitors** with the standard Bluetooth Blood Pressure service (0x1810): each Blood Pressure
  Measurement (0x2A35) is read as the specification says (IEEE 11073 SFLOAT values, kPa turned into mmHg, the
  monitor's clock read as local time, the status bits for movement and irregular pulse), in `core/gatt.ts`. The phone
  sets the monitor's clock when it allows it (Current Time 0x2A2B). A reading with the monitor's time is named by it;
  without a clock, by its bytes on the day it arrived, so reading the memory again adds nothing.
- **Xiaomi scales** broadcast every weigh-in in their advertisements (service data 0x181B, `core/xiaomi.ts`). A weigh-in
  is complete when a stable weight carries the impedance, or when the person steps off after a stable weight (shoes or
  socks: no impedance). Named by the scale's address and its clock.
