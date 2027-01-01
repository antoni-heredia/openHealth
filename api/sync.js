// What a device needs to keep its own copy of the account (frontend/src/lib/replica.ts), in one answer: everything
// changed since it last asked, and the version of all the rest. What was deleted comes as any other change, with its
// deletedAt: the device keeps it too, so that an undo works there and what is read again from its source (Health Connect,
// a monitor's memory) is not taken for new. What weighs is not here: a curve comes without its points and an ECG strip
// without its samples, and the device asks for those it lacks. docs/ARCHITECTURE.md#without-the-server

import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { HttpError } from './http.js'
import { fieldsOf } from './profile.js'
import { curveKey, pointsTag } from '../core/curves.ts'

export function createSync({ db, auth, measurements, sessions, labs, ecg, vitals }) {
  const withTombstone = view => r => ({ ...view(r), deletedAt: r.deleted_at })
  const kind = (table, view, { key = 'id', keyOf = r => r.id, columns = key, light = '*' } = {}) => ({
    all: db.prepare(`SELECT ${columns}, updated_at FROM ${table} WHERE user_id = ? ORDER BY ${key}`),
    since: db.prepare(`SELECT ${light} FROM ${table} WHERE user_id = ? AND updated_at >= ?`),
    keyOf, view,
  })
  const KINDS = {
    measurements: kind('measurements', withTombstone(measurements.view)),
    sessions: kind('sessions', withTombstone(sessions.view)),
    labs: kind('lab_reports', withTombstone(labs.view)),
    ecg: kind('ecg_strips', withTombstone(ecg.view)),
    sleeps: kind('sleeps', withTombstone(vitals.sleepView)),
    daily: kind('daily_activity', sessions.dayView, { key: 'day', keyOf: r => r.day }),
    curves: kind('curves', vitals.curveView, {
      key: 'metric, day, device', keyOf: curveKey, light: 'metric, day, device, tz, n, min, max, avg, sum, updated_at',
    }),
  }
  const points = db.prepare('SELECT points FROM curves WHERE user_id = ? AND metric = ? AND day = ? AND device = ?')
  const profile = db.prepare('SELECT * FROM profiles WHERE user_id = ?')
  const dropped = db.prepare('SELECT kind, key, at FROM dropped WHERE user_id = ? ORDER BY kind, key')

  const routes = {
    // ?since=<at>&rev=<rev>, both from the answer before; without them, all of it
    'GET /api/v1/sync': async (req, res, _p, url) => {
      const user = auth.requireUser(req)
      const from = Number(url.searchParams.get('since') ?? 0)
      if (!Number.isFinite(from) || from < 0) throw new HttpError(400, 'invalid', 'since is a time in milliseconds', { field: 'since' })
      // Nothing waits between these reads, so no write falls in the middle
      const at = Date.now()
      const held = { profile: fieldsOf(profile.get(user.id)) }
      for (const [name, k] of Object.entries(KINDS)) held[name] = { versions: Object.fromEntries(k.all.all(user.id).map(r => [k.keyOf(r), r.updated_at])) }
      held.curves.dropped = {}
      held.sleeps.dropped = {}
      for (const d of dropped.all(user.id)) held[d.kind].dropped[d.key] = d.at
      const rev = crypto.createHash('sha256').update(JSON.stringify(held)).digest('base64url').slice(0, 22)
      const out = { at, rev }
      if (url.searchParams.get('rev') === rev) out.same = true
      else {
        Object.assign(out, held)
        for (const [name, k] of Object.entries(KINDS)) out[name].changed = k.since.all(user.id, from).map(k.view)
        // A device that asked before may have these points already (it sent them itself): this tells it. One that asks for
        // everything has none, and reading them all only for this would be slow
        if (from > 0) for (const c of out.curves.changed) c.tag = pointsTag(JSON.parse(points.get(user.id, c.metric, c.day, c.device).points))
      }
      const data = Buffer.from(JSON.stringify(out))
      const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding', ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
      })
      res.end(gzip ? zlib.gzipSync(data) : data)
    },
  }
  return { routes }
}
