// Body composition from a scale's impedance, by one of several methods (the person chooses: profile compositionMethod).
// All are estimates for a population, not a measurement; the impedance is kept with every weigh-in so the composition can
// be worked out again with another method. docs/HEALTH.md#body-composition has each one's source and limits.
//
// - xiaomi: as Xiaomi's scales work it out in Mi Fit, the formulas openScale reverse-engineered (MiScaleLib.java,
//   Copyright openScale contributors, GPL-3.0-or-later, compatible with this AGPL-3.0 code: NOTICE.md). All five measures.
// - wu2015: Wu et al., Nutr J 2015;14:52, validated against DXA with a foot-to-foot scale like Xiaomi's (554 adults).
// - sun2003: Sun et al., Am J Clin Nutr 2003;77:331 (NHANES III, four-compartment model), made for hand-to-foot
//   measurements.
// For wu2015 and sun2003 the equation gives the fat-free mass, so the fat; water is the fat-free mass at its usual
// hydration (73.2 %, Pace & Rathbun 1945) and the basal metabolism Katch–McArdle's (370 + 21.6 × fat-free mass). What
// they do not give comes from Xiaomi's formulas: bone, and visceral fat (which uses no impedance: the same whatever the
// method). Muscle is what Mi Fit calls muscle, the lean mass without the bone (weight − fat − bone), so it means the same
// with every method. Janssen's skeletal muscle (J Appl Physiol 2000;89:465) is a different measure: smmJanssen2000.

export interface BodyInput { kg: number; impedance: number; heightCm: number; age: number; sex: 'f' | 'm' }

export interface Composition { fatPct: number; muscleKg: number; waterPct: number; boneKg: number; visceralFat: number }

function lbmCoefficient({ kg, impedance, heightCm: h, age }: BodyInput) {
  let lbm = (h * 9.058 / 100) * (h / 100)
  lbm += kg * 0.32 + 12.226
  lbm -= impedance * 0.0068
  lbm -= age * 0.0542
  return lbm
}

export function fatPct(x: BodyInput): number {
  const male = x.sex === 'm'
  let lbmSub = 0.8
  if (!male) lbmSub = x.age <= 49 ? 9.25 : 7.25
  let coeff = 1.0
  if (male && x.kg < 61) coeff = 0.98
  else if (!male && x.kg > 60) { coeff = 0.96; if (x.heightCm > 160) coeff *= 1.03 }
  else if (!male && x.kg < 50) { coeff = 1.02; if (x.heightCm > 160) coeff *= 1.03 }
  let fat = (1 - ((lbmCoefficient(x) - lbmSub) * coeff) / x.kg) * 100
  if (fat > 63) fat = 75
  return fat
}

export function boneKg(x: BodyInput): number {
  const base = x.sex === 'm' ? 0.18016894 : 0.245691014
  let bone = (base - lbmCoefficient(x) * 0.05158) * -1
  bone += bone > 2.2 ? 0.1 : -0.1
  if ((x.sex === 'f' && bone > 5.1) || (x.sex === 'm' && bone > 5.2)) bone = 8
  return bone
}

/** Lean body mass, which Mi Fit shows as "muscle". */
export function muscleKg(x: BodyInput): number {
  let lbm = x.kg - (fatPct(x) * 0.01) * x.kg - boneKg(x)
  if ((x.sex === 'f' && lbm >= 84) || (x.sex === 'm' && lbm >= 93.5)) lbm = 120
  return lbm
}

export function waterPct(x: BodyInput): number {
  const water = (100 - fatPct(x)) * 0.7
  return water * (water < 50 ? 1.02 : 0.98)
}

/** Mi Fit's visceral-fat rating (1–59); it needs no impedance. */
export function visceralFat({ kg, heightCm: h, age, sex }: Omit<BodyInput, 'impedance'>): number {
  if (sex === 'f') {
    if (kg > (13 - h * 0.5) * -1) {
      const subsub = (h * 1.45 + h * 0.1158 * h) - 120
      return (kg * 500) / subsub - 6 + age * 0.07
    }
    const sub = 0.691 + h * -0.0024 + h * -0.0024
    return (h * 0.027 - sub * kg) * -1 + age * 0.07 - age
  }
  if (h < kg * 1.6 + 63) {
    const sub = (h * 0.4 - h * (h * 0.0826)) * -1
    return (kg * 305) / (sub + 48) - 2.9 + age * 0.15
  }
  const sub = 0.765 + h * -0.0015
  return (h * 0.143 - kg * sub) * -1 + age * 0.15 - 5
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * Everything at once, rounded and kept within what a reading can hold (core/measurements.ts). Null when the formulas
 * do not apply (out of their range: children, impedance out of range).
 */
export function composition(x: BodyInput): Composition | null {
  if (x.age < 10 || x.age > 99 || x.heightCm < 100 || x.heightCm > 220 || x.impedance < 100 || x.impedance > 1500) return null
  const r = (v: number, d = 1) => Number(v.toFixed(d))
  return {
    fatPct: r(clamp(fatPct(x), 2, 75)),
    muscleKg: r(clamp(muscleKg(x), 2, 200), 2),
    waterPct: r(clamp(waterPct(x), 20, 85)),
    boneKg: r(clamp(boneKg(x), 0.2, 10), 2),
    // Mi Fit and Zepp Life cut the rating to its whole number (13.9 is 13): the same here, so the numbers agree
    visceralFat: Math.floor(clamp(visceralFat(x), 1, 60)),
  }
}

// ---------- Choosing the method ----------

export const COMPOSITION_METHODS = ['xiaomi', 'wu2015', 'sun2003'] as const
export type CompositionMethod = (typeof COMPOSITION_METHODS)[number]
export const isCompositionMethod = (v: unknown): v is CompositionMethod => COMPOSITION_METHODS.includes(v as CompositionMethod)

/** What every method gives: the five measures (and the basal metabolism, but Xiaomi's). */
export interface MethodComposition { fatPct: number; waterPct: number; muscleKg: number; boneKg: number; visceralFat: number; bmrKcal?: number }

/** Fat-free mass (kg) from a foot-to-foot impedance, Wu et al. 2015 (all subjects, eq. 2; height in cm, sex male 1). */
export const ffmWu2015 = ({ kg, impedance, heightCm, age, sex }: BodyInput) =>
  13.055 + 0.204 * kg + 0.394 * (heightCm ** 2 / impedance) - 0.136 * age + 8.125 * (sex === 'm' ? 1 : 0)

/** Fat-free mass (kg), Sun et al. 2003, by sex (height in cm, resistance in ohms; the scale's impedance stands for it). */
export const ffmSun2003 = ({ kg, impedance, heightCm, sex }: BodyInput) => sex === 'm'
  ? -10.678 + 0.262 * kg + 0.652 * (heightCm ** 2 / impedance) + 0.015 * impedance
  : -9.529 + 0.168 * kg + 0.696 * (heightCm ** 2 / impedance) + 0.016 * impedance

/** Skeletal muscle mass (kg), Janssen et al. 2000 (height in cm, resistance in ohms, sex male 1). */
export const smmJanssen2000 = ({ impedance, heightCm, age, sex }: BodyInput) =>
  0.401 * (heightCm ** 2 / impedance) + 3.825 * (sex === 'm' ? 1 : 0) - 0.071 * age + 5.102

/** The composition by [method], rounded and within range; null where the formulas do not apply. */
export function compositionBy(method: CompositionMethod, x: BodyInput): MethodComposition | null {
  const xiaomi = composition(x)
  if (method === 'xiaomi') return xiaomi
  if (!xiaomi || x.age < 18 || x.age > 90 || x.heightCm < 120 || x.heightCm > 220) return null
  const ffm = clamp(method === 'wu2015' ? ffmWu2015(x) : ffmSun2003(x), x.kg * 0.25, x.kg * 0.98)
  const r = (v: number, d = 1) => Number(v.toFixed(d))
  const fatPct = r(clamp(((x.kg - ffm) / x.kg) * 100, 2, 75))
  return {
    fatPct,
    waterPct: r(clamp(((0.732 * ffm) / x.kg) * 100, 20, 85)),
    // Bone and visceral fat by Xiaomi's formulas; muscle as Mi Fit counts it, with this method's fat
    boneKg: xiaomi.boneKg,
    visceralFat: xiaomi.visceralFat,
    muscleKg: r(clamp(x.kg * (1 - fatPct / 100) - xiaomi.boneKg, 2, 200), 2),
    bmrKcal: Math.round(370 + 21.6 * ffm),
  }
}

/**
 * The impedance a Xiaomi composition was worked out from, back from its fat %: Xiaomi's fat is linear in the impedance,
 * so two points give it exactly. Checked by working water and bone out again from it: null unless they agree with
 * [check] (the app may have used other formulas), or outside what a scale measures. Zepp Life's exports give the
 * composition but not the impedance; this lets them be worked out again by another method (docs/HEALTH.md).
 */
export function impedanceFromXiaomi(x: Omit<BodyInput, 'impedance'>, fat: number, check: { waterPct?: number; boneKg?: number }): number | null {
  if (fat >= 63) return null // Xiaomi caps it there: no impedance can be told from it
  const f = (impedance: number) => fatPct({ ...x, impedance })
  const a = f(300), b = f(600)
  if (b === a) return null
  const imp = Math.round(300 + ((fat - a) * 300) / (b - a))
  if (imp < 100 || imp > 1500) return null
  const y = { ...x, impedance: imp }
  if (check.waterPct !== undefined && Math.abs(waterPct(y) - check.waterPct) > 0.3) return null
  if (check.boneKg !== undefined && Math.abs(boneKg(y) - check.boneKg) > 0.15) return null
  return imp
}
