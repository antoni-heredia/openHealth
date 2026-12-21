// Zepp Life's (Mi Fit's) data export: BODY/BODY_<n>.csv, one row per weigh-in of the Xiaomi scale, with the
// composition Zepp worked out on its servers:
//
//   time,weight,height,bmi,fatRate,bodyWaterRate,boneMass,metabolism,muscleRate,visceralFat
//   2026-12-21 08:54:25+0000,105.1,180.0,32.4,33.43014,47.53088,3.5698855,2036.0,66.395035,13.0
//
// Weight, bone and muscle in kg ("muscleRate" is kilograms, whatever its name), fat and water in %, metabolism in kcal a
// day, "null" when the scale had no impedance. The app sometimes keeps the same weigh-in twice within the hour.
//
// The export holds everyone who weighs on the scale under that Zepp account (each family member is a profile there):
// a row's height says whose it is. Only the person's rows are kept: their height, or the commonest one in the file.

import type { MeasurementInput, WeightValue } from './measurements.ts'
import { impedanceFromXiaomi } from './body.ts'
import { ageOn } from './health.ts'

const num = (s: string | undefined) => {
  if (s === undefined || s === '' || s === 'null') return undefined
  const v = Number(s)
  return Number.isFinite(v) ? v : undefined
}

/** Below this, the scale weighed nothing (a bag, a foot): not a weigh-in. */
const MIN_KG = 10

/**
 * The person's weigh-ins of a BODY csv, oldest first, repeats left out: the rows of [heightCm] (±1.5 cm), or of the
 * commonest height in the file. Throws when it is not one.
 */
export function parseZeppBody(csv: string, tz: string, heightCm?: number | null, person?: { birthDate: string | null; sex: 'f' | 'm' | null } | null): MeasurementInput[] {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim())
  const head = lines.shift()?.split(',').map(s => s.trim()) ?? []
  const col = (n: string) => head.indexOf(n)
  if (col('time') < 0 || col('weight') < 0) throw new Error('not a Zepp Life BODY file')
  const rows = lines.map(l => l.split(','))
  const hOf = (c: string[]) => (col('height') >= 0 ? num(c[col('height')]) : undefined)
  let mine = heightCm ?? null
  if (mine === null && col('height') >= 0) {
    const count = new Map<number, number>()
    for (const c of rows) { const h = hOf(c); if (h !== undefined) count.set(h, (count.get(h) ?? 0) + 1) }
    mine = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  }
  const out: MeasurementInput[] = []
  let last: { at: number; key: string } | null = null
  for (const c of rows) {
    const h0 = hOf(c)
    if (mine !== null && h0 !== undefined && Math.abs(h0 - mine) > 1.5) continue
    const at = Date.parse(c[col('time')]?.trim().replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
    const kg = num(c[col('weight')])
    if (!Number.isFinite(at) || kg === undefined || kg < MIN_KG) continue
    const value: WeightValue = { kg }
    const pick = (name: string) => (col(name) >= 0 ? num(c[col(name)]) : undefined)
    const fat = pick('fatRate'), water = pick('bodyWaterRate'), bone = pick('boneMass'), bmr = pick('metabolism'), muscle = pick('muscleRate'), visceral = pick('visceralFat')
    if (fat !== undefined && fat > 0) value.fatPct = Number(fat.toFixed(1))
    if (water !== undefined && water > 0) value.waterPct = Number(water.toFixed(1))
    if (bone !== undefined && bone > 0) value.boneKg = Number(bone.toFixed(2))
    if (muscle !== undefined && muscle > 0) value.muscleKg = Number(muscle.toFixed(2))
    if (visceral !== undefined && visceral > 0) value.visceralFat = Math.round(visceral)
    if (bmr !== undefined && bmr > 0) value.bmrKcal = Math.round(bmr)
    if (value.fatPct !== undefined) {
      value.method = 'zepp'
      // The impedance back from Zepp's own fat % (its formulas are Xiaomi's), checked against its water and bone; with
      // it, the weigh-in can be worked out again by another method
      const age = ageOn(person?.birthDate, new Date(at))
      const h = h0 ?? mine
      if (person?.sex && age !== null && h && fat !== undefined) {
        const imp = impedanceFromXiaomi({ kg, heightCm: h, age, sex: person.sex }, fat, { waterPct: water, boneKg: bone })
        if (imp !== null) value.impedance = imp
      }
    }
    // The same weigh-in kept twice within three hours: once
    const key = JSON.stringify(value)
    if (last && last.key === key && at - last.at < 3 * 3600_000) continue
    last = { at, key }
    out.push({ type: 'weight', at, tz, value, source: 'import', sourceRef: `zepp-${at}`, device: 'Zepp Life' })
  }
  return out.sort((a, b) => a.at - b.at)
}
