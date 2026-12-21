import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { start } from './helpers.js'
import { sha256 } from '../auth.js'
import { issueRecovery } from '../recovery.js'

let t
before(async () => { t = await start() })
after(() => t.stop())

// Each call from its own address: the limit is per address and the tests share one server
let n = 0
const post = (p, body, ip = `10.0.${n >> 8}.${n++ & 255}`) => t.call(p, { method: 'POST', body, headers: { 'x-real-ip': ip } })
const redeem = async (handle, code, id = 'pk-' + Math.random()) => {
  const ip = `10.1.${n >> 8}.${n++ & 255}`
  const o = await post('/api/recover/options', { handle, code }, ip)
  if (o.status !== 200) return o
  return post('/api/recover/verify', { cid: o.body.cid, credential: { id } }, ip)
}

test('an admin makes a code for a member; it lets them in with a new passkey, once', async () => {
  const admin = t.signedIn('boss', 'admin')
  const member = t.signedIn('lost')
  const users = await admin('/api/admin/users')
  assert.equal(users.status, 200)
  const lost = users.body.users.find(u => u.handle === 'lost')
  assert.deepEqual([lost.role, lost.passkeys, lost.hasPassword], ['member', 0, false])

  const made = await admin(`/api/admin/users/${lost.id}/recovery`, { method: 'POST' })
  assert.equal(made.status, 200)
  assert.match(made.body.code, /^[A-Z2-9]{12}$/)
  assert.ok(Math.abs(made.body.expiresAt - Date.now() - 24 * 3600_000) < 5000)
  // Making it signs them out everywhere
  assert.equal((await member('/api/me')).status, 401)

  // Typed with dashes, in lower case
  const shown = made.body.code.toLowerCase().replace(/(.{4})(?=.)/g, '$1-')
  const r = await redeem('lost', shown, 'new-passkey')
  assert.equal(r.status, 200)
  assert.equal(r.body.user.handle, 'lost')
  const cookie = r.headers.get('set-cookie')
  assert.match(cookie, /ohsid=/)
  const me = await fetch(t.base + '/api/me', { headers: { cookie: cookie.split(';')[0] } })
  assert.equal(me.status, 200)
  assert.equal(t.db.prepare('SELECT count(*) n FROM passkeys WHERE user_id = ?').get(lost.id).n, 1)

  assert.equal((await redeem('lost', made.body.code)).status, 401, 'a code works once')
  const after = await admin('/api/admin/users')
  assert.equal(after.body.users.find(u => u.handle === 'lost').passkeys, 1)
})

test('only the hash is stored, and a new code cancels the one before', async () => {
  const admin = t.signedIn('boss2', 'admin')
  t.signedIn('forgetful')
  const id = t.db.prepare("SELECT id FROM users WHERE handle = 'forgetful'").get().id
  const a = (await admin(`/api/admin/users/${id}/recovery`, { method: 'POST' })).body.code
  const row = t.db.prepare('SELECT * FROM recovery_codes WHERE user_id = ?').get(id)
  assert.equal(row.code_hash, sha256(a))
  assert.ok(!JSON.stringify(row).includes(a))
  const b = (await admin(`/api/admin/users/${id}/recovery`, { method: 'POST' })).body.code
  assert.equal(t.db.prepare('SELECT count(*) n FROM recovery_codes WHERE user_id = ?').get(id).n, 1)
  assert.equal((await redeem('forgetful', a)).status, 401)
  assert.equal((await redeem('forgetful', b)).status, 200)
})

test('a wrong name, a wrong code, an expired one and someone else\'s all answer the same', async () => {
  const admin = t.signedIn('boss3', 'admin')
  t.signedIn('ana3')
  t.signedIn('bea3')
  const id = n => t.db.prepare('SELECT id FROM users WHERE handle = ?').get(n).id
  const code = (await admin(`/api/admin/users/${id('ana3')}/recovery`, { method: 'POST' })).body.code
  const answers = []
  for (const [h, c] of [['nobody', code], ['ana3', 'AAAAAAAAAAAA'], ['bea3', code], ['ana3', '']]) {
    const r = await post('/api/recover/options', { handle: h, code: c })
    answers.push([r.status, r.body.code])
  }
  assert.deepEqual(answers, Array(4).fill([401, 'bad-code']))
  // Expired
  t.db.prepare('UPDATE recovery_codes SET expires_at = ? WHERE user_id = ?').run(Date.now() - 1, id('ana3'))
  assert.equal((await post('/api/recover/options', { handle: 'ana3', code })).status, 401)
})

test('a passkey that fails verification does not spend the code', async () => {
  const admin = t.signedIn('boss4', 'admin')
  t.signedIn('carla4')
  const id = t.db.prepare("SELECT id FROM users WHERE handle = 'carla4'").get().id
  const code = (await admin(`/api/admin/users/${id}/recovery`, { method: 'POST' })).body.code
  const o = await post('/api/recover/options', { handle: 'carla4', code })
  const bad = await post('/api/recover/verify', { cid: o.body.cid, credential: { id: 'x', ok: false } })
  assert.equal(bad.status, 400)
  assert.equal((await redeem('carla4', code)).status, 200)
})

test('admins: a code for a member only (an admin is the owner\'s to make for); members cannot make any', async () => {
  const a1 = t.signedIn('adm1', 'admin')
  const a2 = t.signedIn('adm2', 'admin')
  const m = t.signedIn('mem5')
  t.signedIn('mem6')
  const id = n => t.db.prepare('SELECT id FROM users WHERE handle = ?').get(n).id
  assert.equal((await a1(`/api/admin/users/${id('adm1')}/recovery`, { method: 'POST' })).status, 403)
  assert.equal((await a1(`/api/admin/users/${id('mem6')}/recovery`, { method: 'POST' })).status, 200)
  assert.equal((await a2(`/api/admin/users/${id('adm1')}/recovery`, { method: 'POST' })).status, 403)
  assert.equal((await m(`/api/admin/users/${id('adm1')}/recovery`, { method: 'POST' })).status, 403)
  assert.equal((await m('/api/admin/users')).status, 403)
  assert.equal((await a2('/api/admin/users/nope/recovery', { method: 'POST' })).status, 404)
  assert.equal((await t.call('/api/admin/users')).status, 401)
})

test('the code is checked at most 10 times a minute from one address', async () => {
  const x = await start()
  try {
    let last
    for (let i = 0; i < 12; i++) last = await x.call('/api/recover/options', { method: 'POST', body: { handle: 'nobody', code: 'AAAAAAAAAAAA' }, headers: { 'x-real-ip': '10.9.9.9' } })
    assert.equal(last.status, 429)
  } finally { await x.stop() }
})

test('the script\'s function: a code for a name, its sessions ended', async () => {
  const as = t.signedIn('owner6', 'admin')
  const id = t.db.prepare("SELECT id FROM users WHERE handle = 'owner6'").get().id
  const { code } = issueRecovery(t.db, id, null)
  assert.equal((await as('/api/me')).status, 401)
  assert.equal(t.db.prepare('SELECT created_by FROM recovery_codes WHERE user_id = ?').get(id).created_by, null)
  assert.equal((await redeem('owner6', code)).status, 200)
})
