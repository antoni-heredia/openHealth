import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.js'

let t
before(async () => { t = await start() })
after(() => t.stop())

const CSV = [
  'time,weight,height,bmi,fatRate,bodyWaterRate,boneMass,metabolism,muscleRate,visceralFat',
  '2021-03-07 12:47:52+0000,126.6,180.0,39.0,38.8,43.6,3.9,2411.0,73.4,15.0',
  '2026-12-21 08:54:25+0000,105.1,180.0,32.4,33.43014,47.53088,3.5698855,2036.0,66.395035,13.0',
  '2026-12-20 09:00:00+0000,105.6,180.0,32.6,null,null,null,null,null,null',
  '2026-12-20 07:56:04+0000,78.8,156.0,32.4,null,null,null,null,null,null',
].join('\n')

test('Zepp Life: new weigh-ins in, the ones already here get their composition, nothing twice', async () => {
  const as = t.signedIn('toni')
  await as('/api/v1/profile', { method: 'PUT', body: { heightCm: 180 } })
  // Already here from Health Connect (Zepp → Google Fit → Health Connect): same time, a hair of difference
  await as('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: Date.UTC(2026, 11, 21, 8, 54, 25), value: { kg: 105.1 }, source: 'healthconnect', sourceRef: 'gf-1' } })
  await as('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: Date.UTC(2026, 11, 20, 9, 1), value: { kg: 105.6 }, source: 'healthconnect', sourceRef: 'gf-2' } })
  const r = await as('/api/v1/import/zepp', { method: 'POST', body: { csv: CSV, tz: 'Europe/Madrid' } })
  assert.deepEqual(r.body, { found: 3, created: 1, merged: 1, skipped: 1 })
  const w = (await as('/api/v1/measurements?type=weight')).body.measurements
  assert.equal(w.length, 3)
  const merged = w.find(m => m.sourceRef === 'gf-1')
  assert.deepEqual(merged.value, { kg: 105.1, fatPct: 33.4, waterPct: 47.5, boneKg: 3.57, muscleKg: 66.4, visceralFat: 13, bmrKcal: 2036, method: 'zepp' })
  assert.equal(w.find(m => m.source === 'import').device, 'Zepp Life')
  // Again: nothing changes
  assert.deepEqual((await as('/api/v1/import/zepp', { method: 'POST', body: { csv: CSV } })).body, { found: 3, created: 0, merged: 0, skipped: 3 })
  assert.equal((await as('/api/v1/import/zepp', { method: 'POST', body: { csv: 'a,b\n1,2' } })).body.code, 'not-zepp')
})

test('Zepp Life again, knowing the person: the impedance comes back, and a new method works it all out again', async () => {
  const as = t.signedIn('nina')
  await as('/api/v1/profile', { method: 'PUT', body: { heightCm: 180 } })
  await as('/api/v1/import/zepp', { method: 'POST', body: { csv: CSV, tz: 'Europe/Madrid' } })
  // The date of birth and sex now: importing again fills in the impedance of what is already here, adds nothing
  await as('/api/v1/profile', { method: 'PUT', body: { sex: 'm', birthDate: '1995-05-10' } })
  const again = (await as('/api/v1/import/zepp', { method: 'POST', body: { csv: CSV, tz: 'Europe/Madrid' } })).body
  assert.equal(again.created, 0)
  assert.equal(again.merged, 2) // both weigh-ins with a composition get their impedance
  const precise = (await as('/api/v1/measurements?type=weight')).body.measurements.find(m => m.at === Date.UTC(2026, 11, 21, 8, 54, 25))
  assert.ok(precise.value.impedance > 300 && precise.value.impedance < 500, JSON.stringify(precise.value))
  // Xiaomi's formulas from that impedance give Zepp's numbers back
  const x = await as('/api/v1/profile', { method: 'PUT', body: { compositionMethod: 'xiaomi' } })
  assert.ok(x.body.recomputed >= 1)
  const back = (await as(`/api/v1/measurements/${precise.id}`)).body.value
  assert.ok(Math.abs(back.fatPct - 33.4) <= 0.1 && Math.abs(back.waterPct - 47.5) <= 0.1 && back.visceralFat === 13, JSON.stringify(back))
  assert.equal(back.method, 'xiaomi')
  // Wu 2015: its own fat and water; bone and visceral fat as Xiaomi's, muscle from them
  const w = await as('/api/v1/profile', { method: 'PUT', body: { compositionMethod: 'wu2015' } })
  assert.equal(w.body.compositionMethod, 'wu2015')
  const wu = (await as(`/api/v1/measurements/${precise.id}`)).body.value
  assert.equal(wu.method, 'wu2015')
  assert.equal(wu.boneKg, back.boneKg)
  assert.equal(wu.visceralFat, back.visceralFat)
  assert.ok(wu.muscleKg > 0)
  assert.ok(wu.fatPct > 20 && wu.fatPct < 40, JSON.stringify(wu))
  assert.equal((await as('/api/v1/profile', { method: 'PUT', body: { compositionMethod: 'magic' } })).status, 400)
})
