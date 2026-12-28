import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OUT, OUT_AT_FIRST, OUT_CURVES, OUT_READINGS, outOfCurve, outOfReading, outOfSleep, type Out } from './healthOut.ts'
import type { Point } from './curves.ts'

const TZ = 'Europe/Madrid'
const at = (iso: string) => Date.parse(iso)
const minute = (iso: string) => at(iso) / 60_000
const on = (...kinds: Out[]) => new Set<Out>(kinds)
const scale = { id: 'a1', type: 'weight' as const, at: at('2026-12-28T07:00:00Z'), tz: TZ, source: 'ble' as const, device: 'Mi', updatedAt: 9, value: { kg: 80, fatPct: 20, waterPct: 55, boneKg: 3.1, bmrKcal: 1700 } }
const curve = (metric: string, points: Point[]) => ({ metric, tz: TZ, device: 'H59 Ultra', updatedAt: 7, points })
const NOW = at('2026-12-28T12:30:00Z')

test('each kind comes from somewhere, and until someone chooses only what always went out does', () => {
  for (const k of OUT) assert.ok(OUT_READINGS[k] || OUT_CURVES[k] || k === 'sleep', k)
  assert.deepEqual(OUT_AT_FIRST, ['weight', 'fat', 'bp'])
})

test('a weigh-in: only the parts that are on, each with its name', () => {
  assert.deepEqual(outOfReading(scale, on('weight'), TZ), [{ id: 'a1-weight', version: 9, tz: TZ, device: 'Mi', manual: false, at: scale.at, type: 'weight', kg: 80 }])
  assert.deepEqual(outOfReading(scale, on('weight', 'fat'), TZ).map(r => r.id), ['a1-weight', 'a1-fat'])
  assert.deepEqual(outOfReading(scale, on('composition'), TZ).map(r => [r.type, 'kg' in r && r.kg]), [['lean', 64], ['water', 44], ['bone', 3.1]])
  assert.deepEqual(outOfReading({ ...scale, value: { kg: 80 } }, on(...OUT), TZ).map(r => r.type), ['weight'])
  assert.deepEqual(outOfReading(scale, on(), TZ), [])
})

test('what another app measured is not written back', () => {
  for (const source of ['healthconnect', 'opengym'] as const) assert.deepEqual(outOfReading({ ...scale, source } as never, on(...OUT), TZ), [])
})

test('blood pressure, resting heart rate and oxygen typed in', () => {
  const m = { id: 'b', at: 5, source: 'manual' as const }
  assert.deepEqual(outOfReading({ ...m, type: 'bp', value: { sys: 120, dia: 80, arm: 'left' } }, on('bp'), TZ), [{ id: 'b-bp', version: 1, tz: TZ, device: null, manual: true, at: 5, type: 'bp', sys: 120, dia: 80, arm: 'left' }])
  assert.deepEqual(outOfReading({ ...m, type: 'resting_hr', value: { bpm: 52 } }, on('resting_hr'), TZ).map(r => r.id), ['b-resting_hr'])
  assert.deepEqual(outOfReading({ ...m, type: 'spo2', value: { pct: 97 } }, on('spo2'), TZ).map(r => r.id), ['b-spo2'])
})

test('the pulse, an hour a record, and none past now', () => {
  const m = minute('2026-12-28T10:50:00Z')
  const out = outOfCurve(curve('hr', [[m, 60], [m + 9, 62], [m + 10, 64], [m + 80, 70], [m + 110, 71]]), NOW)
  assert.deepEqual(out.map(r => r.type === 'hr' && r.samples.length), [2, 1, 1])
  const [first] = out
  assert.ok(first.type === 'hr')
  assert.deepEqual([first.start, first.end], [m * 60_000, (m + 10) * 60_000])
  assert.equal(first.id, `hr-${Math.floor(m / 60)}`)
  // A reading of this very minute ends now, never before it began
  const [last] = outOfCurve(curve('hr', [[NOW / 60_000 - 0, 60], [NOW / 60_000 - 1, 61]]), NOW)
  assert.ok(last.type === 'hr' && last.end <= NOW && last.end > last.start && last.samples.length === 1)
  assert.deepEqual(outOfCurve(curve('hr', []), NOW), [])
})

test('oxygen and variability, one by one; what Health Connect would refuse stays out', () => {
  const m = minute('2026-12-28T10:00:00Z')
  assert.deepEqual(outOfCurve(curve('spo2', [[m, 97], [m + 10, 96]]), NOW).map(r => r.id), [`spo2-${m}`, `spo2-${m + 10}`])
  assert.deepEqual(outOfCurve(curve('hrv', [[m, 45], [m + 10, 230]]), NOW).map(r => r.type === 'hrv' && r.ms), [45])
})

test('steps: each count for its stretch, the last one up to now, never one over another', () => {
  const h = minute('2026-12-28T10:00:00Z')
  const hourly = outOfCurve(curve('steps', [[h, 500], [h + 60, 20], [h + 120, 300]]), NOW)
  assert.deepEqual(hourly.map(r => r.type === 'steps' && (r.end - r.start) / 60_000), [60, 60, 30])
  const quarters = outOfCurve(curve('steps', [[h, 50], [h + 15, 20], [h + 75, 30]]), NOW)
  assert.deepEqual(quarters.map(r => r.type === 'steps' && (r.end - r.start) / 60_000), [15, 15, 15])
})

test('no other curve goes out: stress, and a pressure without a cuff', () => {
  const m = minute('2026-12-28T10:00:00Z')
  for (const metric of ['stress', 'bp_sys', 'bp_dia', 'steps_hc', 'temp', 'walk_min']) assert.deepEqual(outOfCurve(curve(metric, [[m, 60]]), NOW), [])
})

test('a night, its stages one after the other and none past its end', () => {
  const start = at('2026-12-27T23:00:00Z')
  const s = outOfSleep({ id: 'n', start, end: start + 60 * 60_000, tz: TZ, device: 'H59', updatedAt: 3, stages: [[20, 'light'], [30, 'deep'], [30, 'rem'], [5, 'awake']] })
  assert.ok(s.type === 'sleep')
  assert.equal(s.id, 'n-sleep')
  assert.deepEqual(s.stages.map(([a, b, x]) => [(a - start) / 60_000, (b - start) / 60_000, x]), [[0, 20, 'light'], [20, 50, 'deep'], [50, 60, 'rem']])
})
