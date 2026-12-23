// A whole app in memory for the tests: a temporary data folder, an in-memory database, a real
// HTTP server on a free port, and a way to sign in without a passkey ceremony.

import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../server.js'
import { loadConfig } from '../config.js'
import { openDb } from '../db.js'

/** A WebAuthn that accepts any credential the test sends as { id, publicKey? } (no authenticator in a test). */
export const fakeWebauthn = {
  generateRegistrationOptions: async o => ({ challenge: 'c-' + Math.random(), rp: { id: o.rpID, name: o.rpName }, user: { name: String(o.userName) } }),
  verifyRegistrationResponse: async ({ response }) => ({
    verified: response?.ok !== false,
    registrationInfo: { credential: { id: String(response?.id), publicKey: new Uint8Array([1, 2, 3]), counter: 0 } },
  }),
  generateAuthenticationOptions: async o => ({ challenge: 'c-' + Math.random(), rpId: o?.rpID }),
  verifyAuthenticationResponse: async ({ response }) => ({ verified: response?.ok !== false, authenticationInfo: { newCounter: 1 } }),
}

export async function start(over = {}, { fetch: otherApps, pdfToText } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oh-test-'))
  const config = loadConfig({ ORIGIN: 'http://localhost:8110', DATA_DIR: dataDir, ...over })
  const db = openDb(dataDir, { file: ':memory:' })
  const app = createApp(config, { db, webauthn: fakeWebauthn, ...(otherApps ? { fetch: otherApps } : {}), ...(pdfToText ? { pdfToText } : {}) })
  const server = http.createServer(app.handle)
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`

  /** Makes a user as registration would, and returns a fetch that sends their session cookie. */
  const userCount = () => db.prepare('SELECT count(*) n FROM users').get().n
  function signedIn(handle = 'toni', role) {
    const id = 'u_' + handle
    const now = Date.now()
    const first = userCount() === 0
    db.prepare('INSERT INTO users (id, handle, display_name, role, created_at, owner) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, handle, handle, role ?? (first ? 'admin' : 'member'), now, first && (role ?? 'admin') === 'admin' ? 1 : 0)
    db.prepare('INSERT INTO profiles (user_id, updated_at) VALUES (?, ?)').run(id, now)
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id)
    const cookie = 'ohsid=' + app.auth.makeSession(user, 'c')
    return (p, init = {}) => call(p, { ...init, headers: { cookie, ...(init.headers || {}) } })
  }

  // raw: a body sent as it is (a PDF), not as JSON
  async function call(p, { method = 'GET', body, raw, headers = {} } = {}) {
    const res = await fetch(base + p, {
      method,
      headers: { origin: config.origin, ...(body !== undefined ? { 'content-type': 'application/json' } : raw ? { 'content-type': 'application/pdf' } : {}), ...headers },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    })
    const text = await res.text()
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null }
  }

  const stop = async () => {
    await new Promise(r => server.close(r))
    db.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
  return { app, db, config, base, call, signedIn, stop }
}
