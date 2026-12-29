import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkOwn, checkSleep, cutStages, evidenceOf, nights, sleepDecision, sleepStats, type Sleep } from './sleep.ts'

const at = (iso: string) => Date.parse(iso)
const NOW = at('2027-01-20T12:00:00Z')
const night = (over: object = {}) => ({ start: at('2027-01-19T22:30:00Z'), end: at('2027-01-20T06:30:00Z'), tz: 'Europe/Madrid', device: 'H59_0A1B',
  stages: [[60, 'light'], [90, 'deep'], [30, 'awake'], [60, 'rem'], [240, 'light']], ...over })

test('a night belongs to the day the person woke up, where they were', () => {
  const r = checkSleep(night(), NOW)
  assert.ok(r.ok)
  assert.equal(r.s.day, '2027-01-20')
  // Awake at 23:40 in Madrid is still the 19th; at 00:10, the 20th
  const evening = checkSleep(night({ start: at('2027-01-19T21:00:00Z'), end: at('2027-01-19T22:40:00Z'), stages: [] }), NOW)
  assert.ok(evening.ok && evening.s.day === '2027-01-19')
  const past = checkSleep(night({ start: at('2027-01-19T21:00:00Z'), end: at('2027-01-19T23:10:00Z'), stages: [] }), NOW)
  assert.ok(past.ok && past.s.day === '2027-01-20')
})

test('the stages: joined when they repeat, cut at the end, checked', () => {
  const r = checkSleep(night({ stages: [[60, 'light'], [60, 'light'], [0, 'rem'], [500, 'deep']] }), NOW)
  assert.ok(r.ok)
  assert.deepEqual(r.s.stages, [[120, 'light'], [360, 'deep']])
  assert.equal(checkSleep(night({ stages: [[60, 'coma']] }), NOW).ok, false)
  assert.equal(checkSleep(night({ stages: [[-5, 'deep']] }), NOW).ok, false)
  assert.equal(checkSleep(night({ end: at('2027-01-21T06:30:00Z') }), NOW).ok, false)
  assert.equal(checkSleep(night({ end: at('2027-01-19T22:31:00Z') }), NOW).ok, false)
  assert.equal(checkSleep(night({ tz: 'nowhere' }), NOW).ok, false)
})

test('the night the clocks go back is an hour longer', () => {
  const r = checkSleep(night({ start: at('2026-10-24T21:30:00Z'), end: at('2026-10-25T06:30:00Z'), stages: [] }), NOW)
  assert.ok(r.ok)
  assert.equal(r.s.day, '2026-10-25')
  assert.equal(sleepStats(r.s).asleep, 540) // 23:30 to 7:30 on the clock
})

test('the same night read again replaces itself; two the band joined become one; a deleted one stays deleted', () => {
  const s = { start: 100, end: 500 }
  assert.deepEqual(sleepDecision(s, []), { action: 'insert' })
  assert.deepEqual(sleepDecision(s, [{ id: 'a', start: 500, end: 600 }]), { action: 'insert' })
  assert.deepEqual(sleepDecision(s, [{ id: 'a', start: 100, end: 400 }]), { action: 'update', id: 'a', drop: [] })
  assert.deepEqual(sleepDecision(s, [{ id: 'a', start: 100, end: 150 }, { id: 'b', start: 200, end: 500 }]), { action: 'update', id: 'b', drop: ['a'] })
  assert.deepEqual(sleepDecision(s, [{ id: 'a', start: 100, end: 400, deletedAt: 1 }]), { action: 'skip', id: 'a' })
  assert.deepEqual(sleepDecision(s, [{ id: 'a', start: 100, end: 120 }, { id: 'b', start: 130, end: 500, deletedAt: 1 }]), { action: 'update', id: 'a', drop: [] })
})

test('minutes asleep: every stage but awake; without stages, the whole stretch', () => {
  const r = checkSleep(night(), NOW)
  assert.ok(r.ok)
  assert.deepEqual(sleepStats(r.s), { asleep: 450, inBed: 480, deep: 90, light: 300, rem: 60, awake: 30 })
  assert.equal(sleepStats({ ...r.s, stages: [] }).asleep, 480)
})

test('a day: the night and its naps, from the one band that was worn', () => {
  const make = (id: string, start: string, end: string, device: string): Sleep => {
    const r = checkSleep({ start: at(start), end: at(end), tz: 'UTC', device, stages: [] }, NOW)
    assert.ok(r.ok)
    return { ...r.s, id, createdAt: 0, updatedAt: 0 }
  }
  const out = nights([
    make('nap', '2027-01-20T10:00:00Z', '2027-01-20T10:30:00Z', 'new'),
    make('night', '2027-01-19T23:00:00Z', '2027-01-20T07:00:00Z', 'new'),
    make('other', '2027-01-20T03:00:00Z', '2027-01-20T07:00:00Z', 'old'),
    make('before', '2027-01-18T23:00:00Z', '2027-01-19T06:00:00Z', 'old'),
  ])
  assert.deepEqual(out.map(n => [n.day, n.sleeps.map(s => s.id), n.total.asleep]), [['2027-01-19', ['before'], 420], ['2027-01-20', ['night', 'nap'], 510]])
})

// A night the band cut in two: in bed at 23:40 (UTC) lying still, up from 00:30 to 01:10, asleep again until 09:00, but
// awake from about 08:35, lying still too
const band = (id: string, start: string, end: string, stages: [number, string][], updatedAt = 1): Sleep => {
  const r = checkSleep({ start: at(start), end: at(end), tz: 'UTC', device: 'band', stages }, at('2027-01-21T00:00:00Z'))
  assert.ok(r.ok)
  return { ...r.s, id, createdAt: 0, updatedAt }
}
const cut = () => [
  band('first', '2027-01-19T23:40:00Z', '2027-01-20T00:30:00Z', [[50, 'light']]),
  band('second', '2027-01-20T01:10:00Z', '2027-01-20T09:00:00Z', [[200, 'light'], [60, 'deep'], [210, 'light']]),
]
const minute = (iso: string) => at(iso) / 60_000
/** Every ten minutes from 23:40 to 09:00: 64 asleep, higher at 08:40 and after. */
const pulse = () => {
  const out: [number, number][] = []
  for (let m = minute('2027-01-19T23:40:00Z'); m <= minute('2027-01-20T09:00:00Z'); m += 10) out.push([m, m >= minute('2027-01-20T08:40:00Z') ? 84 : 64])
  return out
}
const clockOf = (ms: number) => new Date(ms).toISOString().slice(11, 16)

test('a night the band cut in two is one, awake in between; a nap far from it is its own', () => {
  const [n] = nights([...cut(), band('nap', '2027-01-20T15:00:00Z', '2027-01-20T15:40:00Z', [[40, 'light']])])
  const [night, nap] = n.sleeps
  assert.deepEqual([night.id, night.parts, clockOf(night.start), clockOf(night.end)], ['second', ['first', 'second'], '23:40', '09:00'])
  assert.deepEqual(night.stages, [[50, 'light'], [40, 'awake'], [200, 'light'], [60, 'deep'], [210, 'light']])
  assert.equal(nap.id, 'nap')
  assert.equal(n.total.awake, 40)
})

test('the pulse: awake lying still at the end, which the band took for light sleep', () => {
  const ev = evidenceOf([{ metric: 'hr', device: 'band', points: pulse(), updatedAt: 5 }])
  const [s] = nights(cut(), ev)[0].sleeps
  assert.deepEqual([clockOf(s.start), clockOf(s.end), s.fixed], ['23:40', '08:35', ['pulse']])
  assert.deepEqual(s.band, { start: at('2027-01-19T23:40:00Z'), end: at('2027-01-20T09:00:00Z') })
  assert.equal(sleepStats(s).inBed, 535)
  // Newer evidence, a newer version for Health Connect
  assert.equal(s.updatedAt, 5)
  // Another band's pulse says nothing of this one's night; one high reading at the end is not enough
  assert.deepEqual(nights(cut(), evidenceOf([{ metric: 'hr', device: 'other', points: pulse(), updatedAt: 5 }]))[0].sleeps[0].fixed, [])
  const once = pulse().map(([m]): [number, number] => [m, m < minute('2027-01-20T09:00:00Z') ? 64 : 90])
  assert.deepEqual(nights(cut(), evidenceOf([{ metric: 'hr', device: 'band', points: once, updatedAt: 5 }]))[0].sleeps[0].fixed, [])
})

test('the app opened: awake then; near an end, all the way to it', () => {
  const opened = ['2027-01-20T00:15:00Z', '2027-01-20T04:00:00Z', '2027-01-20T08:55:00Z'].map(iso => [minute(iso), 1] as [number, number])
  const [s] = nights(cut(), evidenceOf([{ metric: 'awake', device: 'phone', points: opened, updatedAt: 2 }]))[0].sleeps
  assert.deepEqual([clockOf(s.start), clockOf(s.end), s.fixed], ['00:16', '08:55', ['phone']])
  // Up between the two stretches; at 4:00, in the middle, five minutes awake
  assert.deepEqual(cutStages(s.stages, 0, Infinity).filter(x => x[1] === 'awake'), [[40, 'awake'], [5, 'awake']])
  // Together with the pulse
  const both = nights(cut(), evidenceOf([{ metric: 'awake', device: 'phone', points: opened, updatedAt: 2 }, { metric: 'hr', device: 'band', points: pulse(), updatedAt: 5 }]))[0].sleeps[0]
  assert.deepEqual([clockOf(both.start), clockOf(both.end), both.fixed], ['00:16', '08:35', ['phone', 'pulse']])
})

test("the person's own times are over everything else, within what the band saw", () => {
  const own = { start: at('2027-01-20T00:00:00Z'), end: at('2027-01-20T08:30:00Z') }
  const [a, b] = cut()
  const ev = evidenceOf([{ metric: 'hr', device: 'band', points: pulse(), updatedAt: 5 }])
  const [s] = nights([a, { ...b, own }], ev)[0].sleeps
  assert.deepEqual([clockOf(s.start), clockOf(s.end), s.fixed], ['00:00', '08:30', ['own']])
  const wide = nights([{ ...a, own: { start: at('2027-01-19T22:00:00Z'), end: at('2027-01-20T10:00:00Z') } }, b])[0].sleeps[0]
  assert.deepEqual([clockOf(wide.start), clockOf(wide.end)], ['23:40', '09:00'])
  assert.deepEqual(checkOwn(null), { ok: true, own: null })
  assert.equal(checkOwn({ start: own.end, end: own.start }).ok, false)
  const r = checkSleep({ ...night(), own }, NOW)
  assert.ok(r.ok && r.s.own?.start === own.start)
})
