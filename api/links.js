// Links to the sister apps, read by the server with the other app's scoped token. openGym first: its weigh-ins
// (core/opengym.ts) come in as readings, each once. docs/dev/DECISIONS.md D2: openHealth reads, it never copies back.

import { HttpError, json, readJson } from './http.js'
import { openGymUrl, openGymWeighIns } from '../core/opengym.ts'
import { checkMeasurement, validZone } from '../core/measurements.ts'

const TIMEOUT = 20_000

export function createLinks({ db, auth, measurements, fetch = globalThis.fetch }) {
  const { audit } = auth.internals
  const q = {
    all: db.prepare('SELECT app, url, created_at, last_sync_at, last_error FROM links WHERE user_id = ?'),
    one: db.prepare('SELECT * FROM links WHERE user_id = ? AND app = ?'),
    put: db.prepare(`INSERT INTO links (user_id, app, url, token, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (user_id, app) DO UPDATE SET url = excluded.url, token = excluded.token, created_at = excluded.created_at, last_error = NULL`),
    synced: db.prepare('UPDATE links SET last_sync_at = ?, last_error = ? WHERE user_id = ? AND app = ?'),
    drop: db.prepare('DELETE FROM links WHERE user_id = ? AND app = ?'),
  }

  /** GET on the other app with the token: its JSON, or an HttpError the screen can explain. */
  async function ask(url, token, path) {
    let res
    try {
      res = await fetch(url + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) })
    } catch {
      throw new HttpError(502, 'unreachable', 'openGym could not be reached at that address')
    }
    if (res.status === 401 || res.status === 403) throw new HttpError(409, 'revoked', 'openGym refused the token: make a new one')
    if (res.status === 429) throw new HttpError(429, 'slow-down', 'openGym asks to wait a little', { retryAfter: 60 })
    if (!res.ok) throw new HttpError(502, 'not-opengym', `openGym answered ${res.status}`)
    try { return await res.json() } catch { throw new HttpError(502, 'not-opengym', 'that is not openGym') }
  }

  async function syncOpenGym(user, tz) {
    const link = q.one.get(user.id, 'opengym')
    if (!link) throw new HttpError(404, 'not-linked', 'openGym is not linked')
    try {
      const data = await ask(link.url, link.token, '/api/token/data')
      if (!data || typeof data !== 'object' || !('state' in data)) throw new HttpError(502, 'not-opengym', 'that is not openGym')
      const now = Date.now()
      const list = openGymWeighIns(data.state ?? {}, tz, now).map(m => checkMeasurement(m, now)).filter(r => r.ok).map(r => r.m)
      const out = measurements.saveMany(user.id, list, now)
      const created = out.filter(([, c]) => c).length
      q.synced.run(now, null, user.id, 'opengym')
      return { found: list.length, created }
    } catch (e) {
      q.synced.run(link.last_sync_at, e instanceof HttpError ? e.code : 'error', user.id, 'opengym')
      throw e
    }
  }

  const view = r => ({ app: r.app, url: r.url, createdAt: r.created_at, lastSyncAt: r.last_sync_at, lastError: r.last_error })
  const zoneOf = body => (typeof body?.tz === 'string' && validZone(body.tz) ? body.tz : 'UTC')

  const routes = {
    'GET /api/v1/links': async (req, res) => {
      const user = auth.requireUser(req)
      json(res, 200, { links: q.all.all(user.id).map(view) })
    },

    // { url, token, tz }: checked with openGym first (the token must see Body weight), then the weigh-ins come in
    'PUT /api/v1/links/opengym': async (req, res) => {
      const user = auth.requireUser(req)
      const body = await readJson(req)
      const url = openGymUrl(body.url)
      if (!url) throw new HttpError(400, 'url', 'the address must be https:// and a public name')
      const token = String(body.token || '').trim()
      if (!/^ogt_[A-Za-z0-9_-]{16,200}$/.test(token)) throw new HttpError(400, 'token', 'an openGym API token starts with ogt_')
      const me = await ask(url, token, '/api/token/me')
      if (!me?.token?.scopes?.bodyweight) throw new HttpError(400, 'scope', 'the token must see Body weight')
      q.put.run(user.id, 'opengym', url, token, Date.now())
      audit(req, 'link.opengym', user)
      const r = await syncOpenGym(user, zoneOf(body)).catch(e => ({ error: e.code }))
      json(res, 200, { link: view(q.one.get(user.id, 'opengym')), ...r })
    },

    'POST /api/v1/links/opengym/sync': async (req, res) => {
      const user = auth.requireUser(req)
      json(res, 200, await syncOpenGym(user, zoneOf(await readJson(req))))
    },

    'DELETE /api/v1/links/opengym': async (req, res) => {
      const user = auth.requireUser(req)
      if (!q.drop.run(user.id, 'opengym').changes) throw new HttpError(404, 'not-linked', 'openGym is not linked')
      audit(req, 'unlink.opengym', user)
      json(res, 204)
    },
  }
  return { routes }
}
