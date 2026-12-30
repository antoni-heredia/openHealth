import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.js'

let t
before(async () => { t = await start() })
after(() => t.stop())

const H = 3600_000
const at = (d, h = 9) => Date.UTC(2026, 11, d, h)
const hc = (ref, over = {}) => ({ sport: 'run', start: at(20), end: at(20) + H, source: 'healthconnect', sourceRef: ref, origin: 'com.fitbit.FitbitMobile', ...over })
const post = (as, sessions, prune) => as('/api/v1/sessions', { method: 'POST', body: { sessions, ...(prune ? { prune } : {}) } })
const list = async as => (await as('/api/v1/sessions')).body.sessions

test('sessions in, once each: sent again, edited in their app, a deleted one stays deleted', async () => {
  const as = t.signedIn('ana')
  let r = await post(as, [hc('a', { kcal: 412.4, distanceM: 8040, hrAvg: 151 }), hc('b', { sport: 'strength', start: at(21), end: at(21) + H })])
  assert.equal(r.status, 201)
  assert.equal(r.body.created, 2)
  r = await post(as, [hc('a', { kcal: 412.4, distanceM: 8040, hrAvg: 151 })])
  assert.equal(r.body.created, 0)
  // The same record changed in Health Connect (its title): updated, not added
  r = await post(as, [hc('a', { kcal: 412.4, distanceM: 8040, hrAvg: 151, title: 'Long run' })])
  assert.equal(r.body.created, 0)
  const s = await list(as)
  assert.equal(s.length, 2)
  assert.equal(s.find(x => x.sourceRef === 'a').title, 'Long run')
  assert.equal(s.find(x => x.sourceRef === 'a').kcal, 412)
  // Deleted here: Health Connect sending it again does not bring it back
  const id = s.find(x => x.sourceRef === 'b').id
  assert.deepEqual((await as('/api/v1/sessions/delete', { method: 'POST', body: { ids: [id] } })).body.deleted, [id])
  await post(as, [hc('b', { sport: 'strength', start: at(21), end: at(21) + H })])
  assert.equal((await list(as)).length, 1)
  assert.equal((await as('/api/v1/sessions/restore', { method: 'POST', body: { ids: [id] } })).body.restored, 1)
  assert.equal((await list(as)).length, 2)
})

test('a session in its own app is kept once: two copies in Health Connect, then the link', async () => {
  const as = t.signedIn('ben')
  const og = { sport: 'strength', start: at(18, 18), end: at(18, 19), source: 'healthconnect', origin: 'ch.duartesantos.opengym', appRef: 'opengym:w-171' }
  await post(as, [{ ...og, sourceRef: 'hc-1' }, { ...og, sourceRef: 'hc-2', origin: 'ch.duartesantos.opengym.test' }])
  assert.equal((await list(as)).length, 1)
  // openGym's own link knows more: its copy takes the place of Health Connect's
  const r = await post(as, [{ ...og, source: 'opengym', sourceRef: 'w-171', origin: null, details: { volumeKg: 5400, sets: 18 } }])
  assert.equal(r.body.created, 1)
  const s = await list(as)
  assert.equal(s.length, 1)
  assert.equal(s[0].source, 'opengym')
  assert.deepEqual(s[0].details, { volumeKg: 5400, sets: 18 })
  // Health Connect again: still one
  await post(as, [{ ...og, sourceRef: 'hc-1' }])
  assert.equal((await list(as)).length, 1)
})

test('an app that wrote the same workout twice, and sessions deleted in Health Connect', async () => {
  const as = t.signedIn('cris')
  const w = (ref, s) => hc(ref, { start: s, end: s + H })
  await post(as, [w('x1', at(10)), w('x2', at(10) + 60_000), w('x3', at(12))])
  assert.equal((await list(as)).length, 2)
  // Read again from the 11th on: x3 is not there any more, x1 (before the window) stays
  const r = await post(as, [], { source: 'healthconnect', from: at(11, 0), to: at(13, 0) })
  assert.equal(r.body.pruned, 1)
  assert.deepEqual((await list(as)).map(s => s.sourceRef), ['x1'])
})

test('checks', async () => {
  const as = t.signedIn('dani')
  const bad = async (s, field) => {
    const r = await post(as, [s])
    assert.equal(r.status, 400, JSON.stringify(s))
    assert.equal(r.body.field, field)
  }
  await bad(hc('z', { sport: 'quidditch' }), 'sport')
  await bad(hc('z', { end: at(20) - 1 }), 'end')
  await bad(hc('z', { end: at(20) + 8 * 24 * H }), 'end')
  await bad(hc('z', { hrAvg: 400 }), 'hrAvg')
  await bad(hc('z', { appRef: 'strava:1' }), 'appRef')
  await bad({ sport: 'run', start: at(20), end: at(20) + H, source: 'healthconnect' }, 'sourceRef')
  await bad(hc('z', { details: { x: 'y'.repeat(5000) } }), 'details')
  assert.equal((await as('/api/v1/sessions?sport=nope')).status, 400)
  assert.equal((await as('/api/v1/sessions/nope')).status, 404)
  assert.equal((await post(as, [], { source: 'opengym', from: 0, to: 1 })).status, 400)
})

test('days and the week, in the person\'s zone', async () => {
  const as = t.signedIn('eva')
  const now = Date.now()
  // Where it is midday now: two hours ago is today there, whatever the time the tests are run at (Etc/GMT-5 is UTC+5)
  const ahead = 12 - new Date(now).getUTCHours()
  const zone = `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now)
  const yesterday = new Date(Date.parse(today + 'T12:00:00Z') - 86400_000).toISOString().slice(0, 10)
  let r = await as('/api/v1/daily', { method: 'PUT', body: { days: [{ day: today, steps: 8000, activeKcal: 420 }, { day: yesterday, steps: 12000, activeKcal: 600 }] } })
  assert.equal(r.body.saved, 2)
  // The latest wins
  await as('/api/v1/daily', { method: 'PUT', body: { days: [{ day: today, steps: 9100, activeKcal: 455 }] } })
  assert.equal((await as(`/api/v1/daily?from=${today}&to=${today}`)).body.days[0].steps, 9100)
  assert.equal((await as('/api/v1/daily', { method: 'PUT', body: { days: [{ day: '2026-13-01' }] } })).status, 400)
  await post(as, [
    hc('r1', { start: now - 2 * H, end: now - H, kcal: 500 }),
    hc('g1', { sport: 'strength', start: now - 30 * H, end: now - 29 * H, kcal: 300 }),
    hc('old', { start: now - 20 * 24 * H, end: now - 20 * 24 * H + H }),
  ])
  const a = (await as(`/api/v1/activity?tz=${encodeURIComponent(zone)}`)).body
  assert.equal(a.today.steps, 9100)
  assert.equal(a.today.activeKcal, 455)
  assert.ok(a.today.sessions.some(s => s.sourceRef === 'r1'))
  assert.equal(a.week.sessions, 2)
  assert.equal(a.week.minutes, 120)
  assert.equal(a.week.kcal, 800)
  // A day on average over the finished days: today is not over
  assert.equal(a.week.steps, 12000)
  assert.equal(a.week.activeKcal, 600)
  assert.deepEqual(a.week.bySport.map(x => x.sport).sort(), ['run', 'strength'])
  assert.equal((await as('/api/v1/activity?tz=Mars/Base')).status, 400)
})

test('energy: Health Connect\'s total, or basal × the day without exercise + the sessions', async () => {
  const as = t.signedIn('hugo')
  const dayAgo = n => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10)
  const [d3, d2, d1] = [dayAgo(3), dayAgo(2), dayAgo(1)]
  assert.equal((await as('/api/v1/profile', { method: 'PUT', body: { activityLevel: 'lazy' } })).status, 400)
  await as('/api/v1/profile', { method: 'PUT', body: { sex: 'm', heightCm: 180, birthDate: '1986-05-10', activityLevel: 'light' } })
  await as('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: Date.parse(d3 + 'T08:00:00Z'), value: { kg: 80 } } })
  await as('/api/v1/daily', { method: 'PUT', body: { days: [{ day: d2, steps: 9000, activeKcal: 650, totalKcal: 2600 }, { day: d1, steps: 7000, activeKcal: 500 }] } })
  const start = Date.parse(d1 + 'T10:00:00Z')
  await post(as, [hc('gym', { sport: 'strength', start, end: start + H, kcal: 300 })])
  const days = (await as(`/api/v1/daily?from=${d2}&to=${d1}&tz=UTC`)).body.days
  const by = Object.fromEntries(days.map(d => [d.day, d]))
  // Health Connect said it: as it is
  assert.equal(by[d2].totalKcal, 2600)
  assert.equal(by[d2].totalEstimated, false)
  // Not said: Mifflin–St Jeor (10·80 + 6.25·180 − 5·age + 5) × 1.55 (light) + the gym's 300
  const age = new Date(d1).getUTCFullYear() - 1986 - (d1.slice(5) < '05-10' ? 1 : 0)
  const bmr = 10 * 80 + 6.25 * 180 - 5 * age + 5
  assert.equal(by[d1].bmrKcal, Math.round(bmr))
  assert.equal(by[d1].totalKcal, Math.round(Math.round(bmr) * 1.55 + 300))
  assert.equal(by[d1].totalEstimated, true)
  assert.equal(by[d1].activeKcal, 500)
  // Without the zone: only what was stored
  assert.equal((await as(`/api/v1/daily?from=${d2}&to=${d1}`)).body.days[0].totalEstimated, undefined)
  // A weigh-in with the scale\'s basal metabolism takes over from the formula
  await as('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: Date.parse(d3 + 'T09:00:00Z'), value: { kg: 80, bmrKcal: 1800 } } })
  const a = (await as('/api/v1/activity?tz=UTC')).body
  assert.deepEqual(a.bmr, { kcal: 1800, source: 'scale' })
  // A weigh-in with a body composition: the basal from the lean mass (Katch–McArdle), 370 + 21.6 × 80 × (1 − 0.25)
  await as('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: Date.parse(d3 + 'T10:00:00Z'), value: { kg: 80, fatPct: 25 } } })
  assert.deepEqual((await as('/api/v1/activity?tz=UTC')).body.bmr, { kcal: Math.round(370 + 21.6 * 60), source: 'lean' })
  assert.equal(a.activityLevel, 'light')
  assert.equal(a.week.totalKcal, Math.round((2600 + Math.round(1800 * 1.55 + 300)) / 2))
  assert.equal(a.week.totalEstimated, true)
})

test('a run Google Fit noticed by itself over openRunning\'s: kept, not shown or counted, back if ours goes', async () => {
  const as = t.signedIn('fit')
  const now = Date.now()
  const uuid = '0b6f1c2e-6d0a-4c7e-9a51-2f3e4d5c6b7a'
  await post(as, [
    hc('fit', { start: now - H * 0.9, end: now - H * 0.6, origin: 'com.google.android.apps.fitness', kcal: 89 }),
    hc('or', { start: now - H, end: now - H / 2, origin: 'com.toniheredia.openrunning', appRef: `openrunning:${uuid}`, kcal: 115 }),
  ])
  assert.deepEqual((await list(as)).map(s => s.sourceRef), ['or'])
  // Also in a page that leaves ours out
  assert.deepEqual((await as(`/api/v1/sessions?from=${Math.round(now - H * 0.95)}`)).body.sessions, [])
  const a = (await as('/api/v1/activity?tz=UTC')).body
  assert.equal(a.week.sessions, 1)
  assert.equal(a.week.kcal, 115)
  await as('/api/v1/sessions/delete', { method: 'POST', body: { ids: [(await list(as))[0].id] } })
  assert.deepEqual((await list(as)).map(s => s.sourceRef), ['fit'])
})

test('nobody sees another person\'s sessions', async () => {
  const a = t.signedIn('fede')
  const b = t.signedIn('gala')
  const id = (await post(a, [hc('p')])).body.sessions[0].id
  assert.equal((await b(`/api/v1/sessions/${id}`)).status, 404)
  assert.deepEqual((await b('/api/v1/sessions/delete', { method: 'POST', body: { ids: [id] } })).body.deleted, [])
  assert.equal((await list(b)).length, 0)
})
