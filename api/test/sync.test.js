import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { start } from './helpers.js'
import { pointsTag } from '../../core/curves.ts'

let t
before(async () => { t = await start() })
after(() => t.stop())

const AT = Date.UTC(2026, 11, 10, 7, 30)
const tick = () => new Promise(r => setTimeout(r, 5))
const post = (as, path, body, method = 'POST') => as('/api/v1/' + path, { method, body })
const next = async (as, r) => (await as(`/api/v1/sync?since=${r.at}&rev=${r.rev}`)).body
const weight = (over = {}) => ({ id: crypto.randomUUID(), type: 'weight', at: AT, tz: 'Europe/Madrid', value: { kg: 70 }, source: 'manual', ...over })
const night = (from, hours, over = {}) => ({ start: AT + from * 3600_000, end: AT + (from + hours) * 3600_000, tz: 'Europe/Madrid', device: 'band', stages: [[hours * 60, 'light']], ...over })
const hr = (points, device = 'band') => ({ device, metric: 'hr', tz: 'Europe/Madrid', points })
const M = AT / 60_000

test('the whole account, then only what changed, then nothing', async () => {
  const as = t.signedIn('ana')
  const a = weight(), b = weight({ at: AT + 1000 })
  await post(as, 'measurements', { measurements: [a, b] })
  await post(as, 'sessions', { sessions: [{ sport: 'run', start: AT, end: AT + 60_000, source: 'healthconnect', sourceRef: 'r1' }] })
  await post(as, 'labs', { date: '2026-12-01', source: 'manual', results: [{ marker: null, name: 'Glucose', value: 90, unit: 'mg/dL' }] })
  await post(as, 'ecg', { start: AT, hz: 100, unitUv: 1, source: 'esp32', samples: Buffer.from(new Int16Array(1000).buffer).toString('base64') })
  await post(as, 'daily', { days: [{ day: '2026-12-10', steps: 5000 }] }, 'PUT')
  await post(as, 'curves', { curves: [hr([[M, 60], [M + 5, 61]])] }, 'PUT')
  await post(as, 'sleeps', { sleeps: [night(-8, 8)] })

  const all = (await as('/api/v1/sync')).body
  for (const k of ['measurements', 'sessions', 'labs', 'ecg', 'daily', 'curves', 'sleeps']) {
    assert.equal(Object.keys(all[k].versions).length, all[k].changed.length, k)
    assert.ok(all[k].changed.length, k)
  }
  const m = all.measurements.changed.find(x => x.id === a.id)
  assert.deepEqual([m.value.kg, m.deletedAt, all.measurements.versions[a.id]], [70, null, m.updatedAt])
  // What weighs is not here: it says what there is, and the device asks for it
  const [curve] = all.curves.changed
  assert.deepEqual([curve.n, curve.points, curve.tag, all.curves.versions['hr|2026-12-10|band']], [2, undefined, undefined, curve.updatedAt])
  assert.deepEqual([all.ecg.changed[0].samples, all.ecg.changed[0].hz], [undefined, 100])
  assert.equal(all.profile.units, 'metric')

  const again = await next(as, all)
  assert.deepEqual([again.same, again.measurements, again.rev], [true, undefined, all.rev])

  await tick()
  await post(as, 'measurements/delete', { ids: [a.id] })
  await post(as, 'curves', { curves: [hr([[M + 10, 62]])] }, 'PUT')
  const later = await next(as, again)
  assert.notEqual(later.rev, all.rev)
  // A deleted one comes as any other change: the device keeps its tombstone
  assert.deepEqual(later.measurements.changed.map(x => [x.id, x.deletedAt > 0]), [[a.id, true]])
  assert.equal(Object.keys(later.measurements.versions).length, 2)
  assert.deepEqual([later.sessions.changed, later.sleeps.changed, later.daily.changed], [[], [], []])
  // And a curve, with what tells whether its points are those one has
  assert.equal(later.curves.changed[0].tag, pointsTag([[M, 60], [M + 5, 61], [M + 10, 62]]))
  await tick()
  await post(as, 'measurements/restore', { ids: [a.id] })
  assert.deepEqual((await next(as, later)).measurements.changed.map(x => [x.id, x.deletedAt]), [[a.id, null]])
})

test('each one gets only theirs, and only signed in', async () => {
  const bea = t.signedIn('bea')
  await post(bea, 'measurements', weight())
  const cai = (await t.signedIn('cai')('/api/v1/sync')).body
  assert.deepEqual([cai.measurements, cai.curves], [{ versions: {}, changed: [] }, { versions: {}, dropped: {}, changed: [] }])
  assert.equal((await t.call('/api/v1/sync')).status, 401)
  assert.equal((await bea('/api/v1/sync?since=soon')).status, 400)
})

test('a band forgotten with its data: what went is said, and only reading it anew brings any of it back', async () => {
  const as = t.signedIn('dani')
  await post(as, 'curves', { curves: [hr([[M, 60]]), hr([[M, 70]], 'other')] }, 'PUT')
  const id = crypto.randomUUID()
  assert.deepEqual((await post(as, 'sleeps', { sleeps: [night(-8, 8, { id })] })).body, { created: 1, updated: 0, existing: 0, ids: [id] })
  const r = (await as('/api/v1/sync')).body
  await tick()
  assert.deepEqual((await post(as, 'bands/delete', { device: 'band' })).body, { curves: 1, sleeps: 1 })
  const gone = await next(as, r)
  assert.deepEqual([Object.keys(gone.curves.versions), Object.keys(gone.curves.dropped)], [['hr|2026-12-10|other'], ['hr|2026-12-10|band']])
  assert.deepEqual([gone.sleeps.versions, Object.keys(gone.sleeps.dropped)], [{}, [id]])
  assert.ok(gone.sleeps.dropped[id] >= r.at)
  // Another device that still has that night does not bring it back
  assert.deepEqual((await post(as, 'sleeps', { sleeps: [night(-8, 8, { id })] })).body, { created: 0, updated: 0, existing: 1, ids: [null] })
  assert.deepEqual((await as('/api/v1/sleeps')).body.nights, [])
  // The band read anew does: that is someone wearing it again
  assert.equal((await post(as, 'sleeps', { sleeps: [night(-8, 8)] })).body.created, 1)
  await post(as, 'curves', { curves: [hr([[M + 5, 61]])] }, 'PUT')
  const back = (await as('/api/v1/sync')).body
  assert.deepEqual([Object.keys(back.curves.versions).length, back.curves.dropped], [2, {}])
})

test('a band forgotten a while ago, said now: what another device read of it since stays', async () => {
  const as = t.signedIn('eva')
  await post(as, 'curves', { curves: [hr([[M, 60]])] }, 'PUT')
  await post(as, 'sleeps', { sleeps: [night(-8, 8)] })
  await tick()
  const then = Date.now()
  await tick()
  await post(as, 'curves', { curves: [hr([[M + 1440, 60]])] }, 'PUT')
  assert.deepEqual((await post(as, 'bands/delete', { device: 'band', before: then })).body, { curves: 1, sleeps: 1 })
  assert.deepEqual((await as('/api/v1/curves')).body.curves.map(c => c.day), ['2026-12-11'])
  assert.deepEqual((await as('/api/v1/sync')).body.curves.dropped, { 'hr|2026-12-10|band': then })
  assert.equal((await post(as, 'bands/delete', { device: 'band', before: 'then' })).status, 400)
})

test('sleeps say the id each one has here: its own, the one it went into, and what that one took in is gone for good', async () => {
  const as = t.signedIn('fer')
  const [a, b, c] = [1, 2, 3].map(() => crypto.randomUUID())
  assert.deepEqual((await post(as, 'sleeps', { sleeps: [night(-8, 3, { id: a }), night(-4, 4, { id: b })] })).body.ids, [a, b])
  // The band thought again: it was one night
  assert.deepEqual((await post(as, 'sleeps', { sleeps: [night(-8, 8, { id: c })] })).body, { created: 0, updated: 1, existing: 0, ids: [b] })
  const r = (await as('/api/v1/sync')).body
  assert.deepEqual([Object.keys(r.sleeps.versions), Object.keys(r.sleeps.dropped)], [[b], [a]])
  // Deleted, and read again from the band: it says which one it is, deleted
  await post(as, 'sleeps/delete', { ids: [b] })
  assert.deepEqual((await post(as, 'sleeps', { sleeps: [night(-8, 8)] })).body.ids, [b])
  // Another person's is none of theirs
  assert.equal((await post(t.signedIn('gil'), 'sleeps', { sleeps: [night(-8, 8, { id: b })] })).status, 409)
})
