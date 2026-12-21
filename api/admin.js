// What an admin does with the people on the instance, after openGym's admin dashboard: see who is here, lock an
// account and unlock it, appoint or remove admins, delete an account, hand the instance to another admin, read the
// activity log. Three levels: a member, an admin, and the owner (the admin who made the instance). Admins look after
// members; only the owner touches another admin or changes who is one. Every action is written to the log.

import fs from 'node:fs'
import path from 'node:path'
import { HttpError, json, readJson } from './http.js'

export function createAdmin({ db, config, auth }) {
  const { audit, requireAdmin } = auth.internals
  const q = {
    users: db.prepare(`
      SELECT u.*,
        (SELECT count(*) FROM passkeys p WHERE p.user_id = u.id) AS passkeys
      FROM users u ORDER BY u.created_at`),
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    devices: db.prepare("SELECT count(*) AS n FROM tokens WHERE user_id = ? AND revoked_at IS NULL"),
    seen: db.prepare(`SELECT max(t) AS t FROM (
      SELECT max(last_used_at) AS t FROM tokens WHERE user_id = @id
      UNION ALL SELECT max(last_used_at) FROM passkeys WHERE user_id = @id)`),
    recovery: db.prepare('SELECT max(expires_at) AS until FROM recovery_codes WHERE user_id = ? AND used_at IS NULL AND expires_at > ?'),
    invitedBy: db.prepare('SELECT u.handle FROM invites i JOIN users u ON u.id = i.created_by WHERE i.used_by = ?'),
    admins: db.prepare("SELECT count(*) AS n FROM users WHERE role = 'admin' AND disabled_at IS NULL"),
    disable: db.prepare('UPDATE users SET disabled_at = ?, session_version = session_version + 1 WHERE id = ?'),
    enable: db.prepare('UPDATE users SET disabled_at = NULL WHERE id = ?'),
    setRole: db.prepare('UPDATE users SET role = ?, session_version = session_version + 1 WHERE id = ?'),
    setOwner: db.prepare('UPDATE users SET owner = ? WHERE id = ?'),
    delete: db.prepare('DELETE FROM users WHERE id = ?'),
    audit: db.prepare(`SELECT a.id, a.at, a.action, a.detail, a.ip, a.user_id, u.handle FROM audit a LEFT JOIN users u ON u.id = a.user_id
      WHERE (@before IS NULL OR a.id < @before) ORDER BY a.id DESC LIMIT @limit`),
    clearAudit: db.prepare('DELETE FROM audit WHERE at < ?'),
  }
  // Health data of each person (ECG strips, once they exist) lives in data/<kind>/<user id>/
  const userDirs = id => ['ecg'].map(k => path.join(config.dataDir, k, id))

  const row = u => ({
    id: u.id, handle: u.handle, displayName: u.display_name, role: u.role, owner: !!u.owner, passkeys: u.passkeys,
    hasPassword: !!u.password_hash, createdAt: u.created_at, disabled: !!u.disabled_at,
  })
  const target = id => {
    const u = q.user.get(id)
    if (!u) throw new HttpError(404, 'not-found', 'no such user')
    return u
  }
  const requireOwner = admin => {
    if (!admin.owner) throw new HttpError(403, 'owner-only', 'only the owner can do this')
  }
  /** An admin looks after members; another admin, or the owner, is the owner's to touch. */
  function reach(admin, u, what) {
    if (u.id === admin.id) throw new HttpError(409, 'self', `you cannot ${what} yourself`)
    if (u.owner) throw new HttpError(403, 'owner', `the owner cannot be ${what}ed: hand the instance over first`)
    if (u.role === 'admin' && !admin.owner) throw new HttpError(403, 'owner-only', `only the owner can ${what} an admin`)
  }
  function folderBytes(dir) {
    let n = 0
    try {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        n += e.isDirectory() ? folderBytes(p) : fs.statSync(p).size
      }
    } catch { /* nothing stored yet */ }
    return n
  }

  const routes = {
    'GET /api/admin/users': async (req, res) => {
      requireAdmin(req)
      json(res, 200, { users: q.users.all().map(row) })
    },

    // One person: counts and sizes, never a reading (an admin looks after accounts, not anyone's health)
    'GET /api/admin/users/:id': async (req, res, { id }) => {
      requireAdmin(req)
      const u = target(id)
      const full = q.users.all().find(x => x.id === id)
      json(res, 200, {
        user: row(full),
        devices: q.devices.get(id).n,
        lastSeenAt: q.seen.get({ id }).t ?? null,
        recoveryUntil: q.recovery.get(id, Date.now()).until ?? null,
        invitedBy: q.invitedBy.get(id)?.handle ?? null,
        storageBytes: userDirs(u.id).reduce((n, d) => n + folderBytes(d), 0),
      })
    },

    // Locked out and signed out everywhere, until unlocked. Nothing is deleted.
    'POST /api/admin/users/:id/disable': async (req, res, { id }) => {
      const admin = requireAdmin(req)
      const u = target(id)
      reach(admin, u, 'lock')
      q.disable.run(Date.now(), u.id)
      audit(req, 'admin.user.disable', admin, u.handle)
      json(res, 200, { ok: true })
    },

    'POST /api/admin/users/:id/enable': async (req, res, { id }) => {
      const admin = requireAdmin(req)
      const u = target(id)
      reach(admin, u, 'unlock')
      q.enable.run(u.id)
      audit(req, 'admin.user.enable', admin, u.handle)
      json(res, 200, { ok: true })
    },

    // Appoint or remove an admin. Owner only, never on themselves.
    'PUT /api/admin/users/:id/role': async (req, res, { id }) => {
      const admin = requireAdmin(req)
      requireOwner(admin)
      const u = target(id)
      const role = (await readJson(req)).role
      if (role !== 'admin' && role !== 'member') throw new HttpError(400, 'role', 'role must be admin or member')
      if (u.id === admin.id) throw new HttpError(409, 'self', 'you cannot change your own role')
      if (u.owner) throw new HttpError(403, 'owner', 'the owner stays an admin: hand the instance over first')
      if (u.role !== role) {
        // A locked account is not promoted; the new role starts with fresh sessions
        if (role === 'admin' && u.disabled_at) throw new HttpError(409, 'disabled', 'unlock the account first')
        q.setRole.run(role, u.id)
        audit(req, 'admin.user.role', admin, `${u.handle}: ${role}`)
      }
      json(res, 200, { ok: true })
    },

    // The instance goes to another admin; the old owner stays an admin
    'POST /api/admin/owner': async (req, res) => {
      const admin = requireAdmin(req)
      requireOwner(admin)
      const u = target((await readJson(req)).id)
      if (u.id === admin.id) throw new HttpError(409, 'self', 'you are the owner already')
      if (u.role !== 'admin') throw new HttpError(409, 'not-admin', 'make them an admin first')
      if (u.disabled_at) throw new HttpError(409, 'disabled', 'unlock the account first')
      db.tx(() => { q.setOwner.run(0, admin.id); q.setOwner.run(1, u.id) })
      audit(req, 'admin.owner.transfer', admin, u.handle)
      json(res, 200, { ok: true })
    },

    // The one thing that cannot be undone: the account and every reading go. Asked for by name.
    'DELETE /api/admin/users/:id': async (req, res, { id }) => {
      const admin = requireAdmin(req)
      const u = target(id)
      reach(admin, u, 'delete')
      if (u.role === 'admin' && q.admins.get().n <= 1) throw new HttpError(409, 'last-admin', 'the last admin cannot be deleted')
      if ((await readJson(req)).confirm !== u.handle) throw new HttpError(400, 'confirm', 'type their user name to confirm')
      q.delete.run(u.id)
      for (const d of userDirs(u.id)) fs.rmSync(d, { recursive: true, force: true })
      // Logged with the name: the id will mean nothing to whoever reads this back
      audit(req, 'admin.user.delete', admin, u.handle)
      json(res, 200, { ok: true })
    },

    'GET /api/admin/audit': async (req, res) => {
      requireAdmin(req)
      const url = new URL(req.url, 'http://x')
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50))
      const before = Number(url.searchParams.get('before')) || null
      const entries = q.audit.all({ before, limit }).map(a => ({ id: a.id, at: a.at, action: a.action, detail: a.detail, ip: a.ip, user: a.handle ?? null }))
      json(res, 200, { entries, more: entries.length === limit })
    },

    // Owner only: older entries go (a month by default); the clearing is itself logged
    'POST /api/admin/audit/clear': async (req, res) => {
      const admin = requireAdmin(req)
      requireOwner(admin)
      const days = Math.max(0, Number((await readJson(req)).olderThanDays ?? 30))
      const removed = q.clearAudit.run(Date.now() - days * 86400_000).changes
      audit(req, 'admin.audit.clear', admin, `${removed} older than ${days} days`)
      json(res, 200, { removed })
    },
  }
  return { routes }
}
