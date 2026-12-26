import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { start } from './helpers.js'
import { decodeSamples, encodeSamples } from '../../core/ecg.ts'

let t
before(async () => { t = await start() })
after(() => t.stop())

// A real strip: 30 s of MIT-BIH record 100 (core/fixtures/mitdb/README.md)
const rec = JSON.parse(fs.readFileSync(new URL('../../core/fixtures/mitdb/100.json', import.meta.url), 'utf8'))
const strip = (over = {}) => ({ start: Date.UTC(2026, 11, 26, 9), hz: rec.hz, unitUv: rec.unitUv, source: 'esp32', device: 'openHealth ECG (ESP32-C3)', samples: encodeSamples(rec.samples), ...over })

test('a strip in: analysed, its samples kept compressed and given back as they were', async () => {
  const as = t.signedIn('ana')
  const r = await as('/api/v1/ecg', { method: 'POST', body: strip() })
  assert.equal(r.status, 201)
  assert.equal(r.body.durationMs, 30000)
  assert.equal(r.body.summary.beats, rec.beats.length)
  assert.equal(r.body.summary.quality, 'good')
  assert.ok(Math.abs(r.body.summary.hr - 75) <= 2)
  assert.equal(r.body.samples, undefined)
  const file = path.join(t.config.dataDir, 'ecg', 'u_ana', `${r.body.id}.i16.gz`)
  assert.ok(fs.statSync(file).size < rec.samples.length * 2)
  const one = await as(`/api/v1/ecg/${r.body.id}`)
  assert.deepEqual(Array.from(decodeSamples(one.body.samples)), rec.samples)
  // The list: newest first, no samples
  const list = (await as('/api/v1/ecg')).body.strips
  assert.equal(list.length, 1)
  assert.equal(list[0].samples, undefined)
  // A note
  assert.equal((await as(`/api/v1/ecg/${r.body.id}`, { method: 'PATCH', body: { note: 'after the gym' } })).body.note, 'after the gym')
})

test('the same id once; checks; deleted and back; nobody else sees it', async () => {
  const as = t.signedIn('ben')
  const id = '0b6f1c2e-6d0a-4c7e-9a51-2f3e4d5c6b7a'
  assert.equal((await as('/api/v1/ecg', { method: 'POST', body: strip({ id }) })).status, 201)
  assert.equal((await as('/api/v1/ecg', { method: 'POST', body: strip({ id }) })).status, 200)
  assert.equal((await as('/api/v1/ecg')).body.strips.length, 1)
  assert.equal((await as('/api/v1/ecg', { method: 'POST', body: strip({ hz: 20 }) })).body.field, 'hz')
  assert.equal((await as('/api/v1/ecg', { method: 'POST', body: strip({ samples: encodeSamples([1, 2, 3]) }) })).body.field, 'samples')
  const other = t.signedIn('cris')
  assert.equal((await other(`/api/v1/ecg/${id}`)).status, 404)
  assert.equal((await other('/api/v1/ecg', { method: 'POST', body: strip({ id }) })).status, 409)
  assert.deepEqual((await other('/api/v1/ecg/delete', { method: 'POST', body: { ids: [id] } })).body.deleted, [])
  assert.deepEqual((await as('/api/v1/ecg/delete', { method: 'POST', body: { ids: [id] } })).body.deleted, [id])
  assert.equal((await as(`/api/v1/ecg/${id}`)).status, 404)
  assert.equal((await as('/api/v1/ecg/restore', { method: 'POST', body: { ids: [id] } })).body.restored, 1)
  assert.equal((await as(`/api/v1/ecg/${id}`)).status, 200)
})
