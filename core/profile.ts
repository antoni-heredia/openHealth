// The person's profile, wherever it is kept (the server's database or the phone): the same checks on both.

import { ageOn } from './health.ts'
import { isCompositionMethod, type CompositionMethod } from './body.ts'
import { isActivityLevel, type ActivityLevel } from './energy.ts'
import { cleanTodayCards, isTodayCards, type TodayCards } from './today.ts'
import { isActivityGoals, type ActivityGoals } from './rings.ts'

export interface ProfileFields {
  units: 'metric' | 'imperial'
  birthDate: string | null
  sex: 'f' | 'm' | null
  heightCm: number | null
  goalWeightKg: number | null
  /** How body composition is worked out from the scale's impedance (core/body.ts). */
  compositionMethod: CompositionMethod
  /** How much a day moves without exercise (core/energy.ts): for the estimate of the total energy. */
  activityLevel: ActivityLevel | null
  /** The cards of Today, their order and which are hidden (core/today.ts); null, as they come. */
  todayCards: TodayCards | null
  /** The goals of Activity's rings (core/rings.ts); null, the usual ones. */
  activityGoals: ActivityGoals | null
  updatedAt: number
}

export const BLANK_PROFILE: ProfileFields = { units: 'metric', birthDate: null, sex: null, heightCm: null, goalWeightKg: null, compositionMethod: 'xiaomi', activityLevel: null, todayCards: null, activityGoals: null, updatedAt: 0 }

/** A real YYYY-MM-DD, from 1900 to a year ago. */
function validDate(v: unknown): boolean {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(v + 'T00:00:00Z')
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return false
  return v >= '1900-01-01' && d.getTime() <= Date.now() - 365 * 86400_000
}

const CHECKS: Record<Exclude<keyof ProfileFields, 'updatedAt'>, (v: unknown) => boolean> = {
  units: v => v === 'metric' || v === 'imperial',
  birthDate: v => v === null || validDate(v),
  sex: v => v === null || v === 'f' || v === 'm',
  heightCm: v => v === null || (typeof v === 'number' && v >= 40 && v <= 250),
  goalWeightKg: v => v === null || (typeof v === 'number' && v >= 2 && v <= 400),
  compositionMethod: isCompositionMethod,
  activityLevel: v => v === null || isActivityLevel(v),
  todayCards: v => v === null || isTodayCards(v),
  activityGoals: v => v === null || isActivityGoals(v),
}

/** Fields whose change works the composition of past weigh-ins out again (core/composition.ts). */
export const COMPOSITION_FIELDS = ['compositionMethod', 'birthDate', 'sex', 'heightCm']

export const PROFILE_KEYS = Object.keys(CHECKS) as (keyof typeof CHECKS)[]

/** A PUT body checked: the fields to change, or the first one out of range. */
export function checkProfilePatch(body: Record<string, unknown>):
  { ok: true; patch: Partial<ProfileFields> } | { ok: false; field: string; problem: string } {
  const patch: Record<string, unknown> = {}
  for (const key of PROFILE_KEYS) {
    if (!(key in body)) continue
    if (!CHECKS[key](body[key])) return { ok: false, field: key, problem: `${key} is out of range` }
    const v = body[key]
    patch[key] = typeof v === 'number' ? Number(v.toFixed(1)) : isTodayCards(v) ? cleanTodayCards(v) : v
  }
  return { ok: true, patch: patch as Partial<ProfileFields> }
}

/** What GET /api/v1/profile answers: the fields plus the age. */
export const profileView = (p: ProfileFields) => ({ ...p, age: ageOn(p.birthDate) })
