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

**Trend**: an exponentially smoothed moving average with a smoothing of 10 % per day, as in John Walker's *The
Hacker's Diet* (1991): each day's mean weight moves the trend a tenth of the way. Days without a weigh-in are
skipped. **Rate**: the trend's change over the last 28 days (at least one week of data), per week.

**BMI**: weight (the trend) / height² (m), WHO.
