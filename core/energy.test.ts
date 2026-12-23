import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bmrOn, dayDone, energyDays, energyFor, mifflin } from './energy.ts'
import { BLANK_PROFILE } from './profile.ts'
import type { Measurement } from './measurements.ts'

const w = (at: number, value: object): Measurement => ({ id: String(at), type: 'weight', at, tz: null, value: value as any, source: 'manual', sourceRef: null, device: null, note: '', createdAt: 0, updatedAt: 0 })
const me = { ...BLANK_PROFILE, sex: 'm' as const, heightCm: 180, birthDate: '1986-05-10' }
const D = (s: string) => Date.parse(s + 'T23:59:59Z')

test('Mifflin–St Jeor', () => {
  assert.equal(mifflin(80, 180, 40, 'm'), 1730)
  assert.equal(mifflin(60, 165, 40, 'f'), 1270.25)
})

test('the basal metabolism of a day: the lean mass of 4 weeks, then the scale\'s, then the formula', () => {
  // Katch–McArdle on the median lean mass: a weigh-in far off (the body's water) does not move it
  const lean = [
    w(Date.parse('2026-12-01T08:00:00Z'), { kg: 105, fatPct: 33 }), // 70.35 kg lean
    w(Date.parse('2026-12-08T08:00:00Z'), { kg: 105, fatPct: 45 }), // 57.75: way off
    w(Date.parse('2026-12-15T08:00:00Z'), { kg: 105, fatPct: 32 }), // 71.4
  ]
  assert.deepEqual(bmrOn(D('2026-12-20'), lean, me), { kcal: Math.round(370 + 21.6 * 70.35), source: 'lean' })
  // Older than 4 weeks: not the lean mass any more
  const list = [w(Date.parse('2026-09-01T08:00:00Z'), { kg: 82, bmrKcal: 1850 }), w(Date.parse('2026-12-20T08:00:00Z'), { kg: 80 })]
  assert.deepEqual(bmrOn(D('2026-12-21'), [...lean, ...list.slice(1)], me), { kcal: Math.round(370 + 21.6 * 70.35), source: 'lean' })
  assert.deepEqual(bmrOn(D('2026-10-01'), list, me), { kcal: 1850, source: 'scale' })
  // Over 90 days since the scale's: the formula with the latest weight then (80 kg, 40 years old)
  assert.deepEqual(bmrOn(D('2026-12-21'), list, me), { kcal: 1730, source: 'formula' })
  // Before any weigh-in: the first one's weight
  assert.deepEqual(bmrOn(D('2026-01-01'), list.slice(1), me), { kcal: 1735, source: 'formula' }) // 39 then
  // Not enough of the profile for the formula
  assert.equal(bmrOn(D('2026-12-21'), list.slice(1), { ...me, sex: null }), null)
})

test('a day\'s energy: Health Connect\'s total, or basal × the day without exercise + the sessions', () => {
  const opts = { weighIns: [w(Date.parse('2026-12-01T08:00:00Z'), { kg: 80 })], profile: { ...me, activityLevel: 'active' as const }, endOf: D, today: '2026-12-22', doneToday: 0.5 }
  const days = energyDays([
    { day: '2026-12-20', steps: 9000, activeKcal: 700, totalKcal: 2900 },
    { day: '2026-12-21', steps: 6000, activeKcal: 400 },
    { day: '2026-12-22', steps: 3000, activeKcal: 150 },
  ], new Map([['2026-12-21', 350], ['2026-12-19', 500]]), opts)
  const by = Object.fromEntries(days.map(d => [d.day, d]))
  assert.equal(by['2026-12-20'].totalKcal, 2900)
  assert.equal(by['2026-12-20'].totalEstimated, false)
  // 1730 × 1.7 + 350
  assert.equal(by['2026-12-21'].totalKcal, Math.round(1730 * 1.7 + 350))
  assert.equal(by['2026-12-21'].activeKcal, 400)
  // Today, half gone: half the day's basal so far
  assert.equal(by['2026-12-22'].totalKcal, Math.round(1730 * 1.7 * 0.5))
  // A day with a session and nothing from Health Connect: its active energy is the session's
  assert.equal(by['2026-12-19'].activeKcal, 500)
  assert.equal(by['2026-12-19'].steps, null)
  // Without an answer about the day: sitting (1.4)
  const plain = energyDays([{ day: '2026-12-21', steps: null, activeKcal: null }], new Map(), { ...opts, profile: me })
  assert.equal(plain[0].totalKcal, Math.round(1730 * 1.4))
})

test('the sessions counted on their own day where they were, and how much of today has gone', () => {
  const s = (iso: string, kcal: number) => ({ start: Date.parse(iso), tz: 'Europe/Madrid', kcal })
  // 23:30 in Madrid on the 21st: the 21st
  const days = energyFor([], [s('2026-12-21T22:30:00Z', 300), s('2026-12-21T08:00:00Z', 100)], [], me, 'Europe/Madrid', Date.parse('2026-12-22T11:00:00Z'))
  assert.deepEqual(days.map(d => [d.day, d.activeKcal]), [['2026-12-21', 400]])
  assert.equal(dayDone(Date.parse('2026-12-22T11:00:00Z'), 'Europe/Madrid'), 0.5)
})
