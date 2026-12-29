// The person's profile: units, date of birth, sex, height and goal weight (what BMI, body composition and the energy
// formulas need). The checks are core/profile.ts, shared with the phone's standalone mode.

import { HttpError, json, readJson } from './http.js'
import { checkProfilePatch, COMPOSITION_FIELDS, profileView } from '../core/profile.ts'
import { withComposition } from '../core/composition.ts'

const COLUMNS = { units: 'units', birthDate: 'birth_date', sex: 'sex', heightCm: 'height_cm', goalWeightKg: 'goal_weight_kg', compositionMethod: 'composition_method', activityLevel: 'activity_level', todayCards: 'today_cards', activityGoals: 'activity_goals' }

/** A profiles row as core/profile.ts's fields. */
export function fieldsOf(row) {
  if (!row) return null
  return {
    units: row.units, birthDate: row.birth_date, sex: row.sex, heightCm: row.height_cm, goalWeightKg: row.goal_weight_kg,
    compositionMethod: row.composition_method ?? 'xiaomi', activityLevel: row.activity_level ?? null,
    todayCards: row.today_cards ? JSON.parse(row.today_cards) : null, activityGoals: row.activity_goals ? JSON.parse(row.activity_goals) : null, updatedAt: row.updated_at,
  }
}

export function createProfile({ db, auth }) {
  const get = db.prepare('SELECT * FROM profiles WHERE user_id = ?')
  const withImpedance = db.prepare(`SELECT id, at, value FROM measurements WHERE user_id = ? AND type = 'weight'
    AND json_extract(value, '$.impedance') IS NOT NULL`)
  const setValue = db.prepare('UPDATE measurements SET value = ?, updated_at = ? WHERE id = ?')

  /** Every weigh-in with an impedance worked out again by the profile as it is now (the method, the age, the height). */
  function recompute(userId) {
    const p = fields(userId)
    const now = Date.now()
    let n = 0
    db.tx(() => {
      for (const r of withImpedance.all(userId)) {
        const before = JSON.parse(r.value)
        const after = withComposition(before, p, r.at)
        if (JSON.stringify(after) !== JSON.stringify(before)) { setValue.run(JSON.stringify(after), now, r.id); n++ }
      }
    })
    return n
  }

  const fields = userId => {
    const row = get.get(userId)
    if (!row) throw new HttpError(404, 'not-found', 'no profile')
    return fieldsOf(row)
  }

  const routes = {
    'GET /api/v1/profile': async (req, res) => {
      json(res, 200, profileView(fields(auth.requireUser(req).id)))
    },

    'PUT /api/v1/profile': async (req, res) => {
      const user = auth.requireUser(req)
      const r = checkProfilePatch(await readJson(req))
      if (!r.ok) throw new HttpError(400, 'invalid', r.problem, { field: r.field })
      const sets = []
      const vals = []
      for (const [key, v] of Object.entries(r.patch)) {
        sets.push(`${COLUMNS[key]} = ?`)
        vals.push(typeof v === 'object' && v !== null ? JSON.stringify(v) : v)
      }
      sets.push('updated_at = ?')
      vals.push(Date.now())
      db.prepare(`UPDATE profiles SET ${sets.join(', ')} WHERE user_id = ?`).run(...vals, user.id)
      // A new method, or what its formulas need: the weigh-ins with an impedance follow
      const recomputed = COMPOSITION_FIELDS.some(k => k in r.patch) ? recompute(user.id) : 0
      json(res, 200, { ...profileView(fields(user.id)), recomputed })
    },
  }
  return { routes, fields, recompute }
}
