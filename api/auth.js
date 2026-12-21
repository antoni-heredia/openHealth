// Accounts and sessions. Ported from openGym's api/server.js (Copyright (C) 2026 Duarte Santos,
// AGPL-3.0): the signed session with a version counter, the __Host- cookie, the challenge store,
// the origin check against cross-site requests and the passkey ceremonies, moved from db.json to
// SQLite. The reasoning in openGym's comments applies here unchanged; the short versions are below.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import * as simplewebauthn from '@simplewebauthn/server'
import { HttpError, json, readJson } from './http.js'

export const HANDLE = /^[a-zA-Z0-9_.-]{2,30}$/
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I: read off a screen

export const randomId = (bytes = 16) => crypto.randomBytes(bytes).toString('base64url')
export const sha256 = s => crypto.createHash('sha256').update(s).digest('hex')
export const code = (n = 10) => Array.from(crypto.randomBytes(n), b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')

/** The four WebAuthn calls; the tests hand in a verifier that needs no authenticator. */
export const realWebauthn = {
  generateRegistrationOptions: simplewebauthn.generateRegistrationOptions,
  verifyRegistrationResponse: simplewebauthn.verifyRegistrationResponse,
  generateAuthenticationOptions: simplewebauthn.generateAuthenticationOptions,
  verifyAuthenticationResponse: simplewebauthn.verifyAuthenticationResponse,
}

export function createAuth({ db, config, webauthn = realWebauthn }) {
  const { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } = webauthn
  // ---------- The secret that signs sessions (made on first start, kept in data/) ----------
  const secretFile = path.join(config.dataDir, 'session-secret')
  if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 })
  const SECRET = fs.readFileSync(secretFile, 'utf8').trim()

  const mac = payload => crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')
  const sign = payload => payload + '.' + mac(payload)
  const verifySig = token => {
    const i = token.lastIndexOf('.')
    if (i < 0) return null
    const payload = token.slice(0, i)
    const a = Buffer.from(token.slice(i + 1))
    const b = Buffer.from(mac(payload))
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? payload : null
  }

  const q = {
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    userByHandle: db.prepare('SELECT * FROM users WHERE handle = ?'),
    countUsers: db.prepare('SELECT count(*) AS n FROM users'),
    insertUser: db.prepare(`INSERT INTO users (id, handle, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)`),
    makeOwner: db.prepare('UPDATE users SET owner = 1 WHERE id = ?'),
    insertProfile: db.prepare(`INSERT INTO profiles (user_id, updated_at) VALUES (?, ?)`),
    bumpVersion: db.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?'),
    passkey: db.prepare('SELECT * FROM passkeys WHERE id = ?'),
    insertPasskey: db.prepare(`INSERT INTO passkeys (id, user_id, public_key, counter, transports, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?)`),
    usePasskey: db.prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?'),
    passkeysOf: db.prepare('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at'),
    invite: db.prepare('SELECT * FROM invites WHERE code = ? AND used_at IS NULL AND (expires_at IS NULL OR expires_at > ?)'),
    useInvite: db.prepare('UPDATE invites SET used_by = ?, used_at = ? WHERE code = ? AND used_at IS NULL'),
    invites: db.prepare(`SELECT i.code, i.created_at, i.expires_at, i.used_at, u.handle AS used_by
                         FROM invites i LEFT JOIN users u ON u.id = i.used_by ORDER BY i.created_at DESC LIMIT 100`),
    insertInvite: db.prepare('INSERT INTO invites (code, created_by, created_at, expires_at) VALUES (?, ?, ?, ?)'),
    deleteInvite: db.prepare('DELETE FROM invites WHERE code = ? AND used_at IS NULL'),
    insertPairing: db.prepare(`INSERT INTO pairing_codes (code_hash, user_id, kind, scopes, created_at, expires_at) VALUES (?, ?, 'device', '["*"]', ?, ?)`),
    pairing: db.prepare(`SELECT * FROM pairing_codes WHERE code_hash = ? AND kind = 'device' AND used_at IS NULL AND expires_at > ?`),
    usePairing: db.prepare('UPDATE pairing_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL'),
    dropOldPairings: db.prepare('DELETE FROM pairing_codes WHERE expires_at < ?'),
    audit: db.prepare('INSERT INTO audit (at, user_id, action, detail, ip) VALUES (?, ?, ?, ?, ?)'),
  }

  const ipOf = req => (config.trustProxy && req.headers['x-real-ip']) || req.socket.remoteAddress || null
  const audit = (req, action, user = null, detail = null) =>
    q.audit.run(Date.now(), user?.id ?? null, action, detail, ipOf(req))

  // ---------- Sessions ----------
  // Payload `<uid>:<expiry>:<version>:<kind>`. Bumping users.session_version ends every session ever
  // handed out for the account ("sign out everywhere"). kind: c = browser cookie, b = phone bearer.
  const DAY = 86400_000
  const makeSession = (user, kind) =>
    sign(`${user.id}:${Date.now() + config.sessionDays * DAY}:${user.session_version}:${kind}`)

  // With the __Host- prefix the browser guarantees a host-only cookie, so a sibling subdomain can't
  // plant a shadowing one. It needs https, so plain http (localhost) keeps the bare name.
  const COOKIE = config.secure ? '__Host-ohsid' : 'ohsid'
  const sameSite = 'Lax'
  const secureAttr = config.secure ? ' Secure;' : ''
  const sessionCookie = user =>
    `${COOKIE}=${makeSession(user, 'c')}; Path=/; Max-Age=${config.sessionDays * 86400}; HttpOnly;${secureAttr} SameSite=${sameSite}`
  const clearCookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly;${secureAttr} SameSite=${sameSite}`

  function cookieToken(req) {
    const vals = []
    for (const c of (req.headers.cookie || '').split(';')) {
      const i = c.indexOf('=')
      if (i > 0 && c.slice(0, i).trim() === COOKIE) vals.push(c.slice(i + 1).trim())
    }
    // Two different values under one name means someone else set one: trust neither.
    if (!vals.length || vals.some(v => v !== vals[0])) return null
    return vals[0]
  }

  function sessionOfToken(tok) {
    if (!tok) return null
    const payload = verifySig(tok)
    if (!payload) return null
    const [uid, exp, ver, kind] = payload.split(':')
    if (!uid || +exp < Date.now()) return null
    const user = q.user.get(uid)
    if (!user || user.disabled_at || Number(ver) !== user.session_version) return null
    return { user, exp: +exp, kind }
  }

  /** The session behind a request: { user, bearer, exp, kind } or null. */
  function sessionOf(req) {
    const cookie = cookieToken(req)
    const auth = req.headers.authorization || ''
    const bearer = !cookie && auth.startsWith('Bearer ') ? auth.slice(7).trim() : null
    const s = sessionOfToken(cookie || bearer)
    return s && { ...s, bearer: !cookie }
  }

  function requireUser(req) {
    const s = sessionOf(req)
    if (!s) throw new HttpError(401, 'signed-out', 'not signed in')
    return s.user
  }

  function requireAdmin(req) {
    const user = requireUser(req)
    if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'only an admin can do this')
    return user
  }

  // ---------- Cross-site requests ----------
  // SameSite=Lax keeps the cookie off cross-site requests, not off a sibling subdomain on the same
  // site (the usual self-hosting layout). So a state-changing request from a browser must come from
  // ORIGIN, the passkey routes included (a hostile page could otherwise sign a visitor into the
  // attacker's account). A request carrying only a bearer token is not a browser's.
  const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
  function checkOrigin(req) {
    if (!UNSAFE.has(req.method)) return
    const hasCookie = (req.headers.cookie || '').includes(COOKIE + '=')
    const bearerOnly = !hasCookie && (req.headers.authorization || '').startsWith('Bearer ')
    if (bearerOnly) return
    const origin = req.headers.origin
    const site = req.headers['sec-fetch-site']
    if (origin ? origin === config.origin : site === 'same-origin' || (!site && !hasCookie)) return
    throw new HttpError(403, 'origin', 'this request must come from the app itself')
  }

  // ---------- Throttle for the sign-in routes ----------
  const hits = new Map() // ip -> [timestamps]
  function throttle(req, limit = 30, windowMs = 60_000) {
    const ip = ipOf(req) || '?'
    const now = Date.now()
    const list = (hits.get(ip) || []).filter(t => now - t < windowMs)
    list.push(now)
    hits.set(ip, list)
    if (list.length > limit) throw new HttpError(429, 'slow-down', 'too many attempts, wait a minute', { retryAfter: 60 })
  }
  setInterval(() => {
    const now = Date.now()
    for (const [k, v] of hits) if (v.every(t => now - t > 60_000)) hits.delete(k)
  }, 60_000).unref()

  // ---------- Challenges (in memory, 5 minutes, one ceremony each) ----------
  const challenges = new Map()
  const putChallenge = data => {
    while (challenges.size >= 20000) challenges.delete(challenges.keys().next().value)
    const cid = randomId()
    challenges.set(cid, { ...data, exp: Date.now() + 5 * 60_000 })
    return cid
  }
  const takeChallenge = (cid, kind) => {
    const c = challenges.get(cid)
    challenges.delete(cid)
    return c && c.kind === kind && c.exp > Date.now() ? c : null
  }

  const publicUser = u => ({ id: u.id, handle: u.handle, displayName: u.display_name, role: u.role, owner: !!u.owner })
  const isFirst = () => q.countUsers.get().n === 0
  // On an invite-only instance even the first account needs a code: a fresh, public instance would
  // otherwise hand its admin to whoever finds it first. That code is made here, written to
  // data/first-invite and to the log, and only someone with access to the server can read it.
  const firstInviteFile = path.join(config.dataDir, 'first-invite')
  if (config.inviteOnly && isFirst()) {
    let first = fs.existsSync(firstInviteFile) ? fs.readFileSync(firstInviteFile, 'utf8').trim() : ''
    if (!first || !q.invite.get(first, Date.now())) {
      first = code()
      q.insertInvite.run(first, null, Date.now(), null)
      fs.writeFileSync(firstInviteFile, first + '\n', { mode: 0o600 })
    }
    console.log(`No accounts yet. Create the first one (the admin) with the invite code ${first} (also in data/first-invite).`)
  }
  const needsInvite = () => config.inviteOnly

  // ---------- Proof that it is the owner ----------
  // A session on its own may be a copied cookie, so what leaves a lasting way in (pairing a phone, adding or
  // removing a passkey) asks for a fresh passkey assertion first: POST /api/proof/options gives the challenge,
  // the request carries { proof: { cid, credential } } back. Someone with nothing to prove it with (no passkey)
  // is not asked: they could not answer, and nothing else would let them in either.
  const passwordUsable = user => config.passwordLogin && !!user.password_hash
  const canProve = user => q.passkeysOf.all(user.id).length > 0 || passwordUsable(user)
  async function proofOf(req, user, body) {
    if (!canProve(user)) return
    throttle(req, 20)
    const p = body?.proof
    // The current password, where password sign-in is on (passwords.js counts and limits the wrong ones)
    if (typeof p?.password === 'string' && passwordUsable(user) && await internals.passwordProof(req, user, p.password)) return
    if (p?.credential) {
      const c = takeChallenge(p.cid, 'proof')
      const pk = c && c.uid === user.id ? q.passkey.get(String(p.credential.id || '')) : null
      if (pk && pk.user_id === user.id) {
        try {
          const v = await verifyAuthenticationResponse({
            response: p.credential, expectedChallenge: c.challenge,
            expectedOrigin: config.origin, expectedRPID: config.rpId, requireUserVerification: false,
            credential: { id: pk.id, publicKey: new Uint8Array(pk.public_key), counter: pk.counter, transports: pk.transports ? JSON.parse(pk.transports) : undefined },
          })
          if (v.verified) { q.usePasskey.run(v.authenticationInfo.newCounter, Date.now(), pk.id); return }
        } catch { /* refused below */ }
      }
    }
    audit(req, 'auth.proof.fail', user)
    throw new HttpError(403, 'proof', 'confirm it is you with your passkey first')
  }

  // ---------- Routes ----------
  const routes = {
    // A phone's token past half its life is renewed here, as in openGym (cookies are not: a cookie
    // replayed as a bearer must not live for ever).
    'GET /api/me': async (req, res) => {
      const s = sessionOf(req)
      if (!s) throw new HttpError(401, 'signed-out', 'not signed in')
      const renew = s.bearer && s.kind === 'b' && s.exp - Date.now() < (config.sessionDays * DAY) / 2
      json(res, 200, { user: publicUser(s.user), ...(renew ? { token: makeSession(s.user, 'b') } : {}) })
    },

    // ---------- Pairing the phone app (a passkey can't run in the app, so a code from a signed-in tab) ----------
    'POST /api/pair/create': async (req, res) => {
      const user = requireUser(req)
      await proofOf(req, user, await readJson(req))
      const now = Date.now()
      q.dropOldPairings.run(now - DAY)
      const c = code(8)
      q.insertPairing.run(sha256(c), user.id, now, now + 10 * 60_000)
      audit(req, 'auth.pair.create', user)
      json(res, 200, { code: c, expiresAt: now + 10 * 60_000 })
    },

    'POST /api/pair/redeem': async (req, res) => {
      throttle(req, 20)
      const body = await readJson(req)
      const c = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
      const now = Date.now()
      const p = q.pairing.get(sha256(c), now)
      if (!p || !q.usePairing.run(now, p.code_hash).changes) {
        audit(req, 'auth.pair.fail', null, 'bad-code')
        throw new HttpError(401, 'bad-code', 'that code is wrong, used or expired')
      }
      const user = q.user.get(p.user_id)
      if (!user || user.disabled_at) throw new HttpError(401, 'bad-code', 'that code is wrong, used or expired')
      audit(req, 'auth.pair.ok', user, String(body.device || '').slice(0, 80) || null)
      json(res, 200, { token: makeSession(user, 'b'), user: publicUser(user) })
    },

    'POST /api/register/options': async (req, res) => {
      throttle(req)
      const body = await readJson(req)
      const handle = String(body.handle || '').trim()
      const displayName = String(body.displayName || handle).trim().slice(0, 60) || handle
      if (!HANDLE.test(handle)) throw new HttpError(400, 'handle', '2 to 30 letters, digits, dots, dashes or underscores')
      if (q.userByHandle.get(handle)) throw new HttpError(409, 'handle-taken', 'that name is taken')
      const invite = String(body.invite || '').trim().toUpperCase()
      if (needsInvite() && !q.invite.get(invite, Date.now())) {
        audit(req, 'auth.register.denied', null, 'invite')
        throw new HttpError(403, 'invite', 'a valid invite code is required')
      }
      const uid = randomId()
      const options = await generateRegistrationOptions({
        rpName: config.rpName, rpID: config.rpId,
        userID: Buffer.from(uid), userName: handle, userDisplayName: displayName,
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
      })
      const cid = putChallenge({ kind: 'register', challenge: options.challenge, uid, handle, displayName, invite })
      json(res, 200, { cid, options })
    },

    'POST /api/register/verify': async (req, res) => {
      throttle(req)
      const body = await readJson(req)
      const c = takeChallenge(body.cid, 'register')
      if (!c) throw new HttpError(400, 'challenge-expired', 'that took too long, try again')
      let v
      try {
        v = await verifyRegistrationResponse({
          response: body.credential, expectedChallenge: c.challenge,
          expectedOrigin: config.origin, expectedRPID: config.rpId, requireUserVerification: false,
        })
      } catch {
        audit(req, 'auth.register.fail', null, 'verify-error')
        throw new HttpError(400, 'not-verified', 'the passkey could not be checked')
      }
      if (!v.verified) throw new HttpError(400, 'not-verified', 'the passkey could not be checked')
      const cred = v.registrationInfo.credential
      const now = Date.now()
      const user = db.tx(() => {
        if (q.userByHandle.get(c.handle)) throw new HttpError(409, 'handle-taken', 'that name is taken')
        if (q.passkey.get(cred.id)) throw new HttpError(409, 'passkey-exists', 'this passkey is already registered')
        const first = isFirst()
        // The invite is checked again and used up inside the same transaction
        if (config.inviteOnly && !q.invite.get(c.invite, now)) throw new HttpError(403, 'invite', 'the invite is no longer valid')
        q.insertUser.run(c.uid, c.handle, c.displayName, first ? 'admin' : 'member', now)
        if (first) q.makeOwner.run(c.uid)
        q.insertProfile.run(c.uid, now)
        if (config.inviteOnly) q.useInvite.run(c.uid, now, c.invite)
        const transports = Array.isArray(body.credential?.response?.transports) ? JSON.stringify(body.credential.response.transports.slice(0, 8)) : null
        q.insertPasskey.run(cred.id, c.uid, Buffer.from(cred.publicKey), cred.counter || 0, transports, now, now)
        return q.user.get(c.uid)
      })
      audit(req, 'auth.register.ok', user)
      if (fs.existsSync(firstInviteFile)) fs.rmSync(firstInviteFile)
      json(res, 200, { user: publicUser(user) }, { 'Set-Cookie': sessionCookie(user) })
    },

    'POST /api/login/options': async (req, res) => {
      throttle(req, 60)
      const options = await generateAuthenticationOptions({ rpID: config.rpId, userVerification: 'preferred' })
      json(res, 200, { cid: putChallenge({ kind: 'login', challenge: options.challenge }), options })
    },

    'POST /api/login/verify': async (req, res) => {
      throttle(req)
      const body = await readJson(req)
      const c = takeChallenge(body.cid, 'login')
      if (!c) throw new HttpError(400, 'challenge-expired', 'that took too long, try again')
      const pk = q.passkey.get(String(body.credential?.id || ''))
      if (!pk) {
        audit(req, 'auth.login.fail', null, 'unknown-passkey')
        throw new HttpError(404, 'unknown-passkey', 'this passkey has no account here: sign up first')
      }
      let v
      try {
        v = await verifyAuthenticationResponse({
          response: body.credential, expectedChallenge: c.challenge,
          expectedOrigin: config.origin, expectedRPID: config.rpId, requireUserVerification: false,
          credential: { id: pk.id, publicKey: new Uint8Array(pk.public_key), counter: pk.counter, transports: pk.transports ? JSON.parse(pk.transports) : undefined },
        })
      } catch {
        audit(req, 'auth.login.fail', { id: pk.user_id }, 'verify-error')
        throw new HttpError(400, 'not-verified', 'the passkey could not be checked')
      }
      if (!v.verified) throw new HttpError(400, 'not-verified', 'the passkey could not be checked')
      q.usePasskey.run(v.authenticationInfo.newCounter, Date.now(), pk.id)
      const user = q.user.get(pk.user_id)
      if (!user || user.disabled_at) throw new HttpError(403, 'disabled', 'this account is disabled')
      audit(req, 'auth.login.ok', user)
      json(res, 200, { user: publicUser(user) }, { 'Set-Cookie': sessionCookie(user) })
    },

    // The challenge for a proof (above): null options when the account has nothing to prove with
    'POST /api/proof/options': async (req, res) => {
      const user = requireUser(req)
      throttle(req, 30)
      const keys = q.passkeysOf.all(user.id)
      if (!keys.length) return json(res, 200, { cid: null, options: null, password: passwordUsable(user) })
      const options = await generateAuthenticationOptions({
        rpID: config.rpId, userVerification: 'preferred',
        allowCredentials: keys.map(k => ({ id: k.id, transports: k.transports ? JSON.parse(k.transports) : undefined })),
      })
      json(res, 200, { cid: putChallenge({ kind: 'proof', challenge: options.challenge, uid: user.id }), options, password: passwordUsable(user) })
    },

    'POST /api/logout': async (req, res) => {
      const s = sessionOf(req)
      if (s) audit(req, 'auth.logout', s.user)
      json(res, 200, { ok: true }, { 'Set-Cookie': clearCookie })
    },

    'POST /api/logout/all': async (req, res) => {
      const user = requireUser(req)
      q.bumpVersion.run(user.id)
      audit(req, 'auth.logout.all', user)
      json(res, 200, { ok: true }, { 'Set-Cookie': clearCookie })
    },

    'GET /api/admin/invites': async (req, res) => {
      requireAdmin(req)
      const invites = q.invites.all().map(i => ({ code: i.code, createdAt: i.created_at, expiresAt: i.expires_at, usedAt: i.used_at, usedBy: i.used_by }))
      json(res, 200, { invites })
    },

    'POST /api/admin/invites': async (req, res) => {
      const admin = requireAdmin(req)
      const now = Date.now()
      const c = code()
      q.insertInvite.run(c, admin.id, now, now + 14 * DAY)
      audit(req, 'admin.invite.create', admin)
      json(res, 201, { code: c, expiresAt: now + 14 * DAY })
    },

    'DELETE /api/admin/invites/:code': async (req, res, { code: c }) => {
      const admin = requireAdmin(req)
      if (!q.deleteInvite.run(c).changes) throw new HttpError(404, 'not-found', 'no unused invite with that code')
      audit(req, 'admin.invite.delete', admin)
      json(res, 204)
    },
  }

  // What the modules next to this one (recovery.js) need: the same challenge store, throttle, audit and cookie
  const internals = {
    webauthn, putChallenge, takeChallenge, throttle, audit, sessionCookie, requireAdmin, q, proofOf, canProve, passwordUsable,
    ipOf, isFirst, firstInviteFile,
    /** Set by passwords.js: checks a password as a proof, counting and limiting the wrong ones. */
    passwordProof: async () => false,
    insertPasskey: (userId, cred, transports, now) =>
      q.insertPasskey.run(cred.id, userId, Buffer.from(cred.publicKey), cred.counter || 0, transports, now, now),
  }
  return { routes, sessionOf, requireUser, checkOrigin, publicUser, makeSession, needsInvite, internals }
}
