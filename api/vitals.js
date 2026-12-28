// What a band measures (docs/DATA_MODEL.md#curves, #sleeps): its curves through the day and its nights. The phone app reads
// the band and sends them already in openHealth's terms (core/bands/): nothing here knows which band it was. The rules,
// core/curves.ts and core/sleep.ts, are shared with the phone's standalone mode.

import crypto from 'node:crypto'
import { HttpError, json, readJson } from './http.js'
import { bestCurves, byDay, checkCurve, curveStats, mergeDay } from '../core/curves.ts'
import { checkSleep, nights, sleepDecision } from '../core/sleep.ts'
import { vitals } from '../core/vitals.ts'

const MAX_CURVES = 100
const MAX_SLEEPS = 500

export function createVitals({ db, auth }) {
  const STATS = 'metric, day, device, tz, n, min, max, avg, sum, updated_at'
  const q = {
    curve: db.prepare('SELECT * FROM curves WHERE user_id = ? AND metric = ? AND day = ? AND device = ?'),
    putCurve: db.prepare(`INSERT INTO curves (user_id, metric, day, device, tz, points, n, min, max, avg, sum, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, metric, day, device) DO UPDATE SET tz = excluded.tz, points = excluded.points, n = excluded.n, min = excluded.min,
      max = excluded.max, avg = excluded.avg, sum = excluded.sum, updated_at = excluded.updated_at`),
    curves: db.prepare(`SELECT ${STATS} FROM curves WHERE user_id = ? AND (? IS NULL OR metric = ?) AND day BETWEEN ? AND ? ORDER BY day, metric, device`),
    lastDays: db.prepare(`SELECT ${STATS} FROM curves c WHERE user_id = ? AND day = (SELECT MAX(day) FROM curves WHERE user_id = c.user_id AND metric = c.metric)`),
    dropCurves: db.prepare('DELETE FROM curves WHERE user_id = ? AND device = ?'),
    sleepById: db.prepare('SELECT * FROM sleeps WHERE id = ?'),
    overlapping: db.prepare('SELECT * FROM sleeps WHERE user_id = ? AND device = ? AND start_at < ? AND end_at > ?'),
    putSleep: db.prepare(`INSERT INTO sleeps (id, user_id, day, start_at, end_at, tz, stages, device, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    updateSleep: db.prepare('UPDATE sleeps SET day = ?, start_at = ?, end_at = ?, tz = ?, stages = ?, updated_at = ? WHERE id = ?'),
    dropSleep: db.prepare('DELETE FROM sleeps WHERE id = ?'),
    dropSleeps: db.prepare('DELETE FROM sleeps WHERE user_id = ? AND device = ?'),
    sleeps: db.prepare('SELECT * FROM sleeps WHERE user_id = ? AND deleted_at IS NULL AND day BETWEEN ? AND ? ORDER BY start_at'),
    lastSleep: db.prepare('SELECT MAX(day) AS day FROM sleeps WHERE user_id = ? AND deleted_at IS NULL'),
    remove: db.prepare('UPDATE sleeps SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    restore: db.prepare('UPDATE sleeps SET deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL'),
  }

  const curveView = r => ({ metric: r.metric, day: r.day, device: r.device, tz: r.tz, n: r.n, min: r.min, max: r.max, avg: r.avg, sum: r.sum, updatedAt: r.updated_at })
  const withPoints = (userId, c) => ({ ...c, points: JSON.parse(q.curve.get(userId, c.metric, c.day, c.device).points) })
  const sleepView = r => ({
    id: r.id, day: r.day, start: r.start_at, end: r.end_at, tz: r.tz, stages: JSON.parse(r.stages), device: r.device, createdAt: r.created_at, updatedAt: r.updated_at,
  })
  const ids = body => {
    if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 1000 || body.ids.some(x => typeof x !== 'string')) throw new HttpError(400, 'invalid', 'from 1 to 1000 ids')
    return [...new Set(body.ids)]
  }
  const range = url => {
    const from = url.searchParams.get('from') ?? '1990-01-01'
    const to = url.searchParams.get('to') ?? '9999-12-31'
    if (![from, to].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d))) throw new HttpError(400, 'invalid', 'from and to are YYYY-MM-DD')
    return [from, to]
  }

  /** One checked sleep (core/sleep.ts sleepDecision). Answers 'created', 'updated' or 'existing'. */
  function saveSleep(userId, s, now) {
    if (s.id) {
      const same = q.sleepById.get(s.id)
      if (same) {
        if (same.user_id !== userId) throw new HttpError(409, 'id-taken', 'that id belongs to another sleep')
        return 'existing'
      }
    }
    const d = sleepDecision(s, q.overlapping.all(userId, s.device, s.end, s.start).map(r => ({ id: r.id, start: r.start_at, end: r.end_at, deletedAt: r.deleted_at })))
    if (d.action === 'skip') return 'existing'
    if (d.action === 'insert') {
      q.putSleep.run(s.id ?? crypto.randomUUID(), userId, s.day, s.start, s.end, s.tz, JSON.stringify(s.stages), s.device, now, now)
      return 'created'
    }
    for (const id of d.drop) q.dropSleep.run(id)
    const r = q.sleepById.get(d.id)
    if (!d.drop.length && r.start_at === s.start && r.end_at === s.end && r.stages === JSON.stringify(s.stages)) return 'existing'
    q.updateSleep.run(s.day, s.start, s.end, s.tz, JSON.stringify(s.stages), now, d.id)
    return 'updated'
  }

  const routes = {
    // { curves: [{ device, metric, tz, points: [[minute since the epoch, value], …] }] }: laid over what there was, day by
    // day. Sent again, nothing changes
    'PUT /api/v1/curves': async (req, res) => {
      const user = auth.requireUser(req)
      const body = await readJson(req, 4 * 1024 * 1024)
      if (!Array.isArray(body.curves) || body.curves.length > MAX_CURVES) throw new HttpError(400, 'invalid', `up to ${MAX_CURVES} curves`)
      const now = Date.now()
      const list = body.curves.map((b, i) => {
        const r = checkCurve(b, now)
        if (!r.ok) throw new HttpError(400, 'invalid', `curve ${i}: ${r.problem}`, { index: i })
        return r.c
      })
      let days = 0
      db.tx(() => {
        for (const c of list) {
          for (const [day, points] of byDay(c.points, c.tz)) {
            const old = q.curve.get(user.id, c.metric, day, c.device)
            const m = mergeDay(old ? { tz: old.tz, points: JSON.parse(old.points) } : null, { tz: c.tz, points })
            const text = JSON.stringify(m.points)
            if (old?.points === text) continue
            const s = curveStats(m.points)
            q.putCurve.run(user.id, c.metric, day, c.device, m.tz, text, s.n, s.min, s.max, s.avg, s.sum, now)
            days++
          }
        }
      })
      json(res, 200, { changed: days })
    },

    // ?metric=hr&from=YYYY-MM-DD&to=YYYY-MM-DD&points=0&all=1: a curve per metric and day, from the device worn that day;
    // points=0 leaves only their numbers; all=1 answers every device's (to copy them)
    'GET /api/v1/curves': async (req, res, _p, url) => {
      const user = auth.requireUser(req)
      const [from, to] = range(url)
      const metric = url.searchParams.get('metric')
      const rows = q.curves.all(user.id, metric, metric, from, to).map(curveView)
      const curves = url.searchParams.get('all') === '1' ? rows : bestCurves(rows)
      json(res, 200, { curves: url.searchParams.get('points') === '0' ? curves : curves.map(c => withPoints(user.id, c)) })
    },

    // { sleeps: [{ start, end, tz, device, stages: [[minutes, stage], …] }] }: the same night again replaces itself
    'POST /api/v1/sleeps': async (req, res) => {
      const user = auth.requireUser(req)
      const body = await readJson(req, 2 * 1024 * 1024)
      if (!Array.isArray(body.sleeps) || body.sleeps.length > MAX_SLEEPS) throw new HttpError(400, 'invalid', `up to ${MAX_SLEEPS} sleeps`)
      const now = Date.now()
      const list = body.sleeps.map((b, i) => {
        const r = checkSleep(b, now)
        if (!r.ok) throw new HttpError(400, 'invalid', `sleep ${i}: ${r.problem}`, { index: i })
        return r.s
      })
      const out = db.tx(() => list.map(s => saveSleep(user.id, s, now)))
      const count = what => out.filter(x => x === what).length
      json(res, count('created') ? 201 : 200, { created: count('created'), updated: count('updated'), existing: count('existing') })
    },

    // ?from=YYYY-MM-DD&to=YYYY-MM-DD: the days (the one woken up in) with their sleeps, oldest first, from the device worn.
    // all=1: every sleep of every device, as { sleeps } (to copy them)
    'GET /api/v1/sleeps': async (req, res, _p, url) => {
      const user = auth.requireUser(req)
      const list = q.sleeps.all(user.id, ...range(url)).map(sleepView)
      json(res, 200, url.searchParams.get('all') === '1' ? { sleeps: list } : { nights: nights(list) })
    },

    'POST /api/v1/sleeps/delete': async (req, res) => {
      const user = auth.requireUser(req)
      const list = ids(await readJson(req))
      const now = Date.now()
      json(res, 200, { deleted: db.tx(() => list.filter(id => q.remove.run(now, now, id, user.id).changes)) })
    },

    'POST /api/v1/sleeps/restore': async (req, res) => {
      const user = auth.requireUser(req)
      const list = ids(await readJson(req))
      const now = Date.now()
      json(res, 200, { restored: db.tx(() => list.filter(id => q.restore.run(now, id, user.id).changes)).length })
    },

    // The last night and each metric's last day (core/vitals.ts), for Today and Health
    'GET /api/v1/vitals': async (req, res) => {
      const user = auth.requireUser(req)
      const { day } = q.lastSleep.get(user.id)
      const night = day ? nights(q.sleeps.all(user.id, day, day).map(sleepView))[0] : null
      const curves = bestCurves(q.lastDays.all(user.id).map(curveView)).map(c => withPoints(user.id, c))
      json(res, 200, vitals(night, curves))
    },

    // { device }: everything a band gave, for good (forgetting it, with its data)
    'POST /api/v1/bands/delete': async (req, res) => {
      const user = auth.requireUser(req)
      const { device } = await readJson(req)
      if (typeof device !== 'string' || !device) throw new HttpError(400, 'invalid', 'device is the name of a band')
      json(res, 200, db.tx(() => ({ curves: Number(q.dropCurves.run(user.id, device).changes), sleeps: Number(q.dropSleeps.run(user.id, device).changes) })))
    },
  }
  return { routes }
}
