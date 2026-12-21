// A weigh-in's composition by the person's chosen method (core/body.ts), from the impedance it kept: what the scale
// sends now, and what is worked out again when the method or the profile changes. Weigh-ins without an impedance (from
// Zepp Life, Health Connect) keep the composition their app gave.

import { compositionBy, type CompositionMethod } from './body.ts'
import { ageOn } from './health.ts'
import type { WeightValue } from './measurements.ts'
import type { ProfileFields } from './profile.ts'

const PARTS = ['fatPct', 'muscleKg', 'waterPct', 'boneKg', 'visceralFat', 'bmrKcal'] as const

/** [v] with its composition worked out again from its impedance; as it is without one. */
export function withComposition(v: WeightValue, p: Pick<ProfileFields, 'birthDate' | 'sex' | 'heightCm' | 'compositionMethod'> | null, at: number): WeightValue {
  if (v.impedance === undefined) return v
  const out: WeightValue = { kg: v.kg, impedance: v.impedance }
  const age = ageOn(p?.birthDate, new Date(at))
  if (!p?.sex || !p.heightCm || age === null) return out
  const method: CompositionMethod = p.compositionMethod ?? 'xiaomi'
  const c = compositionBy(method, { kg: v.kg, impedance: v.impedance, heightCm: p.heightCm, age, sex: p.sex })
  if (!c) return out
  for (const k of PARTS) if (c[k] !== undefined) out[k] = c[k]
  out.method = method
  return out
}
