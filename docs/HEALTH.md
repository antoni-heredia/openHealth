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

Xiaomi's scales measure only weight and impedance (a weak current between the feet). Fat, muscle, water, bone and
visceral fat are worked out from the impedance with the person's height, age and sex, with the formulas Mi Fit uses as
openScale reverse-engineered them (`core/body.ts`, MiScaleLib.java). They are population estimates: they move with
hydration, the time of day and wet or dry feet, so the trend over weeks means more than one number. "Muscle" is lean
body mass (everything that is not fat or bone), as Mi Fit shows it. Without the profile's height, date of birth and sex
only the weight and the impedance are saved; the impedance is always kept, so the composition can be worked out again.

Checked against Zepp Life for the same weigh-in (105.1 kg, a man of 31, 180 cm): fat 33.4 % (Zepp 33.4), water 47.7 %
(47.5), bone 3.58 kg (3.57), muscle 66.6 kg (66.4), visceral fat 14 (13).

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

## Devices

- **Blood-pressure monitors** with the standard Bluetooth Blood Pressure service (0x1810): each Blood Pressure
  Measurement (0x2A35) is read as the specification says (IEEE 11073 SFLOAT values, kPa turned into mmHg, the
  monitor's clock read as local time, the status bits for movement and irregular pulse), in `core/gatt.ts`. The phone
  sets the monitor's clock when it allows it (Current Time 0x2A2B). A reading with the monitor's time is named by it;
  without a clock, by its bytes on the day it arrived, so reading the memory again adds nothing.
- **Xiaomi scales** broadcast every weigh-in in their advertisements (service data 0x181B, `core/xiaomi.ts`). A weigh-in
  is complete when a stable weight carries the impedance, or when the person steps off after a stable weight (shoes or
  socks: no impedance). Named by the scale's address and its clock.
