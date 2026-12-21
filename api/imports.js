// Imports from other apps' exports (Zepp Life first). A weigh-in that is already here from another way in (Health
// Connect, the scale) is not added again: one within 3 minutes and 0.25 kg of it is the same, and gets the
// composition it lacks. docs/DATA_MODEL.md#imports

import crypto from 'node:crypto'
import { HttpError, json, readJson } from './http.js'
import { parseZeppBody } from '../core/zepp.ts'
import { checkMeasurement, validZone } from '../core/measurements.ts'

const NEAR_MS = 3 * 60_000
const NEAR_KG = 0.25
const COMPOSITION = ['fatPct', 'muscleKg', 'waterPct', 'boneKg', 'visceralFat', 'bmrKcal']

export function createImports({ db, auth }) {
  const q = {
    bySource: db.prepare('SELECT id FROM measurements WHERE user_id = ? AND source = ? AND source_ref = ?'),
    near: db.prepare(`SELECT id, at, value FROM measurements WHERE user_id = ? AND type = 'weight' AND deleted_at IS NULL
      AND at BETWEEN ? AND ? ORDER BY abs(at - ?) LIMIT 5`),
    insert: db.prepare(`INSERT INTO measurements (id, user_id, type, at, tz, value, source, source_ref, device, note, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`),
    setValue: db.prepare('UPDATE measurements SET value = ?, updated_at = ? WHERE id = ?'),
    height: db.prepare('SELECT height_cm FROM profiles WHERE user_id = ?'),
  }

  /** Weigh-ins in, each once: { created, merged, skipped }. */
  function importWeighIns(userId, list, now = Date.now()) {
    let created = 0, merged = 0, skipped = 0
    db.tx(() => {
      for (const raw of list) {
        const r = checkMeasurement(raw, now)
        if (!r.ok) { skipped++; continue }
        const m = r.m
        if (q.bySource.get(userId, m.source, m.sourceRef)) { skipped++; continue }
        const same = q.near.all(userId, m.at - NEAR_MS, m.at + NEAR_MS, m.at).find(x => Math.abs(JSON.parse(x.value).kg - m.value.kg) <= NEAR_KG)
        if (same) {
          const v = JSON.parse(same.value)
          const add = Object.fromEntries(COMPOSITION.filter(k => v[k] === undefined && m.value[k] !== undefined).map(k => [k, m.value[k]]))
          if (Object.keys(add).length) { q.setValue.run(JSON.stringify({ ...v, ...add }), now, same.id); merged++ } else skipped++
          continue
        }
        q.insert.run(crypto.randomUUID(), userId, 'weight', m.at, m.tz, JSON.stringify(m.value), m.source, m.sourceRef, m.device, now, now)
        created++
      }
    })
    return { created, merged, skipped }
  }

  function zepp(userId, csv, tz) {
    let list
    // The export has every profile of the Zepp account: the person's rows by their height
    try { list = parseZeppBody(csv, tz, q.height.get(userId)?.height_cm ?? null) } catch { throw new HttpError(400, 'not-zepp', 'that is not the BODY file of a Zepp Life export') }
    return { found: list.length, ...importWeighIns(userId, list) }
  }

  const routes = {
    // { csv, tz }: BODY/BODY_<n>.csv of Zepp Life's export (Profile → Settings → Export data)
    'POST /api/v1/import/zepp': async (req, res) => {
      const user = auth.requireUser(req)
      const body = await readJson(req, 8 * 1024 * 1024)
      if (typeof body.csv !== 'string') throw new HttpError(400, 'not-zepp', 'send the file as csv')
      const tz = typeof body.tz === 'string' && validZone(body.tz) ? body.tz : 'UTC'
      json(res, 200, zepp(user.id, body.csv, tz))
    },
  }
  return { routes, importWeighIns, zepp }
}
