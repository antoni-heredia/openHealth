// What the Today screen shows, worked out from the readings (GET /api/v1/summary). The phone in standalone mode works
// it out from its own copy with the same code.

import { bmi, bpAverage, bpCategory, weeklyRate, weightDays, type BpAverage, type BpCategory, type WeightDay } from './health.ts'
import type { BpValue, Measurement, RestingHrValue, Spo2Value, WeightValue } from './measurements.ts'
import type { ProfileFields } from './profile.ts'

export interface Summary {
  weight: null | {
    latest: Measurement & { value: WeightValue }
    trend: number
    /** Kilograms per week over the last four weeks. */
    weeklyRate: number | null
    bmi: number | null
    toGoal: number | null
    days: WeightDay[]
  }
  bp: null | {
    latest: Measurement & { value: BpValue }
    category: BpCategory
    isolatedSystolic: boolean
    week: BpAverage | null
  }
  restingHr: null | { latest: Measurement & { value: RestingHrValue } }
  spo2: null | { latest: Measurement & { value: Spo2Value } }
}

const DAY = 86400_000

/** [readings]: the person's readings of the last [days] days or more, any order. */
export function summarise(readings: Measurement[], profile: ProfileFields | null, now = Date.now(), days = 90): Summary {
  const sorted = readings.filter(m => m.at >= now - days * DAY).sort((a, b) => a.at - b.at)
  const last = <T extends Measurement['type']>(type: T) => sorted.filter(m => m.type === type).at(-1)

  const w = last('weight')
  const wd = weightDays(sorted)
  const trend = wd.at(-1)?.trend ?? null
  const b = last('bp')
  const bc = b && bpCategory((b.value as BpValue).sys, (b.value as BpValue).dia)
  const hr = last('resting_hr')
  const sp = last('spo2')

  return {
    weight: w && trend !== null ? {
      latest: w as NonNullable<Summary['weight']>['latest'],
      trend,
      weeklyRate: weeklyRate(wd),
      bmi: bmi(trend, profile?.heightCm),
      toGoal: profile?.goalWeightKg ? Number((trend - profile.goalWeightKg).toFixed(1)) : null,
      days: wd,
    } : null,
    bp: b && bc ? {
      latest: b as NonNullable<Summary['bp']>['latest'],
      category: bc.category,
      isolatedSystolic: bc.isolatedSystolic,
      week: bpAverage(sorted, now - 7 * DAY),
    } : null,
    restingHr: hr ? { latest: hr as NonNullable<Summary['restingHr']>['latest'] } : null,
    spo2: sp ? { latest: sp as NonNullable<Summary['spo2']>['latest'] } : null,
  }
}
