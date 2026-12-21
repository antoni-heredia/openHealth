// Body composition from a scale's impedance, as Xiaomi's scales work it out in the Mi Fit app. The formulas are the
// ones openScale reverse-engineered and publishes in MiScaleLib.java (Copyright openScale contributors, GPL-3.0-or-later,
// compatible with this AGPL-3.0 code: NOTICE.md). They are estimates for a population, not a measurement: the
// impedance is kept with every weigh-in so better formulas can be applied later. docs/HEALTH.md#body-composition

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
    visceralFat: r(clamp(visceralFat(x), 1, 60)),
  }
}
