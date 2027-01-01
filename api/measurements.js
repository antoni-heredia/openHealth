// Measurements: weigh-ins, blood pressures, resting heart rates, oxygen saturation. docs/DATA_MODEL.md#measurements.
// The checks are core/measurements.ts and the summary core/summary.ts, both shared with the phone's standalone mode.

import crypto from 'node:crypto'
import { HttpError, json, readJson } from './http.js'
import { checkMeasurement, isType, TYPES } from '../core/measurements.ts'
import { summarise } from '../core/summary.ts'

const MAX_BATCH = 500
const DAY = 86400_000

export function createMeasurements({ db, auth, profile }) {
  const q = {
    byId: db.prepare('SELECT * FROM measurements WHERE id = ?'),
    mine: db.prepare('SELECT * FROM measurements WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    bySource: db.prepare('SELECT * FROM measurements WHERE user_id = ? AND source = ? AND source_ref = ?'),
    insert: db.prepare(`INSERT INTO measurements (id, user_id, type, at, tz, value, source, source_ref, device, note, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    update: db.prepare('UPDATE measurements SET at = ?, tz = ?, value = ?, note = ?, updated_at = ? WHERE id = ?'),
    remove: db.prepare('UPDATE measurements SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    since: db.prepare('SELECT * FROM measurements WHERE user_id = ? AND at >= ? AND deleted_at IS NULL ORDER BY at'),
    removeOne: db.prepare('UPDATE measurements SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    inRange: db.prepare(`SELECT id FROM measurements WHERE user_id = ? AND deleted_at IS NULL AND (? IS NULL OR type = ?) AND at >= ? AND at <= ?`),
    restoreOne: db.prepare('UPDATE measurements SET deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL'),
  }

  const view = r => ({
    id: r.id, type: r.type, at: r.at, tz: r.tz, value: JSON.parse(r.value), source: r.source, sourceRef: r.source_ref,
    device: r.device, note: r.note, createdAt: r.created_at, updatedAt: r.updated_at,
  })

  /**
   * Saves one checked reading. The same id, or the same source and source id, is the same reading: sent again it is
   * not added twice, and a deleted one is not brought back. Answers [row, created].
   */
  function save(userId, m, now) {
    const again = (m.id && q.byId.get(m.id)) || (m.sourceRef && q.bySource.get(userId, m.source, m.sourceRef))
    if (again) {
      if (again.user_id !== userId) throw new HttpError(409, 'id-taken', 'that id belongs to another reading')
      return [again, false]
    }
    const id = m.id ?? crypto.randomUUID()
    q.insert.run(id, userId, m.type, m.at, m.tz, JSON.stringify(m.value), m.source, m.sourceRef, m.device, m.note, now, now)
    return [q.byId.get(id), true]
  }

  /** Checked readings saved in one transaction: [rows, created]. For the routes and for what links bring in. */
  function saveMany(userId, list, now = Date.now()) {
    return db.tx(() => list.map(m => save(userId, m, now)))
  }

  const routes = {
    // ?type=weight&from=<ms>&to=<ms>&before=<ms>&limit=<n>: newest first
    'GET /api/v1/measurements': async (req, res, _p, url) => {
      const user = auth.requireUser(req)
      const type = url.searchParams.get('type')
      if (type && !isType(type)) throw new HttpError(400, 'invalid', `type must be one of ${TYPES.join(', ')}`)
      const num = k => (url.searchParams.has(k) ? Number(url.searchParams.get(k)) : null)
      const [from, to, before] = [num('from'), num('to'), num('before')]
      const limit = Math.min(1000, Math.max(1, num('limit') ?? 200))
      if ([from, to, before].some(v => v !== null && !Number.isFinite(v))) throw new HttpError(400, 'invalid', 'from, to and before are epoch milliseconds')
      const rows = db.prepare(`SELECT * FROM measurements WHERE user_id = ? AND deleted_at IS NULL
          ${type ? 'AND type = ?' : ''} ${from !== null ? 'AND at >= ?' : ''} ${to !== null ? 'AND at <= ?' : ''} ${before !== null ? 'AND at < ?' : ''}
          ORDER BY at DESC LIMIT ?`)
        .all(user.id, ...[type, from, to, before].filter(v => v !== null), limit + 1)
      json(res, 200, { measurements: rows.slice(0, limit).map(view), more: rows.length > limit })
    },

    // One reading, or { measurements: [...] } (a phone's queue, a scale's memory): up to 500 at once
    'POST /api/v1/measurements': async (req, res) => {
      const user = auth.requireUser(req)
      const body = await readJson(req, 1024 * 1024)
      const batch = Array.isArray(body.measurements)
      const list = batch ? body.measurements : [body]
      if (!list.length || list.length > MAX_BATCH) throw new HttpError(400, 'invalid', `from 1 to ${MAX_BATCH} measurements`)
      const now = Date.now()
      const checked = list.map((b, i) => {
        const r = checkMeasurement(b, now)
        if (!r.ok) throw new HttpError(400, 'invalid', batch ? `measurement ${i}: ${r.problem}` : r.problem, { field: r.field, ...(batch ? { index: i } : {}) })
        return r.m
      })
      const out = saveMany(user.id, checked, now)
      const created = out.filter(([, c]) => c).length
      if (!batch) return json(res, out[0][1] ? 201 : 200, view(out[0][0]))
      json(res, created ? 201 : 200, { measurements: out.map(([r]) => view(r)), created, existing: out.length - created })
    },

    'GET /api/v1/measurements/:id': async (req, res, { id }) => {
      const user = auth.requireUser(req)
      const r = q.mine.get(id, user.id)
      if (!r) throw new HttpError(404, 'not-found', 'no such reading')
      json(res, 200, view(r))
    },

    // Fix a reading by hand: its time, its value, its note
    'PATCH /api/v1/measurements/:id': async (req, res, { id }) => {
      const user = auth.requireUser(req)
      const r = q.mine.get(id, user.id)
      if (!r) throw new HttpError(404, 'not-found', 'no such reading')
      const body = await readJson(req)
      const next = checkMeasurement({
        type: r.type, at: body.at ?? r.at, tz: body.tz !== undefined ? body.tz : r.tz,
        value: body.value ?? JSON.parse(r.value), note: body.note ?? r.note,
      })
      if (!next.ok) throw new HttpError(400, 'invalid', next.problem, { field: next.field })
      q.update.run(next.m.at, next.m.tz, JSON.stringify(next.m.value), next.m.note, Date.now(), r.id)
      json(res, 200, view(q.byId.get(r.id)))
    },

    'DELETE /api/v1/measurements/:id': async (req, res, { id }) => {
      const user = auth.requireUser(req)
      const now = Date.now()
      if (!q.remove.run(now, now, id, user.id).changes) throw new HttpError(404, 'not-found', 'no such reading')
      json(res, 204)
    },

    // Several at once: { ids } (up to 5000), or { type?, from, to } (every reading in the range). Answers the ids
    // deleted, for an undo (POST /api/v1/measurements/restore)
    'POST /api/v1/measurements/delete': async (req, res) => {
      const user = auth.requireUser(req)
      const body = await readJson(req, 512 * 1024)
      let ids
      if (Array.isArray(body.ids)) {
        if (!body.ids.length || body.ids.length > 5000 || body.ids.some(x => typeof x !== 'string')) throw new HttpError(400, 'invalid', 'from 1 to 5000 ids')
        ids = [...new Set(body.ids)]
      } else {
        const { type = null, from, to } = body
        if (type !== null && !isType(type)) throw new HttpError(400, 'invalid', `type must be one of ${TYPES.join(', ')}`)
        if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) throw new HttpError(400, 'invalid', 'from and to are epoch milliseconds, from before to')
        ids = q.inRange.all(user.id, type, type, from, to).map(r => r.id)
      }
      const now = Date.now()
      const deleted = db.tx(() => ids.filter(id => q.removeOne.run(now, now, id, user.id).changes))
      json(res, 200, { deleted })
    },

    // { ids }: deleted readings back (the undo of a deletion)
    'POST /api/v1/measurements/restore': async (req, res) => {
      const user = auth.requireUser(req)
      const body = await readJson(req, 512 * 1024)
      if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 5000) throw new HttpError(400, 'invalid', 'from 1 to 5000 ids')
      const now = Date.now()
      const restored = db.tx(() => body.ids.filter(id => typeof id === 'string' && q.restoreOne.run(now, id, user.id).changes)).length
      json(res, 200, { restored })
    },

    // The Today screen: latest readings, weight trend, blood-pressure category and week (core/summary.ts)
    'GET /api/v1/summary': async (req, res) => {
      const user = auth.requireUser(req)
      const now = Date.now()
      const rows = q.since.all(user.id, now - 90 * DAY).map(view)
      json(res, 200, summarise(rows, profile.fields(user.id), now))
    },
  }
  return { routes, saveMany, view }
}
