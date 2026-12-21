// Recovery codes: a one-time way back in for someone who lost every passkey. After openGym's (Copyright (C) 2026
// Duarte Santos, AGPL-3.0) "Recovery codes": 12 characters (60 bits), one use, 24 hours, only a hash stored, and
// making one signs the account out everywhere. An admin makes it for a member, the owner for an admin, or the owner
// themselves on the server with `node api/recover.js "name"`. The person enters it on the sign-in screen and the device gets a
// new passkey and is signed in.

import { HttpError, json, readJson } from './http.js'
import { code as makeCode, sha256 } from './auth.js'

export const RECOVERY_TTL_MS = 24 * 3600_000

/** The code as people type it: any case, spaces and dashes ignored. */
export const normaliseCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '')

/**
 * A new code for [userId]; unused earlier ones stop working and every session of the account ends. Runs on a
 * database handle, so the server's admin route and the recover.js script share it. { code, expiresAt }.
 */
export function issueRecovery(db, userId, createdBy = null, now = Date.now()) {
  const c = makeCode(12)
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('DELETE FROM recovery_codes WHERE user_id = ? AND used_at IS NULL').run(userId)
    db.prepare('INSERT INTO recovery_codes (code_hash, user_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(c), userId, createdBy, now, now + RECOVERY_TTL_MS)
    db.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?').run(userId)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  return { code: c, expiresAt: now + RECOVERY_TTL_MS }
}

export function createRecovery({ db, config, auth }) {
  const { webauthn, putChallenge, takeChallenge, throttle, audit, sessionCookie, requireAdmin, q: aq, insertPasskey } = auth.internals
  const q = {
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    byHandle: db.prepare('SELECT * FROM users WHERE handle = ?'),
    open: db.prepare('SELECT * FROM recovery_codes WHERE code_hash = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?'),
    spend: db.prepare('UPDATE recovery_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?'),
  }
  const bad = () => new HttpError(401, 'bad-code', 'that code is wrong, used or expired')

  const routes = {
    // ---------- The admin ----------
    'POST /api/admin/users/:id/recovery': async (req, res, { id }) => {
      const admin = requireAdmin(req)
      const target = q.user.get(id)
      if (!target) throw new HttpError(404, 'not-found', 'no such user')
      // The owner's way back is the server's recover.js; an admin's is the owner's to make (one admin cannot take
      // over another's login)
      if (target.owner) throw new HttpError(403, 'owner', 'the owner recovers with the server command (recover.js)')
      if (target.role === 'admin' && !admin.owner) throw new HttpError(403, 'owner-only', 'only the owner can make a code for an admin')
      const made = issueRecovery(db, target.id, admin.id)
      audit(req, 'admin.recovery.create', admin, target.handle)
      json(res, 200, made)
    },

    // ---------- Whoever lost access ----------
    // The code is checked here without being spent; the passkey that follows spends it. Either way a wrong name
    // and a wrong code answer the same, so nothing says which accounts exist.
    'POST /api/recover/options': async (req, res) => {
      throttle(req, 10)
      const body = await readJson(req)
      const handle = String(body.handle || '').trim()
      const c = normaliseCode(body.code)
      const user = q.byHandle.get(handle)
      if (!user || user.disabled_at || !q.open.get(sha256(c), user.id, Date.now())) {
        audit(req, 'auth.recovery.fail', null, 'bad-code')
        throw bad()
      }
      const options = await webauthn.generateRegistrationOptions({
        rpName: config.rpName, rpID: config.rpId,
        userID: Buffer.from(user.id), userName: user.handle, userDisplayName: user.display_name,
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
      })
      const cid = putChallenge({ kind: 'recover', challenge: options.challenge, uid: user.id, hash: sha256(c) })
      json(res, 200, { cid, options })
    },

    'POST /api/recover/verify': async (req, res) => {
      throttle(req, 10)
      const body = await readJson(req)
      const c = takeChallenge(body.cid, 'recover')
      if (!c) throw new HttpError(400, 'challenge-expired', 'that took too long, try again')
      let v
      try {
        v = await webauthn.verifyRegistrationResponse({
          response: body.credential, expectedChallenge: c.challenge,
          expectedOrigin: config.origin, expectedRPID: config.rpId, requireUserVerification: false,
        })
      } catch {
        audit(req, 'auth.recovery.fail', { id: c.uid }, 'verify-error')
        throw new HttpError(400, 'not-verified', 'the passkey could not be checked')
      }
      if (!v.verified) throw new HttpError(400, 'not-verified', 'the passkey could not be checked')
      const cred = v.registrationInfo.credential
      const now = Date.now()
      const transports = Array.isArray(body.credential?.response?.transports) ? JSON.stringify(body.credential.response.transports.slice(0, 8)) : null
      db.exec('BEGIN IMMEDIATE')
      try {
        // Spent inside the same transaction as the new passkey: a lost race or a refused passkey leaves it unspent
        if (!q.spend.run(now, c.hash, now).changes) throw bad()
        if (aq.passkey.get(cred.id)) throw new HttpError(409, 'passkey-exists', 'this passkey is already registered')
        insertPasskey(c.uid, cred, transports, now)
        // Anything signed in since the code was made ends here too
        aq.bumpVersion.run(c.uid)
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
      const user = q.user.get(c.uid)
      audit(req, 'auth.recovery.ok', user)
      json(res, 200, { user: auth.publicUser(user) }, { 'Set-Cookie': sessionCookie(user) })
    },
  }
  return { routes }
}
