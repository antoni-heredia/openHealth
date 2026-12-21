import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.js'

let t
before(async () => { t = await start() })
after(() => t.stop())

let n = 0
const ip = () => `10.2.${n >> 8}.${n++ & 255}`
const withKey = (handle, ...ids) => {
  const as = t.signedIn(handle)
  for (const id of ids) t.db.prepare('INSERT INTO passkeys (id, user_id, public_key, counter, created_at) VALUES (?, ?, ?, 0, ?)').run(id, 'u_' + handle, Buffer.from([1]), Date.now())
  return Object.assign((p, init = {}) => as(p, { ...init, headers: { 'x-real-ip': ip(), ...(init.headers || {}) } }), { handle })
}
/** A fresh proof: the challenge, answered with one of the account's passkeys. */
const proof = async (as, keyId, extra = {}) => {
  const o = await as('/api/proof/options', { method: 'POST' })
  return { cid: o.body.cid, credential: { id: keyId, ...extra } }
}

test('an account without a passkey has nothing to prove with, so it is not asked', async () => {
  const as = t.signedIn('nokey')
  assert.deepEqual((await as('/api/proof/options', { method: 'POST' })).body, { cid: null, options: null, password: false })
  assert.equal((await as('/api/pair/create', { method: 'POST' })).status, 200)
})

test('pairing a phone asks for a fresh passkey assertion, once', async () => {
  const as = withKey('pairy', 'pk-pairy')
  assert.equal((await as('/api/pair/create', { method: 'POST' })).status, 403)
  assert.equal((await as('/api/pair/create', { method: 'POST', body: {} })).body.code, 'proof')

  const ok = await as('/api/pair/create', { method: 'POST', body: { proof: await proof(as, 'pk-pairy') } })
  assert.equal(ok.status, 200)
  assert.match(ok.body.code, /^[A-Z2-9]{8}$/)

  // A proof is one use: the same challenge again is refused
  const p = await proof(as, 'pk-pairy')
  assert.equal((await as('/api/pair/create', { method: 'POST', body: { proof: p } })).status, 200)
  assert.equal((await as('/api/pair/create', { method: 'POST', body: { proof: p } })).status, 403)
  // A credential that fails verification
  assert.equal((await as('/api/pair/create', { method: 'POST', body: { proof: await proof(as, 'pk-pairy', { ok: false }) } })).status, 403)
  // A key that is not the account's
  const other = withKey('other1', 'pk-other1')
  assert.equal((await as('/api/pair/create', { method: 'POST', body: { proof: await proof(as, 'pk-other1') } })).status, 403)
  assert.ok(other)
  // A challenge made for someone else
  const theirs = await proof(other, 'pk-other1')
  assert.equal((await as('/api/pair/create', { method: 'POST', body: { proof: { cid: theirs.cid, credential: { id: 'pk-pairy' } } } })).status, 403)
})

test('adding a passkey: proof, then options, then the new one; it cannot be a key already there', async () => {
  const as = withKey('adder', 'pk-adder')
  assert.equal((await as('/api/passkeys/options', { method: 'POST', body: {} })).status, 403)
  const o = await as('/api/passkeys/options', { method: 'POST', body: { proof: await proof(as, 'pk-adder') } })
  assert.equal(o.status, 200)
  assert.ok(o.body.cid && o.body.options.challenge)

  const added = await as('/api/passkeys/verify', { method: 'POST', body: { cid: o.body.cid, credential: { id: 'pk-adder-2' } } })
  assert.equal(added.status, 201)
  const list = await as('/api/passkeys')
  assert.deepEqual(list.body.passkeys.map(k => k.id), ['pk-adder', 'pk-adder-2'])
  assert.equal(JSON.stringify(list.body).includes('public'), false)

  // The challenge is spent
  assert.equal((await as('/api/passkeys/verify', { method: 'POST', body: { cid: o.body.cid, credential: { id: 'pk-adder-3' } } })).status, 400)
  // An already registered key (here or anywhere)
  const o2 = await as('/api/passkeys/options', { method: 'POST', body: { proof: await proof(as, 'pk-adder') } })
  assert.equal((await as('/api/passkeys/verify', { method: 'POST', body: { cid: o2.body.cid, credential: { id: 'pk-adder-2' } } })).status, 409)
  // Not verified
  const o3 = await as('/api/passkeys/options', { method: 'POST', body: { proof: await proof(as, 'pk-adder') } })
  assert.equal((await as('/api/passkeys/verify', { method: 'POST', body: { cid: o3.body.cid, credential: { id: 'pk-bad', ok: false } } })).status, 400)
  // A challenge for adding is no good for someone else
  const intruder = withKey('intruder', 'pk-intruder')
  const o4 = await as('/api/passkeys/options', { method: 'POST', body: { proof: await proof(as, 'pk-adder') } })
  assert.equal((await intruder('/api/passkeys/verify', { method: 'POST', body: { cid: o4.body.cid, credential: { id: 'pk-steal' } } })).status, 400)
})

test('removing a passkey asks for proof, and the last one stays', async () => {
  const as = withKey('remover', 'pk-r1', 'pk-r2')
  assert.equal((await as('/api/passkeys/pk-r2', { method: 'DELETE' })).status, 403)
  assert.equal((await as('/api/passkeys/nope', { method: 'DELETE', body: { proof: await proof(as, 'pk-r1') } })).status, 404)
  assert.equal((await as('/api/passkeys/pk-r2', { method: 'DELETE', body: { proof: await proof(as, 'pk-r1') } })).status, 204)
  const last = await as('/api/passkeys/pk-r1', { method: 'DELETE', body: { proof: await proof(as, 'pk-r1') } })
  assert.equal(last.status, 409)
  assert.equal(last.body.code, 'last-passkey')
  assert.deepEqual((await as('/api/passkeys')).body.passkeys.map(k => k.id), ['pk-r1'])
  // Someone else's key is not found
  const other = withKey('remover2', 'pk-x')
  assert.equal((await other('/api/passkeys/pk-r1', { method: 'DELETE', body: { proof: await proof(other, 'pk-x') } })).status, 404)
})

test('the proof routes are written to the activity log', async () => {
  const as = withKey('logged', 'pk-l')
  await as('/api/pair/create', { method: 'POST', body: {} })
  assert.ok(t.db.prepare("SELECT 1 FROM audit WHERE action = 'auth.proof.fail' AND user_id = 'u_logged'").get())
})
