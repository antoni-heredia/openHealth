import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.js'

let t
before(async () => { t = await start() })
after(() => t.stop())

const min = iso => Date.parse(iso) / 60_000
const put = (as, ...curves) => as('/api/v1/curves', { method: 'PUT', body: { curves } })
const hr = (points, over = {}) => ({ device: 'H59_0A1B', metric: 'hr', tz: 'Europe/Madrid', points, ...over })

test('curves: by day where the person was, read twice the same, a day in numbers', async () => {
  const as = t.signedIn('ana')
  const from = min('2026-12-01T22:50:00Z') // 23:50 in Madrid
  const points = Array.from({ length: 6 }, (_, i) => [from + i * 5, 60 + i])
  assert.deepEqual((await put(as, hr(points))).body, { changed: 2 })
  assert.deepEqual((await put(as, hr(points))).body, { changed: 0 })
  const { curves } = (await as('/api/v1/curves?metric=hr&from=2026-12-01&to=2026-12-02')).body
  assert.deepEqual(curves.map(c => [c.day, c.n, c.min, c.max, c.points.length]), [['2026-12-01', 2, 60, 61, 2], ['2026-12-02', 4, 62, 65, 4]])
  const light = (await as('/api/v1/curves?points=0&from=2026-12-02')).body.curves
  assert.equal(light.length, 1)
  assert.equal(light[0].points, undefined)
  assert.equal(light[0].avg, 63.5)
  assert.equal((await put(as, hr([['x', 1]]))).status, 400)
  assert.equal((await as('/api/v1/curves?from=yesterday')).status, 400)
  // Another person sees nothing of it
  assert.deepEqual((await t.signedIn('ben')('/api/v1/curves')).body.curves, [])
  assert.equal((await t.call('/api/v1/curves')).status, 401)
})

test('two bands on the same day: the one worn, and every one to copy them', async () => {
  const as = t.signedIn('cris')
  const from = min('2026-12-05T08:00:00Z')
  await put(as, hr([[from, 60]]), hr([[from, 70], [from + 5, 71]], { device: 'other' }))
  assert.deepEqual((await as('/api/v1/curves')).body.curves.map(c => c.device), ['other'])
  assert.equal((await as('/api/v1/curves?all=1')).body.curves.length, 2)
  assert.deepEqual((await as('/api/v1/bands/delete', { method: 'POST', body: { device: 'other' } })).body, { curves: 1, sleeps: 0 })
  assert.deepEqual((await as('/api/v1/curves')).body.curves.map(c => c.device), ['H59_0A1B'])
  assert.equal((await as('/api/v1/bands/delete', { method: 'POST', body: {} })).status, 400)
})

test("a day's steps: the band's when they are more, never added to Health Connect's", async () => {
  const as = t.signedIn('dani')
  const at = min('2026-12-10T09:00:00Z')
  await as('/api/v1/daily', { method: 'PUT', body: { days: [{ day: '2026-12-10', steps: 5000, activeKcal: 200 }, { day: '2026-12-11', steps: 9000 }] } })
  await put(as, hr([[at, 3000], [at + 15, 3500], [at + 1440, 100], [at + 2880, 700]], { metric: 'steps' }))
  const days = async q => (await as('/api/v1/daily?from=2026-12-09&to=2026-12-13' + q)).body.days.map(d => [d.day, d.steps])
  assert.deepEqual(await days('&tz=Europe/Madrid'), [['2026-12-10', 6500], ['2026-12-11', 9000], ['2026-12-12', 700]])
  // Without a zone, what Health Connect gave (what a phone copies)
  assert.deepEqual(await days(''), [['2026-12-10', 5000], ['2026-12-11', 9000]])
  // Health Connect read again keeps the band's
  await as('/api/v1/daily', { method: 'PUT', body: { days: [{ day: '2026-12-10', steps: 5100, activeKcal: 210 }] } })
  assert.equal((await days('&tz=Europe/Madrid'))[0][1], 6500)
})

test("a day's steps: with Health Connect's through the day, the higher of each stretch", async () => {
  const as = t.signedIn('hugo')
  const at = min('2026-12-10T09:00:00Z')
  await as('/api/v1/daily', { method: 'PUT', body: { days: [{ day: '2026-12-10', steps: 5000, activeKcal: 200 }, { day: '2026-12-11', steps: 9000 }] } })
  // The band in the morning and the phone in the afternoon; the next day, only what Health Connect says of the whole of it
  await put(as, hr([[at, 3000], [at + 60, 1000]], { metric: 'steps' }), hr([[at + 75, 1200], [at + 300, 3800]], { metric: 'steps_hc', device: 'Health Connect' }), hr([[at + 1440, 10]], { metric: 'steps_hc', device: 'Health Connect' }))
  const { days } = (await as('/api/v1/daily?from=2026-12-09&to=2026-12-13&tz=Europe/Madrid')).body
  assert.deepEqual(days.map(d => [d.day, d.steps]), [['2026-12-10', 8000], ['2026-12-11', 9000]])
  // They are no band's
  assert.deepEqual((await as('/api/v1/vitals')).body.metrics.map(m => m.metric), ['steps'])
})

test('nights: read half way and then whole, deleted and not brought back, the last one on Today', async () => {
  const as = t.signedIn('eva')
  const s = (start, end, over = {}) => ({ start: Date.parse(start), end: Date.parse(end), tz: 'Europe/Madrid', device: 'H59_0A1B', stages: [[60, 'light'], [60, 'deep']], ...over })
  const post = (...sleeps) => as('/api/v1/sleeps', { method: 'POST', body: { sleeps } })
  let r = await post(s('2026-12-14T22:30:00Z', '2026-12-15T04:00:00Z'))
  assert.equal(r.status, 201)
  const whole = s('2026-12-14T22:30:00Z', '2026-12-15T06:00:00Z')
  const counts = async s => { const { ids, ...n } = (await post(s)).body; assert.equal(ids.length, 1); return n }
  assert.deepEqual(await counts(whole), { created: 0, updated: 1, existing: 0 })
  assert.deepEqual(await counts(whole), { created: 0, updated: 0, existing: 1 })
  await post(s('2026-12-15T22:30:00Z', '2026-12-16T06:30:00Z'))
  const { nights } = (await as('/api/v1/sleeps?from=2026-12-15')).body
  assert.deepEqual(nights.map(n => [n.day, n.sleeps.length, n.total.inBed, n.total.asleep]), [['2026-12-15', 1, 450, 120], ['2026-12-16', 1, 480, 120]])
  await put(as, hr([[min('2026-12-15T10:00:00Z'), 60], [min('2026-12-16T10:00:00Z'), 58], [min('2026-12-16T10:05:00Z'), 64]]))
  let v = (await as('/api/v1/vitals')).body
  assert.equal(v.night.day, '2026-12-16')
  assert.deepEqual(v.metrics.map(m => [m.metric, m.day, m.last[1], m.n]), [['hr', '2026-12-16', 64, 2]])
  assert.equal(v.metrics[0].points, undefined)
  // Deleted, and the band read again: still deleted; and back
  const id = v.night.sleeps[0].id
  assert.deepEqual((await as('/api/v1/sleeps/delete', { method: 'POST', body: { ids: [id] } })).body.deleted, [id])
  assert.equal((await post(s('2026-12-15T22:30:00Z', '2026-12-16T06:30:00Z'))).body.existing, 1)
  v = (await as('/api/v1/vitals')).body
  assert.equal(v.night.day, '2026-12-15')
  assert.equal((await t.signedIn('fer')('/api/v1/sleeps/restore', { method: 'POST', body: { ids: [id] } })).body.restored, 0)
  assert.equal((await as('/api/v1/sleeps/restore', { method: 'POST', body: { ids: [id] } })).body.restored, 1)
  assert.equal((await as('/api/v1/vitals')).body.night.day, '2026-12-16')
  assert.equal((await post(s('2026-12-15T22:30:00Z', '2026-12-15T22:31:00Z'))).status, 400)
  // Someone with no band
  assert.deepEqual((await t.signedIn('gil')('/api/v1/vitals')).body, { night: null, metrics: [] })
})

test("sleeps: a night cut in two is one, its end where the pulse puts it, the person's own times over both", async () => {
  const as = t.signedIn('ines')
  const band = { tz: 'Europe/Madrid', device: 'H59_0A1B' }
  await as('/api/v1/sleeps', { method: 'POST', body: { sleeps: [
    { ...band, start: Date.parse('2026-12-20T22:40:00Z'), end: Date.parse('2026-12-20T23:30:00Z'), stages: [[50, 'light']] },
    { ...band, start: Date.parse('2026-12-21T00:10:00Z'), end: Date.parse('2026-12-21T08:00:00Z'), stages: [[470, 'light']] },
  ] } })
  const points = []
  for (let m = min('2026-12-20T22:40:00Z'); m <= min('2026-12-21T08:00:00Z'); m += 10) points.push([m, m >= min('2026-12-21T07:40:00Z') ? 85 : 63])
  await put(as, hr(points))
  const [s] = (await as('/api/v1/sleeps?from=2026-12-21&to=2026-12-21')).body.nights[0].sleeps
  assert.equal(s.parts.length, 2)
  assert.deepEqual([s.start, s.end, s.fixed], [Date.parse('2026-12-20T22:40:00Z'), Date.parse('2026-12-21T07:35:00Z'), ['pulse']])
  // Today shows the same
  assert.equal((await as('/api/v1/vitals')).body.night.sleeps[0].end, s.end)
  const own = { start: Date.parse('2026-12-20T23:00:00Z'), end: Date.parse('2026-12-21T07:30:00Z') }
  assert.equal((await as('/api/v1/sleeps/times', { method: 'POST', body: { ids: s.parts, own } })).body.changed, 2)
  const mine = (await as('/api/v1/sleeps?from=2026-12-21&to=2026-12-21')).body.nights[0].sleeps[0]
  assert.deepEqual([mine.start, mine.end, mine.fixed, mine.own], [own.start, own.end, ['own'], own])
  assert.equal((await as('/api/v1/sleeps/times', { method: 'POST', body: { ids: s.parts, own: { start: own.end, end: own.start } } })).status, 400)
  assert.equal((await t.signedIn('juan')('/api/v1/sleeps/times', { method: 'POST', body: { ids: s.parts, own: null } })).body.changed, 0)
  assert.equal((await as('/api/v1/sleeps/times', { method: 'POST', body: { ids: s.parts, own: null } })).body.changed, 2)
  assert.deepEqual((await as('/api/v1/sleeps?from=2026-12-21&to=2026-12-21')).body.nights[0].sleeps[0].fixed, ['pulse'])
})
