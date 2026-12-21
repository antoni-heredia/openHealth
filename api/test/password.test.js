import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { start } from './helpers.js'
import { hashPassword, needsRehash, passwordProblem, verifyPassword } from '../password.js'

const GOOD = 'a long passphrase for running'
let t
before(async () => { t = await start({ PASSWORD_LOGIN: '1' }) })
after(() => t.stop())

let n = 0
const ip = () => `10.3.${n >> 8}.${n++ & 255}`
const post = (p, body, headers = {}) => t.call(p, { method: 'POST', body, headers: { 'x-real-ip': ip(), ...headers } })
const cookieOf = r => r.headers.get('set-cookie').split(';')[0]
const withCookie = (cookie, headers = {}) => (p, init = {}) => t.call(p, { ...init, headers: { cookie, 'x-real-ip': ip(), ...headers, ...(init.headers || {}) } })
const inviteFrom = async admin => (await admin('/api/admin/invites', { method: 'POST' })).body.code
/** A member who has a password (made through sign-up). */
async function member(handle, password = GOOD) {
  const admin = t.signedIn('adm' + handle, 'admin')
  const r = await post('/api/register/password', { handle, password, invite: await inviteFrom(admin) })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return { as: withCookie(cookieOf(r)), cookie: cookieOf(r), id: r.body.user.id }
}
const key = (handle, id) => t.db.prepare('INSERT INTO passkeys (id, user_id, public_key, counter, created_at) VALUES (?, ?, ?, 0, ?)').run(id, t.db.prepare('SELECT id FROM users WHERE handle = ?').get(handle).id, Buffer.from([1]), Date.now())

test('the policy: length first, then the passwords scripts try first and the name itself', () => {
  assert.equal(passwordProblem('short', 'ana'), 'too-short')
  assert.equal(passwordProblem('x'.repeat(300), 'ana'), 'too-long')
  assert.equal(passwordProblem('aaaaaaaaaaaa', 'ana'), 'too-common')
  assert.equal(passwordProblem('Password123!', 'ana'), 'too-common')
  assert.equal(passwordProblem('ana.2024.2024', 'ana'), 'too-common')
  assert.equal(passwordProblem(GOOD, 'ana'), null)
  assert.equal(passwordProblem('contraseña larga y buena', 'ana'), null)
})

test('hashes are self-describing PHC strings, verified, never equal twice, and noticed when old', async () => {
  const h = await hashPassword(GOOD)
  assert.match(h, /^\$scrypt\$v=1\$ln=15,r=8,p=1\$/)
  assert.equal(await verifyPassword(GOOD, h), true)
  assert.equal(await verifyPassword(GOOD + 'x', h), false)
  assert.equal(await verifyPassword(GOOD, null), false)
  assert.notEqual(h, await hashPassword(GOOD))
  assert.equal(needsRehash(h), false)
  assert.equal(needsRehash(h.replace('ln=15', 'ln=14')), true)
  // The same passphrase typed with a composed or a combining accent
  const h2 = await hashPassword('café con leche y pan')
  assert.equal(await verifyPassword('café con leche y pan', h2), true)
})

test('with the flag off every password route is a 404 and the config says so', async () => {
  const off = await start()
  try {
    assert.equal((await off.call('/api/config')).body.passwordLogin, false)
    const as = off.signedIn('nopass')
    for (const [m, p] of [['POST', '/api/login/password'], ['POST', '/api/register/password'], ['PUT', '/api/account/password'], ['DELETE', '/api/account/password'], ['POST', '/api/recover/password']]) {
      assert.equal((await as(p, { method: m, body: {} })).status, 404, `${m} ${p}`)
    }
  } finally { await off.stop() }
  assert.equal((await t.call('/api/config')).body.passwordLogin, true)
})

test('sign-up with a password: the invite rule, the policy, then in; the first account is the admin', async () => {
  const fresh = await start({ PASSWORD_LOGIN: '1' })
  try {
    const first = fs.readFileSync(path.join(fresh.config.dataDir, 'first-invite'), 'utf8').trim()
    const body = { handle: 'primera', password: GOOD }
    assert.equal((await fresh.call('/api/register/password', { method: 'POST', body })).status, 403, 'even the first needs the invite')
    assert.equal((await fresh.call('/api/register/password', { method: 'POST', body: { ...body, invite: first, password: 'short' } })).body.code, 'too-short')
    assert.equal((await fresh.call('/api/register/password', { method: 'POST', body: { ...body, invite: first, handle: 'a' } })).body.code, 'handle')
    const ok = await fresh.call('/api/register/password', { method: 'POST', body: { ...body, invite: first } })
    assert.equal(ok.status, 200)
    assert.equal(ok.body.user.role, 'admin')
    assert.equal(fs.existsSync(path.join(fresh.config.dataDir, 'first-invite')), false)
    const me = await fetch(fresh.base + '/api/me', { headers: { cookie: cookieOf(ok) } })
    assert.equal(me.status, 200)
    // The name is taken, with any case; the invite is spent
    const again = await fresh.call('/api/register/password', { method: 'POST', body: { ...body, handle: 'PRIMERA', invite: first } })
    assert.equal(again.status, 409)
    assert.ok(fresh.db.prepare("SELECT password_hash FROM users WHERE handle = 'primera'").get().password_hash.startsWith('$scrypt$'))
  } finally { await fresh.stop() }
})

test('signing in: the name in any case; a wrong password, a wrong name and a disabled account answer alike', async () => {
  await member('Lola')
  const good = await post('/api/login/password', { handle: 'lola', password: GOOD })
  assert.equal(good.status, 200)
  assert.equal(good.body.user.handle, 'Lola')
  assert.equal((await fetch(t.base + '/api/me', { headers: { cookie: cookieOf(good) } })).status, 200)
  const wrong = []
  for (const b of [{ handle: 'lola', password: GOOD + '!' }, { handle: 'nobody', password: GOOD }, { handle: '', password: '' }, { handle: 'lola', password: 5 }, { handle: 'lola', password: 'x'.repeat(5000) }]) {
    const r = await post('/api/login/password', b)
    wrong.push([r.status, r.body.code])
  }
  assert.deepEqual(wrong, Array(5).fill([401, 'bad-password']))
  t.db.prepare("UPDATE users SET disabled_at = ? WHERE handle = 'Lola'").run(Date.now())
  assert.equal((await post('/api/login/password', { handle: 'lola', password: GOOD })).status, 401)
  assert.ok(t.db.prepare("SELECT 1 FROM audit WHERE action = 'auth.password.ok'").get())
  assert.ok(t.db.prepare("SELECT 1 FROM audit WHERE action = 'auth.password.fail'").get())
})

test('five wrong passwords are free; then the account pauses, even for the right one; others are not affected', async () => {
  await member('pausa')
  await member('libre')
  for (let i = 0; i < 5; i++) assert.equal((await post('/api/login/password', { handle: 'pausa', password: 'wrong password ' + i })).status, 401)
  const sixth = await post('/api/login/password', { handle: 'pausa', password: 'wrong password 6' })
  assert.equal(sixth.status, 401, 'the sixth is still answered, then it pauses')
  const paused = await post('/api/login/password', { handle: 'pausa', password: GOOD })
  assert.equal(paused.status, 429)
  assert.equal(paused.body.code, 'slow-down')
  assert.ok(Number(paused.headers.get('retry-after')) >= 50)
  assert.equal((await post('/api/login/password', { handle: 'libre', password: GOOD })).status, 200)
  assert.ok(t.db.prepare("SELECT 1 FROM audit WHERE action = 'auth.password.locked'").get())
  // A name nobody has pauses the same, so a pause says nothing about who exists
  for (let i = 0; i < 6; i++) await post('/api/login/password', { handle: 'fantasma', password: 'wrong password ' + i })
  assert.equal((await post('/api/login/password', { handle: 'fantasma', password: GOOD })).status, 429)
})

test('one address: 20 wrong answers are free, the 21st pauses the address for every account', async () => {
  await member('victima')
  const attacker = '10.99.0.1'
  let last
  for (let i = 0; i < 21; i++) last = await post('/api/login/password', { handle: 'name' + i, password: 'wrong password' }, { 'x-real-ip': attacker })
  assert.equal(last.status, 401)
  const locked = await post('/api/login/password', { handle: 'victima', password: GOOD }, { 'x-real-ip': attacker })
  assert.equal(locked.status, 429)
  assert.equal((await post('/api/login/password', { handle: 'victima', password: GOOD })).status, 200, 'another address is fine')
})

test('setting a first password asks for a passkey; changing it asks for the current one or a passkey', async () => {
  const keyed = t.signedIn('keyed')
  key('keyed', 'pk-keyed')
  const as = (p, init = {}) => keyed(p, { ...init, headers: { 'x-real-ip': ip() } })
  const proof = async () => ({ cid: (await as('/api/proof/options', { method: 'POST' })).body.cid, credential: { id: 'pk-keyed' } })

  assert.equal((await as('/api/account/password', { method: 'PUT', body: { password: 'short' } })).body.code, 'too-short')
  assert.equal((await as('/api/account/password', { method: 'PUT', body: { password: GOOD } })).status, 403, 'a first password needs the passkey')
  assert.equal((await as('/api/account/password', { method: 'PUT', body: { password: GOOD, proof: { password: GOOD } } })).status, 403, 'there is no password to prove with yet')
  const set = await as('/api/account/password', { method: 'PUT', body: { password: GOOD, proof: await proof() } })
  assert.equal(set.status, 200)
  assert.equal(set.body.user.handle, 'keyed')
  // Every other session ended, this browser got a new cookie
  assert.equal((await as('/api/me')).status, 401)
  const fresh = withCookie(cookieOf(set))
  assert.equal((await fresh('/api/me')).status, 200)

  assert.equal((await post('/api/login/password', { handle: 'keyed', password: GOOD })).status, 200)
  // Change: the current password is a proof, a wrong one is not
  const NEW = 'another long passphrase 42'
  assert.equal((await fresh('/api/account/password', { method: 'PUT', body: { password: NEW, proof: { password: 'not the one at all' } } })).status, 403)
  assert.equal((await fresh('/api/account/password', { method: 'PUT', body: { password: NEW, proof: { password: GOOD } } })).status, 200)
  assert.equal((await post('/api/login/password', { handle: 'keyed', password: GOOD })).status, 401)
  assert.equal((await post('/api/login/password', { handle: 'keyed', password: NEW })).status, 200)
  assert.ok(t.db.prepare("SELECT 1 FROM audit WHERE action = 'auth.password.set'").get())
  assert.ok(t.db.prepare("SELECT 1 FROM audit WHERE action = 'auth.password.change'").get())
})

test('wrong current passwords in a proof count against the account like wrong sign-ins', async () => {
  const m = await member('prueba2')
  let status
  for (let i = 0; i < 7; i++) status = (await m.as('/api/account/password', { method: 'PUT', body: { password: 'some other long passphrase', proof: { password: 'wrong one ' + i } } })).status
  assert.equal(status, 429)
  assert.equal((await post('/api/login/password', { handle: 'prueba2', password: GOOD })).status, 429)
})

test('removing a password: only with another way in, and with proof', async () => {
  const only = await member('solo')
  assert.equal((await only.as('/api/account/password', { method: 'DELETE', body: { proof: { password: GOOD } } })).body.code, 'only-way-in')
  key('solo', 'pk-solo')
  assert.equal((await only.as('/api/account/password', { method: 'DELETE', body: {} })).status, 403)
  const gone = await only.as('/api/account/password', { method: 'DELETE', body: { proof: { password: GOOD } } })
  assert.equal(gone.status, 200)
  assert.equal(t.db.prepare("SELECT password_hash FROM users WHERE handle = 'solo'").get().password_hash, null)
  assert.equal((await post('/api/login/password', { handle: 'solo', password: GOOD })).status, 401)
  const nothing = t.signedIn('nopw')
  assert.equal((await nothing('/api/account/password', { method: 'DELETE', body: {} })).status, 404)
})

test('a password is a proof for pairing a phone and for the last passkey', async () => {
  const m = await member('proofy')
  // Password only: the options say so, and pairing wants it
  assert.deepEqual((await m.as('/api/proof/options', { method: 'POST' })).body, { cid: null, options: null, password: true })
  assert.equal((await m.as('/api/pair/create', { method: 'POST', body: {} })).status, 403)
  assert.equal((await m.as('/api/pair/create', { method: 'POST', body: { proof: { password: GOOD } } })).status, 200)
  // With a password the only passkey can go; without one it cannot
  key('proofy', 'pk-proofy')
  const gone = await m.as('/api/passkeys/pk-proofy', { method: 'DELETE', body: { proof: { password: GOOD } } })
  assert.equal(gone.status, 204)
  const list = await m.as('/api/passkeys')
  assert.deepEqual(list.body, { passkeys: [], password: { enabled: true, set: true } })
})

test('a recovery code can set a password; the code is spent and the old sessions end', async () => {
  const admin = t.signedIn('bossr', 'admin')
  const lost = await member('olvido')
  const id = t.db.prepare("SELECT id FROM users WHERE handle = 'olvido'").get().id
  const { code } = (await admin(`/api/admin/users/${id}/recovery`, { method: 'POST' })).body
  assert.equal((await lost.as('/api/me')).status, 401)
  assert.equal((await post('/api/recover/password', { handle: 'olvido', code: 'AAAAAAAAAAAA', password: GOOD })).status, 401)
  assert.equal((await post('/api/recover/password', { handle: 'olvido', code, password: 'short' })).body.code, 'too-short')
  const NEW = 'my brand new passphrase!'
  const ok = await post('/api/recover/password', { handle: 'olvido', code, password: NEW })
  assert.equal(ok.status, 200)
  assert.equal((await withCookie(cookieOf(ok))('/api/me')).status, 200)
  assert.equal((await post('/api/recover/password', { handle: 'olvido', code, password: NEW })).status, 401)
  assert.equal((await post('/api/login/password', { handle: 'olvido', password: NEW })).status, 200)
  assert.equal((await post('/api/login/password', { handle: 'olvido', password: GOOD })).status, 401)
})

test('an old hash is made again with today\'s parameters after a sign-in', async () => {
  await member('vieja')
  const row = t.db.prepare("SELECT id, password_hash FROM users WHERE handle = 'vieja'").get()
  assert.equal(needsRehash(row.password_hash), false)
  const { scryptSync, randomBytes } = await import('node:crypto')
  const salt = randomBytes(16)
  const key = scryptSync(GOOD.normalize('NFKC'), salt, 32, { N: 2 ** 14, r: 8, p: 1 })
  const old = `$scrypt$v=1$ln=14,r=8,p=1$${salt.toString('base64')}$${key.toString('base64')}`
  t.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(old, row.id)
  assert.equal((await post('/api/login/password', { handle: 'vieja', password: GOOD })).status, 200)
  assert.match(t.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(row.id).password_hash, /ln=15/)
})

test('the phone app asks for a token (device) instead of a cookie, at sign-up and at sign-in', async () => {
  const admin = t.signedIn('admdev', 'admin')
  const made = await post('/api/register/password', { handle: 'devana', password: GOOD, invite: await inviteFrom(admin), device: true })
  assert.equal(made.status, 200, JSON.stringify(made.body))
  assert.ok(made.body.token)
  assert.equal(made.headers.get('set-cookie'), null)
  const via = await t.call('/api/me', { headers: { authorization: 'Bearer ' + made.body.token } })
  assert.equal(via.body.user.handle, 'devana')
  const back = await post('/api/login/password', { handle: 'devana', password: GOOD, device: true })
  assert.ok(back.body.token)
  assert.equal(back.headers.get('set-cookie'), null)
  const web = await post('/api/login/password', { handle: 'devana', password: GOOD })
  assert.equal(web.body.token, undefined)
  assert.ok(web.headers.get('set-cookie'))
})
