// ECG strips (docs/HEALTH.md#ecg): sent by the phone app (from openHealth's ESP32 device or a Polar H10), analysed here
// with core/ecg.ts as they arrive. What each says goes in ecg_strips; its samples, compressed, in
// data/ecg/<user>/<id>.i16.gz (int16 little-endian), so the table stays small.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { HttpError, json, readJson } from './http.js'
import { analyseEcg, checkEcg, encodeSamples } from '../core/ecg.ts'

export function createEcg({ db, auth, config }) {
  const q = {
    list: db.prepare('SELECT * FROM ecg_strips WHERE user_id = ? AND deleted_at IS NULL ORDER BY start_at DESC LIMIT ?'),
    byId: db.prepare('SELECT * FROM ecg_strips WHERE id = ?'),
    mine: db.prepare('SELECT * FROM ecg_strips WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    insert: db.prepare(`INSERT INTO ecg_strips (id, user_id, start_at, duration_ms, hz, unit_uv, lead, source, device, note, lead_off, summary,
      created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    note: db.prepare('UPDATE ecg_strips SET note = ?, updated_at = ? WHERE id = ?'),
    remove: db.prepare('UPDATE ecg_strips SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    restore: db.prepare('UPDATE ecg_strips SET deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL'),
  }
  const file = (userId, id) => path.join(config.dataDir, 'ecg', userId, `${id}.i16.gz`)
  /** A strip without its samples (the list); with them when [samples] (base64, as they were sent). */
  const view = (r, samples = null) => ({
    id: r.id, start: r.start_at, durationMs: r.duration_ms, hz: r.hz, unitUv: r.unit_uv, lead: r.lead, source: r.source, device: r.device,
    note: r.note, leadOff: r.lead_off, summary: JSON.parse(r.summary), createdAt: r.created_at, updatedAt: r.updated_at,
    ...(samples !== null ? { samples } : {}),
  })
  const readSamples = r => {
    const buf = zlib.gunzipSync(fs.readFileSync(file(r.user_id, r.id)))
    return encodeSamples(new Int16Array(buf.buffer, buf.byteOffset, buf.length >> 1))
  }
  const ids = body => {
    if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 1000 || body.ids.some(x => typeof x !== 'string')) throw new HttpError(400, 'invalid', 'from 1 to 1000 ids')
    return [...new Set(body.ids)]
  }

  const routes = {
    // ?limit=<n>: newest first, without the samples
    'GET /api/v1/ecg': async (req, res, _p, url) => {
      const user = auth.requireUser(req)
      const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit')) || 200))
      json(res, 200, { strips: q.list.all(user.id, limit).map(r => view(r)) })
    },

    // A strip: { start, hz, unitUv, lead, source, device, leadOff, samples: base64 int16 }. Up to 10 minutes. The same id
    // again is the same strip
    'POST /api/v1/ecg': async (req, res) => {
      const user = auth.requireUser(req)
      const c = checkEcg(await readJson(req, 2 * 1024 * 1024))
      if (!c.ok) throw new HttpError(400, 'invalid', c.problem, { field: c.field })
      const e = c.e
      if (e.id) {
        const same = q.byId.get(e.id)
        if (same) {
          if (same.user_id !== user.id) throw new HttpError(409, 'id-taken', 'that id belongs to another strip')
          return json(res, 200, view(same))
        }
      }
      const id = e.id ?? crypto.randomUUID()
      const summary = analyseEcg(e.samples, e.hz, e.unitUv, e.leadOff)
      const to = file(user.id, id)
      fs.mkdirSync(path.dirname(to), { recursive: true })
      fs.writeFileSync(to, zlib.gzipSync(Buffer.from(e.samples.buffer, e.samples.byteOffset, e.samples.byteLength)))
      const now = Date.now()
      q.insert.run(id, user.id, e.start, Math.round(e.samples.length * 1000 / e.hz), e.hz, e.unitUv, e.lead, e.source, e.device, e.note,
        e.leadOff, JSON.stringify(summary), now, now)
      json(res, 201, view(q.byId.get(id)))
    },

    'GET /api/v1/ecg/:id': async (req, res, { id }) => {
      const user = auth.requireUser(req)
      const r = q.mine.get(id, user.id)
      if (!r) throw new HttpError(404, 'not-found', 'no such strip')
      let samples
      try { samples = readSamples(r) } catch { throw new HttpError(500, 'samples-missing', 'the strip has lost its samples') }
      json(res, 200, view(r, samples))
    },

    // { note }: the only thing that changes in a strip
    'PATCH /api/v1/ecg/:id': async (req, res, { id }) => {
      const user = auth.requireUser(req)
      const r = q.mine.get(id, user.id)
      if (!r) throw new HttpError(404, 'not-found', 'no such strip')
      const body = await readJson(req)
      q.note.run(String(body.note ?? '').trim().slice(0, 500), Date.now(), id)
      json(res, 200, view(q.byId.get(id)))
    },

    'POST /api/v1/ecg/delete': async (req, res) => {
      const user = auth.requireUser(req)
      const list = ids(await readJson(req))
      const now = Date.now()
      json(res, 200, { deleted: db.tx(() => list.filter(id => q.remove.run(now, now, id, user.id).changes)) })
    },

    'POST /api/v1/ecg/restore': async (req, res) => {
      const user = auth.requireUser(req)
      const list = ids(await readJson(req))
      const now = Date.now()
      json(res, 200, { restored: db.tx(() => list.filter(id => q.restore.run(now, id, user.id).changes)).length })
    },
  }
  return { routes, view }
}
