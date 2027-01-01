// What a band measures (docs/DATA_MODEL.md#curves, #sleeps): its curves through the day and its nights. The phone app reads
// the band and sends them already in openHealth's terms (core/bands/): nothing here knows which band it was. The rules,
// core/curves.ts and core/sleep.ts, are shared with the phone's standalone mode.

import crypto from 'node:crypto'
import { HttpError, json, readJson } from './http.js'
import { bestCurves, byDay, checkCurve, curveKey, curveStats, mergeDay } from '../core/curves.ts'
import { checkOwn, checkSleep, dayBefore, evidenceOf, nights, sleepDecision } from '../core/sleep.ts'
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
    dropCurves: db.prepare('DELETE FROM curves WHERE user_id = ? AND device = ? AND updated_at <= ? RETURNING metric, day, device'),
    sleepById: db.prepare('SELECT * FROM sleeps WHERE id = ?'),
    overlapping: db.prepare('SELECT * FROM sleeps WHERE user_id = ? AND device = ? AND start_at < ? AND end_at > ?'),
    putSleep: db.prepare(`INSERT INTO sleeps (id, user_id, day, start_at, end_at, tz, stages, device, own_start, own_end, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    updateSleep: db.prepare('UPDATE sleeps SET day = ?, start_at = ?, end_at = ?, tz = ?, stages = ?, updated_at = ? WHERE id = ?'),
    ownTimes: db.prepare('UPDATE sleeps SET own_start = ?, own_end = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    dropSleep: db.prepare('DELETE FROM sleeps WHERE id = ?'),
    dropSleeps: db.prepare('DELETE FROM sleeps WHERE user_id = ? AND device = ? AND updated_at <= ? RETURNING id'),
    // What went for good: other devices are told (api/sync.js), and do not bring it back
    markDropped: db.prepare('INSERT INTO dropped (user_id, kind, key, at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, kind, key) DO UPDATE SET at = excluded.at'),
    isDropped: db.prepare('SELECT 1 FROM dropped WHERE user_id = ? AND kind = ? AND key = ?'),
    undrop: db.prepare('DELETE FROM dropped WHERE user_id = ? AND kind = ? AND key = ?'),
    sleeps: db.prepare('SELECT * FROM sleeps WHERE user_id = ? AND deleted_at IS NULL AND day BETWEEN ? AND ? ORDER BY start_at'),
    lastSleep: db.prepare('SELECT MAX(day) AS day FROM sleeps WHERE user_id = ? AND deleted_at IS NULL'),
    evidence: db.prepare("SELECT metric, device, points, updated_at FROM curves WHERE user_id = ? AND metric IN ('hr', 'awake') AND day BETWEEN ? AND ?"),
    remove: db.prepare('UPDATE sleeps SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    restore: db.prepare('UPDATE sleeps SET deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL'),
  }

  const curveView = r => ({ metric: r.metric, day: r.day, device: r.device, tz: r.tz, n: r.n, min: r.min, max: r.max, avg: r.avg, sum: r.sum, updatedAt: r.updated_at })
  const withPoints = (userId, c) => ({ ...c, points: JSON.parse(q.curve.get(userId, c.metric, c.day, c.device).points) })
  const sleepView = r => ({
    id: r.id, day: r.day, start: r.start_at, end: r.end_at, tz: r.tz, stages: JSON.parse(r.stages), device: r.device,
    own: r.own_start === null ? null : { start: r.own_start, end: r.own_end }, createdAt: r.created_at, updatedAt: r.updated_at,
  })
  // The pulse and the app's open minutes of those days and the one before, by which the nights' ends are corrected
  const evidence = (userId, from, to) => evidenceOf(q.evidence.all(userId, dayBefore(from), to).map(r => ({ metric: r.metric, device: r.device, points: JSON.parse(r.points), updatedAt: r.updated_at })))
  const nightsOf = (userId, from, to) => nights(q.sleeps.all(userId, from, to).map(sleepView), evidence(userId, from, to))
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

  /** One checked sleep (core/sleep.ts sleepDecision). Answers ['created' | 'updated' | 'existing', the id it has here, or null]. */
  function saveSleep(userId, s, now) {
    if (s.id) {
      const same = q.sleepById.get(s.id)
      if (same) {
        if (same.user_id !== userId) throw new HttpError(409, 'id-taken', 'that id belongs to another sleep')
        return ['existing', s.id]
      }
      // It went into another one, or with its band: the device that still has it does not bring it back
      if (q.isDropped.get(userId, 'sleeps', s.id)) return ['existing', null]
    }
    const d = sleepDecision(s, q.overlapping.all(userId, s.device, s.end, s.start).map(r => ({ id: r.id, start: r.start_at, end: r.end_at, deletedAt: r.deleted_at })))
    if (d.action === 'skip') return ['existing', d.id]
    if (d.action === 'insert') {
      const id = s.id ?? crypto.randomUUID()
      q.putSleep.run(id, userId, s.day, s.start, s.end, s.tz, JSON.stringify(s.stages), s.device, s.own?.start ?? null, s.own?.end ?? null, now, now)
      return ['created', id]
    }
    for (const id of d.drop) { q.dropSleep.run(id); q.markDropped.run(userId, 'sleeps', id, now) }
    const r = q.sleepById.get(d.id)
    if (!d.drop.length && r.start_at === s.start && r.end_at === s.end && r.stages === JSON.stringify(s.stages)) return ['existing', d.id]
    q.updateSleep.run(s.day, s.start, s.end, s.tz, JSON.stringify(s.stages), now, d.id)
    return ['updated', d.id]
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
            if (!old) q.undrop.run(user.id, 'curves', curveKey({ metric: c.metric, day, device: c.device }))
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

    // { sleeps: [{ start, end, tz, device, stages: [[minutes, stage], …] }] }: the same night again replaces itself. Answers,
    // beside the counts, the id each one has here, in order: its own, the one it went into, or null when it is not taken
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
      const count = what => out.filter(([x]) => x === what).length
      json(res, count('created') ? 201 : 200, { created: count('created'), updated: count('updated'), existing: count('existing'), ids: out.map(([, id]) => id) })
    },

    // ?from=YYYY-MM-DD&to=YYYY-MM-DD: the days (the one woken up in) with their sleeps, oldest first, from the device worn.
    // all=1: every sleep of every device, as { sleeps } (to copy them)
    'GET /api/v1/sleeps': async (req, res, _p, url) => {
      const user = auth.requireUser(req)
      const [from, to] = range(url)
      json(res, 200, url.searchParams.get('all') === '1' ? { sleeps: q.sleeps.all(user.id, from, to).map(sleepView) } : { nights: nightsOf(user.id, from, to) })
    },

    'POST /api/v1/sleeps/delete': async (req, res) => {
      const user = auth.requireUser(req)
      const list = ids(await readJson(req))
      const now = Date.now()
      json(res, 200, { deleted: db.tx(() => list.filter(id => q.remove.run(now, now, id, user.id).changes)) })
    },

    // { ids, own: { start, end } | null }: when the person says they fell asleep and woke up, on every stretch of a night
    // (a ShownSleep's parts); null, as the band and the pulse say again
    'POST /api/v1/sleeps/times': async (req, res) => {
      const user = auth.requireUser(req)
      const body = await readJson(req)
      const list = ids(body)
      const own = checkOwn(body.own)
      if (!own.ok) throw new HttpError(400, 'invalid', own.problem)
      const now = Date.now()
      json(res, 200, { changed: db.tx(() => list.filter(id => q.ownTimes.run(own.own?.start ?? null, own.own?.end ?? null, now, id, user.id).changes)).length })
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
      const night = day ? nightsOf(user.id, day, day).at(-1) ?? null : null
      const curves = bestCurves(q.lastDays.all(user.id).map(curveView)).map(c => withPoints(user.id, c))
      json(res, 200, vitals(night, curves))
    },

    // { device, before? }: everything a band gave, for good (forgetting it, with its data). With before (ms), as it was done
    // then: a phone says it when the server is back, and what was saved since (the band read anew, by any phone) stays
    'POST /api/v1/bands/delete': async (req, res) => {
      const user = auth.requireUser(req)
      const { device, before } = await readJson(req)
      if (typeof device !== 'string' || !device) throw new HttpError(400, 'invalid', 'device is the name of a band')
      if (before !== undefined && !Number.isFinite(before)) throw new HttpError(400, 'invalid', 'before is a time in milliseconds', { field: 'before' })
      const at = Math.min(before ?? Infinity, Date.now())
      json(res, 200, db.tx(() => {
        const curves = q.dropCurves.all(user.id, device, before === undefined ? Number.MAX_SAFE_INTEGER : at)
        const sleeps = q.dropSleeps.all(user.id, device, before === undefined ? Number.MAX_SAFE_INTEGER : at)
        for (const c of curves) q.markDropped.run(user.id, 'curves', curveKey(c), at)
        for (const x of sleeps) q.markDropped.run(user.id, 'sleeps', x.id, at)
        return { curves: curves.length, sleeps: sleeps.length }
      }))
    },
  }
  return { routes, curveView, sleepView }
}
