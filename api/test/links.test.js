import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.js'

// A fake openGym: the token's scopes and a profile with weigh-ins (typed, from Health Connect, the day value alone)
let scopes = { bodyweight: 'see' }
let status = 200
const STATE = { unit: 'kg', bodyweight: [
  { d: '2025-05-20', w: 123 },
  { d: '2026-04-01', w: 133, ins: [{ id: '0', at: null, w: 133 }, { id: 'h7', at: '20:40', w: 133, t: Date.UTC(2026, 3, 1, 18, 40), src: 'hc', sid: 'hc-668d' }] },
  { d: '2026-06-02', w: 128, ins: [{ id: '0', at: null, w: 128 }, { id: 'a1', at: '07:15', w: 128.4 }] },
] }
const calls = []
const fakeFetch = async (url, init) => {
  calls.push([url, init.headers.Authorization])
  if (status !== 200) return new Response('{}', { status })
  if (url.endsWith('/api/token/me')) return Response.json({ user: { id: 'g1' }, token: { scopes } })
  if (url.endsWith('/api/token/data')) return Response.json({ state: STATE, rev: 3 })
  return new Response('', { status: 404 })
}

let t
before(async () => { t = await start({}, { fetch: fakeFetch }) })
after(() => t.stop())

const TOKEN = 'ogt_' + 'a'.repeat(40)

test('link openGym: checked, weigh-ins in once, the token never answered', async () => {
  const as = t.signedIn('ana')
  assert.equal((await as('/api/v1/links/opengym', { method: 'PUT', body: { url: 'http://opengym.example.com', token: TOKEN } })).body.code, 'url')
  assert.equal((await as('/api/v1/links/opengym', { method: 'PUT', body: { url: 'https://10.0.0.1', token: TOKEN } })).body.code, 'url')
  assert.equal((await as('/api/v1/links/opengym', { method: 'PUT', body: { url: 'https://opengym.example.com', token: 'nope' } })).body.code, 'token')
  scopes = { workouts: 'see' }
  assert.equal((await as('/api/v1/links/opengym', { method: 'PUT', body: { url: 'https://opengym.example.com', token: TOKEN } })).body.code, 'scope')
  scopes = { bodyweight: 'see' }
  const r = await as('/api/v1/links/opengym', { method: 'PUT', body: { url: 'https://opengym.example.com/', token: TOKEN, tz: 'Europe/Madrid' } })
  assert.equal(r.status, 200)
  assert.equal(r.body.created, 3)
  assert.equal(r.body.link.url, 'https://opengym.example.com')
  assert.ok(!JSON.stringify(r.body).includes(TOKEN))
  assert.deepEqual(calls.at(-1), ['https://opengym.example.com/api/token/data', `Bearer ${TOKEN}`])
  const w = (await as('/api/v1/measurements?type=weight')).body.measurements
  assert.deepEqual(w.map(m => [m.source, m.sourceRef, m.value.kg]).sort(), [
    ['healthconnect', 'hc-668d', 133], ['opengym', 'og-2025-05-20-0', 123], ['opengym', 'og-2026-06-02-a1', 128.4],
  ])
  // Again: nothing new. The phone reading the same Health Connect record: not a second one
  assert.equal((await as('/api/v1/links/opengym/sync', { method: 'POST', body: { tz: 'Europe/Madrid' } })).body.created, 0)
  const phone = await as('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: Date.UTC(2026, 3, 1, 18, 40), value: { kg: 133 }, source: 'healthconnect', sourceRef: 'hc-668d' } })
  assert.equal(phone.status, 200)
  const links = (await as('/api/v1/links')).body.links
  assert.equal(links[0].app, 'opengym')
  assert.ok(links[0].lastSyncAt)
  assert.ok(!JSON.stringify(links).includes(TOKEN))
})

test('a revoked token says so, and unlinking forgets it', async () => {
  const as = t.signedIn('bea')
  await as('/api/v1/links/opengym', { method: 'PUT', body: { url: 'https://opengym.example.com', token: TOKEN } })
  status = 401
  const r = await as('/api/v1/links/opengym/sync', { method: 'POST', body: {} })
  status = 200
  assert.equal(r.body.code, 'revoked')
  assert.equal((await as('/api/v1/links')).body.links[0].lastError, 'revoked')
  assert.equal((await as('/api/v1/links/opengym', { method: 'DELETE' })).status, 204)
  assert.equal((await as('/api/v1/links/opengym/sync', { method: 'POST', body: {} })).status, 404)
  assert.equal((await t.call('/api/v1/links')).status, 401)
})
