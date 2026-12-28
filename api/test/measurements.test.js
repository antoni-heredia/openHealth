import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.js'

let t
before(async () => { t = await start() })
after(() => t.stop())

const HOUR = 3600_000

test('a reading is saved once, whoever sends it again', async () => {
  const as = t.signedIn('ana')
  const id = crypto.randomUUID()
  const body = { id, type: 'weight', at: Date.now() - HOUR, tz: 'Europe/Madrid', value: { kg: 80.456, fatPct: 21.04, impedance: 498.6 }, source: 'ble', device: 'Mi Body Composition Scale 2' }
  const first = await as('/api/v1/measurements', { method: 'POST', body })
  assert.equal(first.status, 201)
  assert.deepEqual(first.body.value, { kg: 80.46, fatPct: 21, impedance: 499 })
  assert.equal(first.body.source, 'ble')
  const again = await as('/api/v1/measurements', { method: 'POST', body })
  assert.equal(again.status, 200)
  assert.equal(again.body.id, id)
  // Someone else cannot reuse the id
  const bea = t.signedIn('bea')
  assert.equal((await bea('/api/v1/measurements', { method: 'POST', body })).status, 409)
  // Only the owner sees it
  assert.equal((await bea(`/api/v1/measurements/${id}`)).status, 404)
  assert.equal((await as(`/api/v1/measurements/${id}`)).status, 200)
})

test('a batch from a phone or a monitor memory: the same source id is the same reading', async () => {
  const as = t.signedIn('carla')
  const now = Date.now()
  const list = [0, 1, 2].map(i => ({ type: 'bp', at: now - (i + 1) * HOUR, value: { sys: 120 + i, dia: 80, pulse: 60 }, source: 'ble', sourceRef: `bu546-${i}` }))
  const r = await as('/api/v1/measurements', { method: 'POST', body: { measurements: list } })
  assert.equal(r.status, 201)
  assert.equal(r.body.created, 3)
  const r2 = await as('/api/v1/measurements', { method: 'POST', body: { measurements: [...list, { ...list[0], at: now - 30 * 60_000, sourceRef: 'bu546-9' }] } })
  assert.equal(r2.body.created, 1)
  assert.equal(r2.body.existing, 3)
  const bad = await as('/api/v1/measurements', { method: 'POST', body: { measurements: [list[0], { type: 'bp', at: now, value: { sys: 70, dia: 90 } }] } })
  assert.equal(bad.status, 400)
  assert.equal(bad.body.index, 1)
  assert.equal(bad.body.field, 'value.dia')
  const got = await as('/api/v1/measurements?type=bp&limit=3')
  assert.equal(got.body.measurements.length, 3)
  assert.equal(got.body.more, true)
  assert.ok(got.body.measurements[0].at > got.body.measurements[1].at, 'newest first')
})

test('fix and delete a reading; a deleted one stays gone', async () => {
  const as = t.signedIn('dani')
  const made = await as('/api/v1/measurements', { method: 'POST', body: { type: 'resting_hr', at: Date.now() - HOUR, value: { bpm: 55 }, source: 'healthconnect', sourceRef: 'hc-1' } })
  const id = made.body.id
  const fixed = await as(`/api/v1/measurements/${id}`, { method: 'PATCH', body: { value: { bpm: 52 }, note: 'after sleeping well' } })
  assert.equal(fixed.status, 200)
  assert.equal(fixed.body.value.bpm, 52)
  assert.equal(fixed.body.note, 'after sleeping well')
  assert.equal((await as(`/api/v1/measurements/${id}`, { method: 'PATCH', body: { value: { bpm: 500 } } })).status, 400)
  assert.equal((await as(`/api/v1/measurements/${id}`, { method: 'DELETE' })).status, 204)
  assert.equal((await as(`/api/v1/measurements/${id}`)).status, 404)
  // Health Connect read again: not brought back
  const again = await as('/api/v1/measurements', { method: 'POST', body: { type: 'resting_hr', at: Date.now() - HOUR, value: { bpm: 55 }, source: 'healthconnect', sourceRef: 'hc-1' } })
  assert.equal(again.status, 200)
  assert.equal((await as('/api/v1/measurements?type=resting_hr')).body.measurements.length, 0)
  // Every change is in the change log, in order
  const seqs = t.db.prepare('SELECT count(*) n FROM changes WHERE measurement_id = ?').get(id).n
  assert.equal(seqs, 3)
})

test('the cards of Today are the person\'s: kept in order, and back to how they come', async () => {
  const as = t.signedIn('cards')
  const get = async () => (await as('/api/v1/profile')).body.todayCards
  assert.equal(await get(), null)
  const mine = { order: ['bp', 'weight', 'one_of_a_newer_app'], hidden: ['weight'] }
  const p = await as('/api/v1/profile', { method: 'PUT', body: { todayCards: mine } })
  assert.deepEqual([p.status, p.body.todayCards], [200, mine])
  assert.deepEqual(await get(), mine)
  assert.equal((await as('/api/v1/profile', { method: 'PUT', body: { todayCards: { order: 'bp', hidden: [] } } })).body.field, 'todayCards')
  // Another thing changed leaves them alone
  await as('/api/v1/profile', { method: 'PUT', body: { units: 'imperial' } })
  assert.deepEqual(await get(), mine)
  await as('/api/v1/profile', { method: 'PUT', body: { units: 'metric', todayCards: null } })
  assert.equal(await get(), null)
})

test('the summary and the profile', async () => {
  const as = t.signedIn('eva')
  assert.equal((await as('/api/v1/summary')).body.weight, null)
  const p = await as('/api/v1/profile', { method: 'PUT', body: { heightCm: 168, goalWeightKg: 60, sex: 'f', birthDate: '1992-03-04' } })
  assert.equal(p.status, 200)
  assert.equal(p.body.heightCm, 168)
  assert.ok(p.body.age >= 33)
  assert.equal((await as('/api/v1/profile', { method: 'PUT', body: { heightCm: 400 } })).body.field, 'heightCm')
  const now = Date.now()
  await as('/api/v1/measurements', { method: 'POST', body: { measurements: [
    { type: 'weight', at: now - 2 * 86400_000, value: { kg: 63 } },
    { type: 'bp', at: now - HOUR, value: { sys: 128, dia: 78 } },
  ] } })
  const s = (await as('/api/v1/summary')).body
  assert.equal(s.weight.latest.value.kg, 63)
  assert.equal(s.weight.bmi, 22.3)
  assert.equal(s.weight.toGoal, 3)
  assert.equal(s.bp.category, 'normal')
  assert.equal(s.bp.week.n, 1)
})

test('signed out: nothing', async () => {
  assert.equal((await t.call('/api/v1/measurements')).status, 401)
  assert.equal((await t.call('/api/v1/summary')).status, 401)
})

test('delete many: by ids or a range, only your own, and undo', async () => {
  const as = t.signedIn('fran')
  const other = t.signedIn('gil')
  const base = Date.UTC(2026, 10, 1)
  const made = (await as('/api/v1/measurements', { method: 'POST', body: { measurements: Array.from({ length: 10 }, (_, i) => ({ type: 'weight', at: base + i * 86400_000, value: { kg: 80 + i / 10 } })) } })).body.measurements
  const bp = (await as('/api/v1/measurements', { method: 'POST', body: { type: 'bp', at: base + 2 * 86400_000, value: { sys: 120, dia: 80 } } })).body
  const theirs = (await other('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: base, value: { kg: 70 } } })).body
  // By ids: someone else's is left alone
  const r = await as('/api/v1/measurements/delete', { method: 'POST', body: { ids: [made[0].id, made[1].id, theirs.id] } })
  assert.deepEqual(r.body.deleted.sort(), [made[0].id, made[1].id].sort())
  assert.equal((await other(`/api/v1/measurements/${theirs.id}`)).status, 200)
  // A range of one type: the week of 3–9 November, the blood pressure in it stays
  const week = await as('/api/v1/measurements/delete', { method: 'POST', body: { type: 'weight', from: base + 2 * 86400_000, to: base + 8 * 86400_000 + 86399_999 } })
  assert.equal(week.body.deleted.length, 7)
  assert.equal((await as(`/api/v1/measurements/${bp.id}`)).status, 200)
  assert.equal((await as('/api/v1/measurements?type=weight')).body.measurements.length, 1)
  // Undo
  assert.equal((await as('/api/v1/measurements/restore', { method: 'POST', body: { ids: week.body.deleted } })).body.restored, 7)
  assert.equal((await as('/api/v1/measurements?type=weight')).body.measurements.length, 8)
  assert.equal((await other('/api/v1/measurements/restore', { method: 'POST', body: { ids: [made[0].id] } })).body.restored, 0)
  assert.equal((await as('/api/v1/measurements/delete', { method: 'POST', body: { from: 5, to: 1 } })).status, 400)
})
