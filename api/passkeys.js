// The passkeys of an account: list, add another (a new device) and remove one (a lost device). Adding and removing
// need the proof that it is the owner (auth.js proofOf). The last one cannot be removed unless a password can sign
// in: nothing else would let the person in (a recovery code is the way back, not a way to be left with nothing).

import { HttpError, json, readJson } from './http.js'

export function createPasskeys({ db, config, auth }) {
  const { webauthn, putChallenge, takeChallenge, throttle, audit, proofOf, passwordUsable, q: aq, insertPasskey } = auth.internals
  const q = {
    mine: db.prepare('SELECT id, transports, name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at'),
    one: db.prepare('SELECT * FROM passkeys WHERE id = ? AND user_id = ?'),
    remove: db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?'),
    count: db.prepare('SELECT count(*) AS n FROM passkeys WHERE user_id = ?'),
  }

  const routes = {
    'GET /api/passkeys': async (req, res) => {
      const user = auth.requireUser(req)
      json(res, 200, {
        passkeys: q.mine.all(user.id).map(k => ({ id: k.id, name: k.name, createdAt: k.created_at, lastUsedAt: k.last_used_at })),
        // Whether password sign-in is on here, and whether this account has a password
        password: { enabled: config.passwordLogin, set: !!user.password_hash },
      })
    },

    // Proof first, then the options to make the new one (the challenge is tied to this account)
    'POST /api/passkeys/options': async (req, res) => {
      const user = auth.requireUser(req)
      await proofOf(req, user, await readJson(req))
      const options = await webauthn.generateRegistrationOptions({
        rpName: config.rpName, rpID: config.rpId,
        userID: Buffer.from(user.id), userName: user.handle, userDisplayName: user.display_name,
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
        excludeCredentials: q.mine.all(user.id).map(k => ({ id: k.id, transports: k.transports ? JSON.parse(k.transports) : undefined })),
      })
      json(res, 200, { cid: putChallenge({ kind: 'addkey', challenge: options.challenge, uid: user.id }), options })
    },

    'POST /api/passkeys/verify': async (req, res) => {
      const user = auth.requireUser(req)
      throttle(req, 30)
      const body = await readJson(req)
      const c = takeChallenge(body.cid, 'addkey')
      if (!c || c.uid !== user.id) throw new HttpError(400, 'challenge-expired', 'that took too long, try again')
      let v
      try {
        v = await webauthn.verifyRegistrationResponse({
          response: body.credential, expectedChallenge: c.challenge,
          expectedOrigin: config.origin, expectedRPID: config.rpId, requireUserVerification: false,
        })
      } catch { throw new HttpError(400, 'not-verified', 'the passkey could not be checked') }
      if (!v.verified) throw new HttpError(400, 'not-verified', 'the passkey could not be checked')
      const cred = v.registrationInfo.credential
      if (aq.passkey.get(cred.id)) throw new HttpError(409, 'passkey-exists', 'this passkey is already registered')
      const transports = Array.isArray(body.credential?.response?.transports) ? JSON.stringify(body.credential.response.transports.slice(0, 8)) : null
      insertPasskey(user.id, cred, transports, Date.now())
      audit(req, 'auth.passkey.add', user)
      json(res, 201, { ok: true })
    },

    'DELETE /api/passkeys/:id': async (req, res, { id }) => {
      const user = auth.requireUser(req)
      if (!q.one.get(id, user.id)) throw new HttpError(404, 'not-found', 'no such passkey')
      await proofOf(req, user, await readJson(req))
      if (q.count.get(user.id).n <= 1 && !passwordUsable(user)) throw new HttpError(409, 'last-passkey', 'it is the only way in: add another first')
      q.remove.run(id, user.id)
      audit(req, 'auth.passkey.remove', user)
      json(res, 204)
    },
  }
  return { routes }
}
