import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { start } from './helpers.js'

let t
before(async () => { t = await start() })
after(() => t.stop())

test('health and config answer without a session', async () => {
  assert.equal((await t.call('/api/health')).body.ok, true)
  const c = await t.call('/api/config')
  assert.equal(c.status, 200)
  assert.equal(c.body.inviteOnly, true)
})

test('on a fresh invite-only instance even the first account needs the code from data/', async () => {
  const fresh = await start()
  try {
    const first = fs.readFileSync(path.join(fresh.config.dataDir, 'first-invite'), 'utf8').trim()
    assert.match(first, /^[A-Z2-9]{10}$/)
    assert.equal((await fresh.call('/api/register/options', { method: 'POST', body: { handle: 'squatter' } })).status, 403)
    const ok = await fresh.call('/api/register/options', { method: 'POST', body: { handle: 'toni', invite: first } })
    assert.equal(ok.status, 200)
  } finally { await fresh.stop() }
  const open = await start({ INVITE_ONLY: '0' })
  try {
    assert.equal((await open.call('/api/config')).body.inviteOnly, false)
    assert.equal((await open.call('/api/register/options', { method: 'POST', body: { handle: 'anyone' } })).status, 200)
  } finally { await open.stop() }
})

test('pairing: a code from a signed-in browser gives the phone a bearer token, once', async () => {
  const as = t.signedIn('pia')
  const made = await as('/api/pair/create', { method: 'POST' })
  assert.equal(made.status, 200)
  assert.match(made.body.code, /^[A-Z2-9]{8}$/)
  // The phone: no cookie, no Origin header
  const redeem = c => fetch(t.base + '/api/pair/redeem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c, device: 'Pixel 8 Pro' }) })
  const r = await redeem(made.body.code.toLowerCase())
  assert.equal(r.status, 200)
  const { token, user } = await r.json()
  assert.equal(user.handle, 'pia')
  const me = await fetch(t.base + '/api/me', { headers: { authorization: 'Bearer ' + token } })
  assert.equal(me.status, 200)
  const w = await fetch(t.base + '/api/v1/measurements', { headers: { authorization: 'Bearer ' + token } })
  assert.equal(w.status, 200)
  assert.equal((await redeem(made.body.code)).status, 401, 'a code works once')
  assert.equal((await redeem('WRONG123')).status, 401)
  // Sign out everywhere ends the phone's token too
  await as('/api/logout/all', { method: 'POST' })
  assert.equal((await fetch(t.base + '/api/me', { headers: { authorization: 'Bearer ' + token } })).status, 401)
})

test('me: 401 signed out, the user signed in', async () => {
  assert.equal((await t.call('/api/me')).status, 401)
  const as = t.signedIn('ana', 'admin')
  const me = await as('/api/me')
  assert.equal(me.status, 200)
  assert.deepEqual(me.body.user, { id: 'u_ana', handle: 'ana', displayName: 'ana', role: 'admin', owner: false })
})

test('a state-changing request with a cookie must come from the app origin', async () => {
  const as = t.signedIn('bea')
  const ok = await as('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: Date.now(), value: { kg: 80 } } })
  assert.equal(ok.status, 201)
  const evil = await as('/api/v1/measurements', { method: 'POST', body: { type: 'weight', at: Date.now(), value: { kg: 80 } }, headers: { origin: 'https://evil.example' } })
  assert.equal(evil.status, 403)
  assert.equal(evil.body.code, 'origin')
})

test('sign out everywhere ends every session', async () => {
  const as = t.signedIn('carla')
  assert.equal((await as('/api/me')).status, 200)
  assert.equal((await as('/api/logout/all', { method: 'POST' })).status, 200)
  assert.equal((await as('/api/me')).status, 401)
})

test('sign-up checks the name and the invite', async () => {
  t.signedIn('admin0')
  assert.equal((await t.call('/api/register/options', { method: 'POST', body: { handle: 'a' } })).body.code, 'handle')
  assert.equal((await t.call('/api/register/options', { method: 'POST', body: { handle: 'ana' } })).status, 409)
  const noInvite = await t.call('/api/register/options', { method: 'POST', body: { handle: 'newbie' } })
  assert.equal(noInvite.status, 403)
  assert.equal(noInvite.body.code, 'invite')
})

test('invites: the admin makes them, an invite opens sign-up, members cannot', async () => {
  const admin = (await t.call('/api/me', { headers: {} })) && t.signedIn('boss', 'admin')
  const made = await admin('/api/admin/invites', { method: 'POST' })
  assert.equal(made.status, 201)
  assert.match(made.body.code, /^[A-Z2-9]{10}$/)
  const opts = await t.call('/api/register/options', { method: 'POST', body: { handle: 'invited', invite: made.body.code } })
  assert.equal(opts.status, 200)
  assert.ok(opts.body.cid && opts.body.options.challenge)
  assert.equal(opts.body.options.rp.id, 'localhost')
  const list = await admin('/api/admin/invites')
  assert.ok(list.body.invites.some(i => i.code === made.body.code))
  const member = t.signedIn('dani', 'member')
  assert.equal((await member('/api/admin/invites')).status, 403)
  assert.equal((await admin('/api/admin/invites/' + made.body.code, { method: 'DELETE' })).status, 204)
})

test('an expired or unknown challenge is refused', async () => {
  const r = await t.call('/api/login/verify', { method: 'POST', body: { cid: 'nope', credential: { id: 'x' } } })
  assert.equal(r.status, 400)
  assert.equal(r.body.code, 'challenge-expired')
})

test('unknown routes and methods', async () => {
  assert.equal((await t.call('/api/nope')).status, 404)
  assert.equal((await t.call('/api/health', { method: 'DELETE' })).status, 405)
})
