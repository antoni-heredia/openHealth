import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSleep, nights, sleepDecision, sleepStats, type Sleep } from './sleep.ts'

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
