import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dayPoints, dayRings, DEFAULT_GOALS, hourPoints, isActivityGoals, moveGoal, restingOf, ringPart, sessionPoints } from './rings.ts'

const at = (iso: string) => Date.parse(iso)
const minute = (iso: string) => at(iso) / 60_000
const session = (sport: string, start: string, minutes: number, over: object = {}) =>
  ({ sport, start: at(start), end: at(start) + minutes * 60_000, distanceM: null, hrAvg: null, ...over }) as Parameters<typeof sessionPoints>[0]

test('a session: by its sport, a walk by its pace, the pulse only ever higher', () => {
  assert.equal(sessionPoints(session('run', '2027-01-10T08:00:00Z', 30), null), 2)
  assert.equal(sessionPoints(session('strength', '2027-01-10T08:00:00Z', 60), null), 1)
  assert.equal(sessionPoints(session('yoga', '2027-01-10T08:00:00Z', 60), null), 0)
  // 5 km in an hour is brisk; 3 km is a stroll
  assert.equal(sessionPoints(session('walk', '2027-01-10T08:00:00Z', 60, { distanceM: 5000 }), null), 1)
  assert.equal(sessionPoints(session('walk', '2027-01-10T08:00:00Z', 60, { distanceM: 3000 }), null), 0)
  // 30 years old, resting 60: 190 at most, 112 is 40 % of the reserve and 138 is 60 %
  assert.equal(sessionPoints(session('yoga', '2027-01-10T08:00:00Z', 60, { hrAvg: 115 }), 30), 1)
  assert.equal(sessionPoints(session('strength', '2027-01-10T08:00:00Z', 60, { hrAvg: 140 }), 30), 2)
  assert.equal(sessionPoints(session('run', '2027-01-10T08:00:00Z', 30, { hrAvg: 100 }), 30), 2)
})

test('the hours: the same walk from a session, the band and Health Connect counts once', () => {
  const walk = session('walk', '2027-01-10T10:00:00Z', 60, { distanceM: 5200 })
  const again = session('walk', '2027-01-10T10:00:00Z', 60)
  const h = minute('2027-01-10T10:00:00Z')
  const hours = hourPoints({
    sessions: [walk, again],
    steps: [[h, 6000]], walkMin: [[h, 55]], runMin: [],
    stepsHc: [[h, 1600], [h + 15, 1550], [h + 30, 1700], [h + 45, 1500]],
    age: null,
  })
  assert.deepEqual([...hours], [[h, 60]])
})

test('the band: running two a minute, walking one when the pace was brisk; Health Connect by its quarters', () => {
  const h = minute('2027-01-10T18:00:00Z'), k = minute('2027-01-10T19:00:00Z')
  // 18:00, 20 minutes running and 30 walking, 5000 steps: a hundred a minute
  // 19:00, 40 minutes walking about the house, 1600 steps: no points
  const band = hourPoints({ sessions: [], steps: [[h, 5000], [k, 1600]], walkMin: [[h, 30], [k, 40]], runMin: [[h, 20]], age: null })
  assert.deepEqual([...band], [[h, 70], [k, 0]])
  const hc = hourPoints({ sessions: [], stepsHc: [[h, 1600], [h + 15, 900], [h + 30, 1500]], age: null })
  assert.deepEqual([...hc], [[h, 30]])
})

test('the days and the rings', () => {
  const hours = new Map([[minute('2027-01-10T22:00:00Z'), 30], [minute('2027-01-10T23:00:00Z'), 20]])
  // In Madrid 23:00 UTC is already the 11th
  const days = dayPoints(hours, ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(ms))
  assert.deepEqual([...days], [['2027-01-10', 30], ['2027-01-11', 20]])
  const r = dayRings('2027-01-10', { activeKcal: 600, steps: 4000 }, 30, DEFAULT_GOALS, 500)
  assert.deepEqual(r, { day: '2027-01-10', move: [600, 500], points: [30, 21], steps: [4000, 8000] })
  assert.equal(ringPart(r.move), 1.2)
  assert.equal(ringPart([30_000, 8000]), 2)
  assert.equal(ringPart([null, 8000]), 0)
})

test('goals: the move one from the last weeks when none is set; checked', () => {
  assert.equal(moveGoal(DEFAULT_GOALS, [300, 420, 380, null, 510, 440, 460, 390]), 400)
  assert.equal(moveGoal(DEFAULT_GOALS, [300, 420]), 400)
  assert.equal(moveGoal({ ...DEFAULT_GOALS, move: 650 }, []), 650)
  assert.ok(isActivityGoals({ move: null, points: 150, steps: 8000 }))
  assert.ok(!isActivityGoals({ move: 10, points: 150, steps: 8000 }))
  assert.ok(!isActivityGoals({ move: null, points: 150, steps: 8000, other: 1 }))
})

test('the gym with a band on: its pulse says each minute, not the sport', () => {
  const gym = session('strength', '2027-01-10T18:00:00Z', 60)
  const h = minute('2027-01-10T18:00:00Z')
  // A week of a band: resting about 60. In the gym 80 for forty minutes, then 120 (moderate at 30: 112 and over)
  const week: [number, number][] = Array.from({ length: 1000 }, (_, i) => [h - 10_000 + i * 10, 60 + (i % 30)])
  const gymHr: [number, number][] = [[h, 80], [h + 10, 80], [h + 20, 80], [h + 30, 80], [h + 40, 120], [h + 50, 120]]
  assert.equal(restingOf(week), 61)
  // Each minute by the reading nearest it: from :35 on, the 120s
  assert.deepEqual([...hourPoints({ sessions: [gym], hr: [...week, ...gymHr], age: 30 })], [[h, 25]])
  // Without the band, the sport
  assert.deepEqual([...hourPoints({ sessions: [gym], age: 30 })], [[h, 60]])
  // A run keeps its own: running is vigorous whatever the wrist read
  assert.deepEqual([...hourPoints({ sessions: [session('run', '2027-01-10T18:00:00Z', 30)], hr: gymHr, age: 30 })], [[h, 60]])
  assert.equal(restingOf([]), 60)
})
