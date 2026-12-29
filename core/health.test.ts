import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ageOn, bmi, bpAverage, bpCategory, fatLevel, fatRanges, massSplit, trendDays, visceralLevel, weeklyRate, weightDays } from './health.ts'
import { checkMeasurement, checkValue, dayOf, type Measurement } from './measurements.ts'
import { summarise } from './summary.ts'

const DAY = 86400_000
const T0 = Date.UTC(2026, 11, 1, 7, 0)

const m = (type: Measurement['type'], at: number, value: Record<string, unknown>, tz: string | null = 'Europe/Madrid'): Measurement => ({
  id: crypto.randomUUID(), type, at, tz, value: value as never, source: 'manual', sourceRef: null, device: null, note: '', createdAt: at, updatedAt: at,
})

test('blood-pressure categories follow ESH 2023, the higher of the two', () => {
  assert.equal(bpCategory(115, 75).category, 'optimal')
  assert.equal(bpCategory(119, 79).category, 'optimal')
  assert.equal(bpCategory(120, 70).category, 'normal')
  assert.equal(bpCategory(118, 84).category, 'normal')
  assert.equal(bpCategory(135, 80).category, 'high-normal')
  assert.equal(bpCategory(125, 92).category, 'grade-1')
  assert.equal(bpCategory(165, 85).category, 'grade-2')
  assert.equal(bpCategory(150, 112).category, 'grade-3')
  assert.equal(bpCategory(185, 95).category, 'grade-3')
  assert.equal(bpCategory(150, 85).isolatedSystolic, true)
  assert.equal(bpCategory(150, 95).isolatedSystolic, false)
})

test('the home average leaves out the first day of a week of readings', () => {
  const list = [
    m('bp', T0, { sys: 160, dia: 100 }),
    ...[1, 2, 3, 4].flatMap(d => [m('bp', T0 + d * DAY, { sys: 130, dia: 80, pulse: 60 }), m('bp', T0 + d * DAY + 12 * 3600_000, { sys: 134, dia: 84 })]),
  ]
  const avg = bpAverage(list, T0 - 1)!
  assert.equal(avg.n, 8)
  assert.equal(avg.days, 4)
  assert.equal(avg.sys, 132)
  assert.equal(avg.dia, 82)
  assert.equal(avg.pulse, 60)
  assert.equal(avg.morning, 4)
  assert.equal(avg.evening, 4)
  assert.equal(avg.high, false)
  assert.equal(bpAverage(list, T0 + 10 * DAY), null)
})

test('the weight trend follows a steady loss without lagging behind it', () => {
  // 0.5 kg a week for 20 weeks, every day, with ±0.6 kg of water and dinners
  const noise = (i: number) => 0.6 * Math.sin(i * 2.3) * Math.cos(i * 0.7)
  const daily = weightDays(Array.from({ length: 140 }, (_, i) => m('weight', T0 + i * DAY, { kg: 90 - (0.5 * i) / 7 + noise(i) })))
  const truth = 90 - (0.5 * 139) / 7
  assert.ok(Math.abs(daily.at(-1)!.trend - truth) < 0.3, `daily ${daily.at(-1)!.trend} vs ${truth}`)
  const rate = weeklyRate(daily)!
  assert.ok(rate < -0.4 && rate > -0.6, String(rate))
  // The same loss weighed only every 5 days: no lag either
  const sparse = weightDays(Array.from({ length: 28 }, (_, i) => m('weight', T0 + i * 5 * DAY, { kg: 90 - (0.5 * i * 5) / 7 })))
  assert.ok(Math.abs(sparse.at(-1)!.trend - (90 - (0.5 * 135) / 7)) < 0.3, `sparse ${sparse.at(-1)!.trend}`)
  // A year without weighing, then a reading: the trend goes to it, it does not shoot past
  const gap = weightDays([m('weight', T0, { kg: 100 }), m('weight', T0 + 7 * DAY, { kg: 99 }), m('weight', T0 + 14 * DAY, { kg: 98 }), m('weight', T0 + 380 * DAY, { kg: 90 })])
  assert.ok(Math.abs(gap.at(-1)!.trend - 90) < 0.5, `gap ${gap.at(-1)!.trend}`)
  // Noise around a flat weight stays flat
  const flat = weightDays(Array.from({ length: 60 }, (_, i) => m('weight', T0 + i * DAY, { kg: 80 + noise(i) })))
  assert.ok(Math.abs(flat.at(-1)!.trend - 80) < 0.4 && Math.abs(weeklyRate(flat)!) < 0.15, `flat ${flat.at(-1)!.trend} ${weeklyRate(flat)}`)
  assert.equal(weeklyRate(flat.slice(0, 5)), null)
  // Two weigh-ins the same day count as their mean
  assert.equal(weightDays([m('weight', T0, { kg: 80 }), m('weight', T0 + 3600_000, { kg: 81 })])[0].kg, 80.5)
})

test('BMI and age', () => {
  assert.equal(bmi(80, 180), 24.7)
  assert.equal(bmi(80, null), null)
  assert.equal(ageOn('1990-06-15', new Date('2026-06-14T12:00:00Z')), 35)
  assert.equal(ageOn('1990-06-15', new Date('2026-06-15T12:00:00Z')), 36)
})

test('measurement checks', () => {
  assert.deepEqual(checkValue('weight', { kg: 80.123, fatPct: 21.27, foo: 1 }), { ok: true, value: { kg: 80.12, fatPct: 21.3 } })
  assert.equal(checkValue('weight', { fatPct: 20 }).ok, false)
  assert.equal(checkValue('bp', { sys: 80, dia: 90 }).ok, false)
  assert.deepEqual(checkValue('bp', { sys: 121.4, dia: 79, irregular: true, movement: 'yes', arm: 'left' }),
    { ok: true, value: { sys: 121, dia: 79, irregular: true, arm: 'left' } })
  assert.equal(checkValue('spo2', { pct: 101 }).ok, false)
  const now = T0
  assert.equal(checkMeasurement({ type: 'weight', at: now + 3600_000, value: { kg: 80 } }, now).ok, false)
  assert.equal(checkMeasurement({ type: 'weight', at: now, value: { kg: 80 }, tz: 'Mars/Olympus' }, now).ok, false)
  assert.equal(checkMeasurement({ type: 'weight', at: now, value: { kg: 80 }, id: 'nope' }, now).ok, false)
  const ok = checkMeasurement({ type: 'weight', at: now, value: { kg: 80 }, device: '  Mi Scale  ' }, now)
  assert.ok(ok.ok && ok.m.source === 'manual' && ok.m.device === 'Mi Scale' && ok.m.id === null)
})

test('the day of a reading is where it was taken', () => {
  // 23:30 UTC on 1 December is already 2 December in Madrid
  assert.equal(dayOf(Date.UTC(2026, 11, 1, 23, 30), 'Europe/Madrid'), '2026-12-02')
  assert.equal(dayOf(Date.UTC(2026, 11, 1, 23, 30), null), '2026-12-01')
})

test('the summary', () => {
  const now = T0 + 10 * DAY
  const s = summarise([
    m('weight', T0, { kg: 82 }), m('weight', T0 + 9 * DAY, { kg: 81 }),
    m('bp', T0 + 9 * DAY, { sys: 142, dia: 88 }), m('resting_hr', T0 + 2 * DAY, { bpm: 52 }),
  ], { units: 'metric', birthDate: null, sex: null, heightCm: 180, goalWeightKg: 78, compositionMethod: 'xiaomi', activityLevel: null, todayCards: null, activityGoals: null, updatedAt: 0 }, now)
  assert.equal(s.weight?.latest.value.kg, 81)
  // Nine days apart: the level goes most of the way to the newer one
  assert.equal(s.weight?.trend, 81.39)
  assert.equal(s.weight?.bmi, 25.1)
  assert.equal(s.weight?.toGoal, 3.4)
  assert.equal(s.bp?.category, 'grade-1')
  assert.equal(s.bp?.week?.n, 1)
  assert.equal(s.restingHr?.latest.value.bpm, 52)
  assert.equal(s.spo2, null)
  assert.equal(summarise([], null, now).weight, null)
})

test('body composition: the parts of the weight, the ranges, the trend of fat', () => {
  assert.deepEqual(massSplit({ kg: 80, fatPct: 25, boneKg: 3.1 }), { fatKg: 20, boneKg: 3.1, restKg: 56.9 })
  assert.equal(massSplit({ kg: 80 }), null)
  assert.deepEqual(fatRanges('m', 31), [8, 20, 25])
  assert.deepEqual(fatRanges('f', 45), [23, 34, 40])
  assert.equal(fatRanges('m', 15), null)
  assert.equal(fatRanges(null, 31), null)
  assert.equal(fatLevel(7, [8, 20, 25]), 'low')
  assert.equal(fatLevel(19.9, [8, 20, 25]), 'healthy')
  assert.equal(fatLevel(22, [8, 20, 25]), 'high')
  assert.equal(fatLevel(25, [8, 20, 25]), 'very-high')
  assert.equal(visceralLevel(9), 'healthy')
  assert.equal(visceralLevel(12), 'high')
  assert.equal(visceralLevel(15), 'very-high')
  const fat = trendDays([m('weight', T0, { kg: 80, fatPct: 25 }), m('weight', T0 + DAY, { kg: 80 }), m('weight', T0 + 2 * DAY, { kg: 80, fatPct: 24 })],
    r => (r.value as { fatPct?: number }).fatPct)
  assert.deepEqual(fat.map(d => d.value), [25, 24])
  assert.ok(fat[1].trend < 25 && fat[1].trend > 24)
})
