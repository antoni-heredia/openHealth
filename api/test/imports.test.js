import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.js'

let t
before(async () => { t = await start() })
after(() => t.stop())

const CSV = [
  'time,weight,height,bmi,fatRate,bodyWaterRate,boneMass,metabolism,muscleRate,visceralFat',
  '2022-04-03 10:12:41+0000,96.2,176.0,31.1,32.5,48.2,3.3,1952.0,61.6,14.0',
  '2026-11-15 07:42:10+0000,92.4,176.0,29.8,30.94106,49.30808,3.2524386,1890.0,60.558022,14.0',
  '2026-11-14 08:00:00+0000,92.9,176.0,30.0,null,null,null,null,null,null',
  '2026-11-14 06:56:04+0000,61.6,162.0,23.5,null,null,null,null,null,null',
].join('\n')

test('Zepp Life: new weigh-ins in, the ones already here get their composition, nothing twice', async () => {
  const as = t.signedIn('toni')
  await as('/api/v1/profile', { method: 'PUT', body: { heightCm: 176 } })
  // Already here from Health Connect (Zepp → Google Fit → Health Connect): same time, a hair of difference
  await as('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: Date.UTC(2026, 10, 15, 7, 42, 10), value: { kg: 92.4 }, source: 'healthconnect', sourceRef: 'gf-1' } })
  await as('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: Date.UTC(2026, 10, 14, 8, 1), value: { kg: 92.9 }, source: 'healthconnect', sourceRef: 'gf-2' } })
  const r = await as('/api/v1/import/zepp', { method: 'POST', body: { csv: CSV, tz: 'Europe/Madrid' } })
  assert.deepEqual(r.body, { found: 3, created: 1, merged: 1, skipped: 1 })
  const w = (await as('/api/v1/measurements?type=weight')).body.measurements
  assert.equal(w.length, 3)
  const merged = w.find(m => m.sourceRef === 'gf-1')
  assert.deepEqual(merged.value, { kg: 92.4, fatPct: 30.9, waterPct: 49.3, boneKg: 3.25, muscleKg: 60.56, visceralFat: 14, bmrKcal: 1890, method: 'zepp' })
  assert.equal(w.find(m => m.source === 'import').device, 'Zepp Life')
  // Again: nothing changes
  assert.deepEqual((await as('/api/v1/import/zepp', { method: 'POST', body: { csv: CSV } })).body, { found: 3, created: 0, merged: 0, skipped: 3 })
  assert.equal((await as('/api/v1/import/zepp', { method: 'POST', body: { csv: 'a,b\n1,2' } })).body.code, 'not-zepp')
})

test('Zepp Life again, knowing the person: the impedance comes back, and a new method works it all out again', async () => {
  const as = t.signedIn('nina')
  await as('/api/v1/profile', { method: 'PUT', body: { heightCm: 176 } })
  await as('/api/v1/import/zepp', { method: 'POST', body: { csv: CSV, tz: 'Europe/Madrid' } })
  // The date of birth and sex now: importing again fills in the impedance of what is already here, adds nothing
  await as('/api/v1/profile', { method: 'PUT', body: { sex: 'm', birthDate: '1986-05-10' } })
  const again = (await as('/api/v1/import/zepp', { method: 'POST', body: { csv: CSV, tz: 'Europe/Madrid' } })).body
  assert.equal(again.created, 0)
  assert.equal(again.merged, 2) // both weigh-ins with a composition get their impedance
  const precise = (await as('/api/v1/measurements?type=weight')).body.measurements.find(m => m.at === Date.UTC(2026, 10, 15, 7, 42, 10))
  assert.ok(precise.value.impedance > 300 && precise.value.impedance < 500, JSON.stringify(precise.value))
  // Xiaomi's formulas from that impedance give Zepp's numbers back
  const x = await as('/api/v1/profile', { method: 'PUT', body: { compositionMethod: 'xiaomi' } })
  assert.ok(x.body.recomputed >= 1)
  const back = (await as(`/api/v1/measurements/${precise.id}`)).body.value
  assert.ok(Math.abs(back.fatPct - 30.9) <= 0.1 && Math.abs(back.waterPct - 49.3) <= 0.1 && back.visceralFat === 14, JSON.stringify(back))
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
