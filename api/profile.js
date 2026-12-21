// The person's profile: units, date of birth, sex, height and goal weight (what BMI, body composition and the energy
// formulas need). The checks are core/profile.ts, shared with the phone's standalone mode.

import { HttpError, json, readJson } from './http.js'
import { checkProfilePatch, profileView } from '../core/profile.ts'

const COLUMNS = { units: 'units', birthDate: 'birth_date', sex: 'sex', heightCm: 'height_cm', goalWeightKg: 'goal_weight_kg' }

/** A profiles row as core/profile.ts's fields. */
export function fieldsOf(row) {
  if (!row) return null
  return {
    units: row.units, birthDate: row.birth_date, sex: row.sex, heightCm: row.height_cm, goalWeightKg: row.goal_weight_kg,
    updatedAt: row.updated_at,
  }
}

export function createProfile({ db, auth }) {
  const get = db.prepare('SELECT * FROM profiles WHERE user_id = ?')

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
        vals.push(v)
      }
      sets.push('updated_at = ?')
      vals.push(Date.now())
      db.prepare(`UPDATE profiles SET ${sets.join(', ')} WHERE user_id = ?`).run(...vals, user.id)
      json(res, 200, profileView(fields(user.id)))
    },
  }
  return { routes, fields }
}
