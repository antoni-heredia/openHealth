// The optional password sign-in (PASSWORD_LOGIN=1; off, every route here answers 404 and a stored password stops
// counting as a proof too). After openGym's (Copyright (C) 2026 Duarte Santos, AGPL-3.0): a name and a password, with
// the guessing throttled, and the password changes asking for proof. Passkeys stay the way in the sign-in screen
// leads with; this is for a plain-http LAN address, a browser without passkeys, or a device that can't move one.
//
//   login      name + password; wrong ones counted per account and per address, paused after a few
//   register   an account made with a password (the same invite rule; the first account is the admin)
//   password   set / change / remove it, asking for the proof that it is the owner; each change signs the account out
//              everywhere else
//   recover    a recovery code can set a password instead of making a passkey

import { HttpError, json, readJson } from './http.js'
import { HANDLE, randomId, sha256 } from './auth.js'
import { BusyError, hashPassword, needsRehash, passwordProblem, verifyPassword, warmUp } from './password.js'
import { backoff, window } from './lockout.js'
import { normaliseCode } from './recovery.js'
import fs from 'node:fs'

export function createPasswords({ db, config, auth }) {
  const { audit, sessionCookie, throttle, ipOf, isFirst, firstInviteFile, q: aq, proofOf } = auth.internals
  const q = {
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    byHandle: db.prepare('SELECT * FROM users WHERE handle = ?'),
    setPassword: db.prepare('UPDATE users SET password_hash = ? WHERE id = ?'),
    passkeys: db.prepare('SELECT count(*) AS n FROM passkeys WHERE user_id = ?'),
    open: db.prepare('SELECT * FROM recovery_codes WHERE code_hash = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?'),
    spend: db.prepare('UPDATE recovery_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?'),
  }
  const on = () => { if (!config.passwordLogin) throw new HttpError(404, 'not-found', 'no such route') }
  const slow = ms => new HttpError(429, 'slow-down', 'too many attempts, wait a bit', { retryAfter: Math.max(1, Math.ceil(ms / 1000)) })
  const busy = () => new HttpError(503, 'busy', 'the server is busy, try again in a moment')

  // Wrong answers: 5 free per account, then a minute doubling to an hour; 20 per address, then 30 s doubling to
  // 15 min; and 60 requests a minute per address, since each check costs a tenth of a second of one core.
  const byAccount = backoff({ free: 5, baseMs: 60_000, maxMs: 3_600_000, forgetMs: 3_600_000 })
  const byIp = backoff({ free: 20, baseMs: 30_000, maxMs: 900_000, forgetMs: 900_000 })
  const perMinute = window({ limit: 60, windowMs: 60_000 })
  setInterval(() => { byAccount.sweep(); byIp.sweep(); perMinute.sweep() }, 60_000).unref()
  warmUp()

  /**
   * Whether [pw] is the password of [user] (null: no such account, the same work is done against a dummy hash, so
   * the time does not say which names exist). The attempt is counted before it is checked and taken back when it is
   * right, so a burst sent at once cannot be checked in full before the first failure lands.
   */
  async function check(req, name, user, pw) {
    const ip = ipOf(req) || '?'
    const key = String(name).toLowerCase()
    if (!perMinute.take(ip)) throw slow(60_000)
    const wait = Math.max(byIp.locked(ip), byAccount.locked(key))
    if (wait) { audit(req, 'auth.password.locked', user, null); throw slow(wait) }
    byIp.attempt(ip)
    byAccount.attempt(key)
    let ok = false
    try {
      ok = await verifyPassword(pw, user?.password_hash)
    } catch (e) {
      byIp.refund(ip); byAccount.refund(key) // not their failure
      throw e instanceof BusyError ? busy() : e
    }
    if (ok) { byIp.refund(ip); byAccount.clear(key) }
    return ok
  }
  auth.internals.passwordProof = (req, user, pw) => check(req, user.handle, user, pw)

  const hash = async pw => { try { return await hashPassword(pw) } catch (e) { throw e instanceof BusyError ? busy() : e } }
  const asText = v => (typeof v === 'string' && v.length <= 1024 ? v : '')
  /** A change made: every other session ends, this browser gets a new cookie. */
  const reissue = (res, userId, status = 200) => {
    aq.bumpVersion.run(userId)
    const user = q.user.get(userId)
    json(res, status, { ok: true, user: auth.publicUser(user) }, { 'Set-Cookie': sessionCookie(user) })
  }

  // The phone app (`device: true`) gets a bearer token to keep, as when pairing; a browser gets its cookie
  const reply = (res, user, body) => body.device === true
    ? json(res, 200, { user: auth.publicUser(user), token: auth.makeSession(user, 'b') })
    : json(res, 200, { user: auth.publicUser(user) }, { 'Set-Cookie': sessionCookie(user) })

  const routes = {
    'POST /api/login/password': async (req, res) => {
      on()
      const body = await readJson(req)
      const handle = String(body.handle || '').trim().slice(0, 64)
      const user = handle ? q.byHandle.get(handle) : null
      const live = user && !user.disabled_at ? user : null
      const ok = await check(req, handle, live, asText(body.password))
      if (!ok) {
        audit(req, 'auth.password.fail', live, null)
        throw new HttpError(401, 'bad-password', 'wrong name or password')
      }
      // Hashed again with today's parameters when they were raised since
      if (needsRehash(live.password_hash)) q.setPassword.run(await hash(asText(body.password)), live.id)
      audit(req, 'auth.password.ok', live, body.device ? 'device' : null)
      reply(res, live, body)
    },

    'POST /api/register/password': async (req, res) => {
      on()
      throttle(req)
      const body = await readJson(req)
      const handle = String(body.handle || '').trim()
      const displayName = String(body.displayName || handle).trim().slice(0, 60) || handle
      const invite = String(body.invite || '').trim().toUpperCase()
      const password = asText(body.password)
      if (!HANDLE.test(handle)) throw new HttpError(400, 'handle', '2 to 30 letters, digits, dots, dashes or underscores')
      if (q.byHandle.get(handle)) throw new HttpError(409, 'handle-taken', 'that name is taken')
      if (auth.needsInvite() && !aq.invite.get(invite, Date.now())) {
        audit(req, 'auth.register.denied', null, 'invite')
        throw new HttpError(403, 'invite', 'a valid invite code is required')
      }
      const problem = passwordProblem(password, handle)
      if (problem) throw new HttpError(400, problem, 'that password cannot be used')
      const passwordHash = await hash(password)
      const uid = randomId()
      const now = Date.now()
      db.exec('BEGIN IMMEDIATE')
      let user
      try {
        if (q.byHandle.get(handle)) throw new HttpError(409, 'handle-taken', 'that name is taken')
        const first = isFirst()
        if (config.inviteOnly && !aq.invite.get(invite, now)) throw new HttpError(403, 'invite', 'the invite is no longer valid')
        aq.insertUser.run(uid, handle, displayName, first ? 'admin' : 'member', now)
        if (first) aq.makeOwner.run(uid)
        aq.insertProfile.run(uid, now)
        q.setPassword.run(passwordHash, uid)
        if (config.inviteOnly) aq.useInvite.run(uid, now, invite)
        db.exec('COMMIT')
        user = q.user.get(uid)
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
      audit(req, 'auth.register.ok', user, 'password')
      if (fs.existsSync(firstInviteFile)) fs.rmSync(firstInviteFile)
      reply(res, user, body)
    },

    // Set the first password (asks for a passkey), or change it (the current password or a passkey)
    'PUT /api/account/password': async (req, res) => {
      on()
      const user = auth.requireUser(req)
      const body = await readJson(req)
      const password = asText(body.password)
      const problem = passwordProblem(password, user.handle)
      if (problem) throw new HttpError(400, problem, 'that password cannot be used')
      await proofOf(req, user, body)
      q.setPassword.run(await hash(password), user.id)
      audit(req, user.password_hash ? 'auth.password.change' : 'auth.password.set', user)
      reissue(res, user.id)
    },

    // Never the only way in: an account made with a password keeps it until it has a passkey
    'DELETE /api/account/password': async (req, res) => {
      on()
      const user = auth.requireUser(req)
      if (!user.password_hash) throw new HttpError(404, 'not-found', 'no password to remove')
      if (!q.passkeys.get(user.id).n) throw new HttpError(409, 'only-way-in', 'it is the only way in: add a passkey first')
      await proofOf(req, user, await readJson(req))
      q.setPassword.run(null, user.id)
      audit(req, 'auth.password.remove', user)
      reissue(res, user.id)
    },

    // A recovery code that sets a password instead of making a passkey (for someone who has no passkeys at all)
    'POST /api/recover/password': async (req, res) => {
      on()
      throttle(req, 10)
      const body = await readJson(req)
      const user = q.byHandle.get(String(body.handle || '').trim())
      const hashOfCode = sha256(normaliseCode(body.code))
      if (!user || user.disabled_at || !q.open.get(hashOfCode, user.id, Date.now())) {
        audit(req, 'auth.recovery.fail', null, 'bad-code')
        throw new HttpError(401, 'bad-code', 'that code is wrong, used or expired')
      }
      const password = asText(body.password)
      const problem = passwordProblem(password, user.handle)
      if (problem) throw new HttpError(400, problem, 'that password cannot be used')
      const passwordHash = await hash(password)
      const now = Date.now()
      db.exec('BEGIN IMMEDIATE')
      try {
        if (!q.spend.run(now, hashOfCode, now).changes) throw new HttpError(401, 'bad-code', 'that code is wrong, used or expired')
        q.setPassword.run(passwordHash, user.id)
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
      audit(req, 'auth.recovery.ok', user, 'password')
      reissue(res, user.id)
    },
  }
  return { routes }
}
