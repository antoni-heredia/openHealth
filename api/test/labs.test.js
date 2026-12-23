import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { start } from './helpers.js'

// pdftotext is not here in the tests: a stand-in gives the made-up report's text for any PDF
const text = fs.readFileSync(new URL('../../core/fixtures/lab-report.txt', import.meta.url), 'utf8')
let t
before(async () => { t = await start({}, { pdfToText: async pdf => (pdf.includes('EMPTY') ? 'nothing here' : text) }) })
after(() => t.stop())

const PDF = Buffer.from('%PDF-1.7\n...')

test('a PDF read into a draft, checked, saved; nothing kept of the file', async () => {
  const as = t.signedIn('ana')
  const r = await as('/api/v1/labs/read', { method: 'POST', raw: PDF })
  assert.equal(r.status, 200)
  assert.equal(r.body.date, '2026-02-03')
  assert.equal(r.body.results.length, 12)
  // Read only: nothing saved yet
  assert.equal((await as('/api/v1/labs')).body.reports.length, 0)
  assert.equal((await as('/api/v1/labs/read', { method: 'POST', raw: Buffer.from('hello') })).body.code, 'not-pdf')
  // From the phone: the same PDF as base64 in JSON
  assert.equal((await as('/api/v1/labs/read', { method: 'POST', body: { pdf: PDF.toString('base64') } })).body.results.length, 12)
  assert.equal((await as('/api/v1/labs/read', { method: 'POST', raw: Buffer.from('%PDF-1.7 EMPTY') })).body.code, 'no-results')
  // The person fixes one and saves it
  const results = r.body.results.map(x => (x.marker === 'glucose' ? { ...x, value: 103 } : x))
  const saved = await as('/api/v1/labs', { method: 'POST', body: { date: r.body.date, source: 'pdf', title: 'Revisión de empresa', results } })
  assert.equal(saved.status, 201)
  assert.equal(saved.body.results.find(x => x.marker === 'glucose').value, 103)
  const list = (await as('/api/v1/labs')).body.reports
  assert.equal(list.length, 1)
  assert.equal(list[0].title, 'Revisión de empresa')
  assert.equal(fs.readdirSync(t.config.dataDir).filter(f => /pdf/i.test(f)).length, 0)
})

test('typed in, fixed, deleted and back; newest first; nobody else sees them', async () => {
  const as = t.signedIn('ben')
  const one = (await as('/api/v1/labs', { method: 'POST', body: { date: '2025-06-10', results: [{ name: 'Colesterol', value: 210, unit: 'mg/dL', refHigh: 200 }] } })).body
  const two = (await as('/api/v1/labs', { method: 'POST', body: { date: '2026-01-15', results: [{ name: 'Colesterol', value: 190, unit: 'mg/dL', refHigh: 200 }] } })).body
  assert.equal(one.source, 'manual')
  assert.equal(one.results[0].marker, 'cholesterol')
  assert.deepEqual((await as('/api/v1/labs')).body.reports.map(r => r.date), ['2026-01-15', '2025-06-10'])
  const fixed = await as(`/api/v1/labs/${one.id}`, { method: 'PUT', body: { date: '2025-06-11', results: [{ name: 'Colesterol', value: 205, unit: 'mg/dL', refHigh: 200 }] } })
  assert.equal(fixed.body.date, '2025-06-11')
  assert.equal(fixed.body.results[0].value, 205)
  assert.equal((await as('/api/v1/labs', { method: 'POST', body: { date: 'ayer', results: [{ name: 'x', value: 1 }] } })).status, 400)
  assert.deepEqual((await as('/api/v1/labs/delete', { method: 'POST', body: { ids: [two.id] } })).body.deleted, [two.id])
  assert.equal((await as(`/api/v1/labs/${two.id}`)).status, 404)
  assert.equal((await as('/api/v1/labs/restore', { method: 'POST', body: { ids: [two.id] } })).body.restored, 1)
  const other = t.signedIn('cris')
  assert.equal((await other(`/api/v1/labs/${one.id}`)).status, 404)
  assert.equal((await other('/api/v1/labs')).body.reports.length, 0)
  assert.deepEqual((await other('/api/v1/labs/delete', { method: 'POST', body: { ids: [one.id] } })).body.deleted, [])
})
