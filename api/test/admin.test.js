import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { start } from './helpers.js'

let t, owner, admin, ana, ben
const id = h => t.db.prepare('SELECT id FROM users WHERE handle = ?').get(h).id
const call = (as, p, method = 'GET', body) => as(p, { method, ...(body !== undefined ? { body } : {}) })
before(async () => {
  t = await start()
  owner = t.signedIn('boss', 'admin')   // the first account is the owner
  admin = t.signedIn('second', 'admin')
  ana = t.signedIn('ana')
  ben = t.signedIn('ben')
})
after(() => t.stop())

test('the first account is the owner, and the list says who is who', async () => {
  const r = await call(owner, '/api/admin/users')
  const by = Object.fromEntries(r.body.users.map(u => [u.handle, u]))
  assert.equal(by.boss.owner, true)
  assert.equal(by.second.owner, false)
  assert.equal(by.second.role, 'admin')
  assert.equal(by.ana.activities, undefined)
  assert.equal((await call(ana, '/api/admin/users')).status, 403)
  assert.equal((await call(ana, '/api/admin/audit')).status, 403)
})

test('one person: counts, devices and storage, never the readings themselves', async () => {
  const dir = path.join(t.config.dataDir, 'ecg', id('ana'))
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'x.json.gz'), 'x'.repeat(100))
  const r = await call(admin, `/api/admin/users/${id('ana')}`)
  assert.equal(r.status, 200)
  assert.equal(r.body.user.handle, 'ana')
  assert.equal(r.body.storageBytes, 100)
  assert.equal(r.body.devices, 0)
  assert.equal(r.body.recoveryUntil, null)
  assert.equal((await call(admin, '/api/admin/users/nope')).status, 404)
})

test('locking an account signs it out and keeps it out until it is unlocked', async () => {
  assert.equal((await call(ben, '/api/me')).status, 200)
  assert.equal((await call(admin, `/api/admin/users/${id('ben')}/disable`, 'POST')).status, 200)
  assert.equal((await call(ben, '/api/me')).status, 401)
  assert.equal((await call(admin, `/api/admin/users/${id('ben')}/enable`, 'POST')).status, 200)
  // Signed out for good: the old session does not come back
  assert.equal((await call(ben, '/api/me')).status, 401)
})

test('who can touch whom: members nobody, admins members only, the owner everyone but themselves', async () => {
  assert.equal((await call(ana, `/api/admin/users/${id('ben')}/disable`, 'POST')).status, 403)
  assert.equal((await call(admin, `/api/admin/users/${id('second')}/disable`, 'POST')).status, 409, 'not yourself')
  assert.equal((await call(admin, `/api/admin/users/${id('boss')}/disable`, 'POST')).status, 403, 'not the owner')
  assert.equal((await call(owner, `/api/admin/users/${id('boss')}/disable`, 'POST')).status, 409, 'the owner not themselves')
  // The owner can lock another admin; another admin cannot
  const third = t.signedIn('third', 'admin')
  assert.equal((await call(admin, `/api/admin/users/${id('third')}/disable`, 'POST')).status, 403)
  assert.equal((await call(owner, `/api/admin/users/${id('third')}/disable`, 'POST')).status, 200)
  assert.equal((await call(third, '/api/me')).status, 401)
  await call(owner, `/api/admin/users/${id('third')}/enable`, 'POST')
})

test('roles: the owner appoints and removes admins; nobody else, never themselves', async () => {
  assert.equal((await call(admin, `/api/admin/users/${id('ana')}/role`, 'PUT', { role: 'admin' })).status, 403)
  assert.equal((await call(owner, `/api/admin/users/${id('boss')}/role`, 'PUT', { role: 'member' })).status, 409)
  assert.equal((await call(owner, `/api/admin/users/${id('ana')}/role`, 'PUT', { role: 'root' })).status, 400)
  assert.equal((await call(owner, `/api/admin/users/${id('ana')}/role`, 'PUT', { role: 'admin' })).status, 200)
  assert.equal(t.db.prepare('SELECT role FROM users WHERE id = ?').get(id('ana')).role, 'admin')
  // Their old session ends with the role change
  assert.equal((await call(ana, '/api/me')).status, 401)
  assert.equal((await call(owner, `/api/admin/users/${id('ana')}/role`, 'PUT', { role: 'member' })).status, 200)
})

test('deleting an account: asked for by name, never the owner or yourself, their files go too', async () => {
  const gone = t.signedIn('gone')
  const dir = path.join(t.config.dataDir, 'ecg', id('gone'))
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'x.json.gz'), 'x')
  const url = `/api/admin/users/${id('gone')}`
  assert.equal((await call(admin, url, 'DELETE', {})).status, 400, 'without the name')
  assert.equal((await call(admin, url, 'DELETE', { confirm: 'other' })).status, 400)
  assert.equal((await call(admin, `/api/admin/users/${id('boss')}`, 'DELETE', { confirm: 'boss' })).status, 403)
  assert.equal((await call(owner, `/api/admin/users/${id('boss')}`, 'DELETE', { confirm: 'boss' })).status, 409)
  assert.equal((await call(admin, url, 'DELETE', { confirm: 'gone' })).status, 200)
  assert.equal(t.db.prepare('SELECT count(*) n FROM users WHERE handle = ?').get('gone').n, 0)
  assert.equal(fs.existsSync(dir), false)
  assert.equal((await call(admin, url, 'DELETE', { confirm: 'gone' })).status, 404)
  // Another admin is the owner's to delete
  assert.equal((await call(admin, `/api/admin/users/${id('third')}`, 'DELETE', { confirm: 'third' })).status, 403)
  assert.equal((await call(owner, `/api/admin/users/${id('third')}`, 'DELETE', { confirm: 'third' })).status, 200)
})

test('handing the instance over: to an admin only, and the old owner stays one', async () => {
  assert.equal((await call(admin, '/api/admin/owner', 'POST', { id: id('second') })).status, 403)
  assert.equal((await call(owner, '/api/admin/owner', 'POST', { id: id('ana') })).status, 409, 'a member first')
  assert.equal((await call(owner, '/api/admin/owner', 'POST', { id: id('boss') })).status, 409, 'themselves')
  assert.equal((await call(owner, '/api/admin/owner', 'POST', { id: id('second') })).status, 200)
  const rows = Object.fromEntries(t.db.prepare('SELECT handle, owner, role FROM users').all().map(u => [u.handle, u]))
  assert.equal(rows.second.owner, 1)
  assert.equal(rows.boss.owner, 0)
  assert.equal(rows.boss.role, 'admin')
  // The new owner has the powers
  assert.equal((await call(admin, `/api/admin/users/${id('ana')}/role`, 'PUT', { role: 'admin' })).status, 200)
  assert.equal((await call(admin, `/api/admin/users/${id('ana')}/role`, 'PUT', { role: 'member' })).status, 200)
})

test('the activity log: every action above is in it with the name, newest first, and the owner clears it', async () => {
  const r = await call(admin, '/api/admin/audit?limit=100')
  assert.equal(r.status, 200)
  const actions = r.body.entries.map(e => e.action)
  for (const a of ['admin.user.disable', 'admin.user.enable', 'admin.user.role', 'admin.user.delete', 'admin.owner.transfer']) assert.ok(actions.includes(a), a)
  assert.ok(r.body.entries.find(e => e.action === 'admin.user.delete' && e.detail === 'gone'))
  assert.ok(r.body.entries[0].id > r.body.entries.at(-1).id)
  const page = await call(admin, `/api/admin/audit?limit=2`)
  assert.equal(page.body.entries.length, 2)
  assert.equal(page.body.more, true)
  const older = await call(admin, `/api/admin/audit?limit=2&before=${page.body.entries.at(-1).id}`)
  assert.ok(older.body.entries.every(e => e.id < page.body.entries.at(-1).id))
  assert.equal((await call(owner, '/api/admin/audit/clear', 'POST', { olderThanDays: 0 })).status, 403, 'no longer the owner')
  const cleared = await call(admin, '/api/admin/audit/clear', 'POST', { olderThanDays: 0 })
  assert.equal(cleared.status, 200)
  assert.ok(cleared.body.removed > 5)
  const left = (await call(admin, '/api/admin/audit')).body.entries
  assert.ok(left.length >= 1 && left.every(e => e.action === 'admin.audit.clear' || e.at >= Date.now() - 1000))
})

test('recovery codes: for a member by any admin, for an admin by the owner, never for the owner', async () => {
  const mk = (as, h) => call(as, `/api/admin/users/${id(h)}/recovery`, 'POST')
  // second is the owner now (the test above); boss is a plain admin
  assert.equal((await mk(owner, 'second')).status, 403, 'the owner has the server command')
  assert.equal((await mk(admin, 'second')).status, 403, 'not even for themselves')
  assert.equal((await mk(owner, 'ana')).status, 200, 'any admin, for a member')
  assert.equal((await mk(owner, 'boss')).status, 403, 'an admin is the owner\'s to make for')
  assert.equal((await mk(admin, 'boss')).status, 200, 'the owner, for an admin (and it signs them out)')
})
