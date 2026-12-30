import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activitySummary, appRefOf, checkDaily, originName, sessionDecision, shiftDay, withoutCopies, type Session } from './sessions.ts'
import { dayOf } from './measurements.ts'

test('the session in its own app, from what Health Connect says', () => {
  assert.equal(appRefOf('ch.duartesantos.opengym', 'opengym-w-1712345678'), 'opengym:w-1712345678')
  assert.equal(appRefOf('ch.duartesantos.opengym.test', 'opengym-w-iw99'), 'opengym:w-iw99')
  // openGym's weigh-ins are not sessions
  assert.equal(appRefOf('ch.duartesantos.opengym', 'opengym-bw-2026-12-01'), null)
  const uuid = '0b6f1c2e-6d0a-4c7e-9a51-2f3e4d5c6b7a'
  assert.equal(appRefOf('com.toniheredia.openrunning', `openrunning-${uuid}-session`), `openrunning:${uuid}`)
  assert.equal(appRefOf('com.toniheredia.openrunning', `openrunning-${uuid.toUpperCase()}`), `openrunning:${uuid}`)
  assert.equal(appRefOf('com.toniheredia.openslope', `openslope-${uuid}`), `openslope:${uuid}`)
  // Someone else's id that looks like ours is not ours
  assert.equal(appRefOf('com.strava', 'opengym-w-1'), null)
  assert.equal(appRefOf('com.fitbit.FitbitMobile', null), null)
})

test('where a session came from, by name', () => {
  assert.equal(originName('ch.duartesantos.opengym'), 'openGym')
  assert.equal(originName('ch.duartesantos.opengym.test'), 'openGym')
  assert.equal(originName('com.fitbit.FitbitMobile'), 'Fitbit')
  assert.equal(originName('org.unknown.app'), 'org.unknown.app')
  assert.equal(originName(null), null)
})

test('one session however many ways it arrives', () => {
  const s = { source: 'healthconnect' as const, sport: 'run' as const, start: 1_000_000, origin: 'com.fitbit.FitbitMobile', appRef: null }
  const kept = (over: object) => ({ id: 'k', source: 'healthconnect' as const, sourceRef: 'r', sport: 'run' as const, start: 1_000_000, origin: 'com.fitbit.FitbitMobile', appRef: null, ...over })
  assert.deepEqual(sessionDecision(s, {}), { action: 'insert', supersede: null })
  assert.deepEqual(sessionDecision(s, { same: kept({}) }), { action: 'update', id: 'k' })
  assert.deepEqual(sessionDecision(s, { same: kept({ deletedAt: 5 }) }), { action: 'exists', id: 'k' })
  // The same app, the same sport, a minute apart: written twice
  assert.deepEqual(sessionDecision(s, { near: kept({ start: 1_060_000 }) }), { action: 'skip', id: 'k' })
  assert.deepEqual(sessionDecision(s, { near: kept({ start: 1_200_000 }) }), { action: 'insert', supersede: null })
  assert.deepEqual(sessionDecision(s, { near: kept({ origin: 'com.strava' }) }), { action: 'insert', supersede: null })
  // Its app's own link against Health Connect's copy, either order
  const og = { ...s, sport: 'strength' as const, appRef: 'opengym:w-1' }
  assert.deepEqual(sessionDecision(og, { sameApp: kept({ source: 'opengym', appRef: 'opengym:w-1' }) }), { action: 'skip', id: 'k' })
  assert.deepEqual(sessionDecision({ ...og, source: 'opengym' }, { sameApp: kept({ appRef: 'opengym:w-1' }) }), { action: 'insert', supersede: 'k' })
})

test('what another app noticed by itself over one of ours is not another session', () => {
  const M = 60_000
  const s = (over: object) => ({ source: 'healthconnect' as const, sport: 'run' as Session['sport'], start: 0, end: 30 * M, appRef: null as string | null, ...over })
  const ours = s({ appRef: 'openrunning:0b6f1c2e-6d0a-4c7e-9a51-2f3e4d5c6b7a' })
  const inside = s({ start: 5 * M, end: 26 * M })
  assert.deepEqual(withoutCopies([inside, ours]), [ours])
  // Running and walking in turns, taken for a walk
  assert.deepEqual(withoutCopies([s({ sport: 'walk', start: -5 * M, end: 28 * M }), ours]), [ours])
  // Mostly outside (the walk home), another sport, typed in by hand, or nobody's: theirs
  const home = s({ sport: 'walk', start: 25 * M, end: 60 * M }), gym = s({ sport: 'strength' }), typed = s({ source: 'manual' })
  assert.deepEqual(withoutCopies([home, gym, typed, ours]), [home, gym, typed, ours])
  assert.deepEqual(withoutCopies([inside, s({})]), [inside, s({})])
  // A page without ours in it
  assert.deepEqual(withoutCopies([inside], [ours]), [])
})

test('a day of steps', () => {
  assert.deepEqual(checkDaily({ day: '2026-12-22', steps: 9123.4, activeKcal: 455 }), { ok: true, d: { day: '2026-12-22', steps: 9123, activeKcal: 455, totalKcal: null } })
  assert.equal(checkDaily({ day: '22/12/2026' }).ok, false)
  assert.equal(checkDaily({ day: '2026-12-22', steps: -1 }).ok, false)
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28')
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01')
})

test('the week: a session late in the evening counts on its own day where it was', () => {
  const s = (start: number, sport: Session['sport'], kcal: number | null): Session => ({
    id: String(start), sport, start, end: start + 45 * 60_000, tz: 'Europe/Madrid', title: '', kcal, totalKcal: null, distanceM: null, elevGainM: null,
    hrAvg: null, hrMax: null, details: {}, source: 'healthconnect', sourceRef: String(start), origin: null, appRef: null, createdAt: 0, updatedAt: 0,
  })
  // 23:30 in Madrid on the 21st is the 21st, though it is already the 22nd nowhere but UTC+2 and beyond
  const late = Date.UTC(2026, 11, 21, 22, 30)
  const a = activitySummary([s(late, 'run', 400), s(Date.UTC(2026, 11, 22, 8), 'strength', null), s(Date.UTC(2026, 11, 10, 8), 'ride', 900)],
    [{ day: '2026-12-22', steps: 4000, activeKcal: 200, totalKcal: null, totalEstimated: false, bmrKcal: null }, { day: '2026-12-21', steps: 10000, activeKcal: 600, totalKcal: 2500, totalEstimated: false, bmrKcal: null }], '2026-12-22', (at, tz) => dayOf(at, tz))
  assert.equal(a.today.sessions.length, 1)
  assert.equal(a.today.sessions[0].sport, 'strength')
  assert.equal(a.week.sessions, 2)
  assert.equal(a.week.minutes, 90)
  assert.equal(a.week.kcal, 400)
  // Averages over the finished days: today is not over
  assert.equal(a.week.steps, 10000)
  assert.equal(a.week.totalKcal, 2500)
})
