// The names the body-composition card shows, by code: plain text, so the locale test can read it.

export const METRIC_NAMES = {
  kg: 'Weight', fatPct: 'Body fat', muscleKg: 'Muscle', waterPct: 'Water', visceralFat: 'Visceral fat', boneKg: 'Bone',
} as const

export const LEVEL_NAMES = { low: 'Low', healthy: 'Healthy', high: 'High', 'very-high': 'Very high' } as const

/** The composition methods as You lists them, with what each is (docs/HEALTH.md#body-composition). */
export const METHOD_NAMES = { xiaomi: 'Xiaomi (Mi Fit)', wu2015: 'Wu 2015', sun2003: 'Sun 2003', zepp: 'Zepp Life' } as const
export const METHOD_NOTES = {
  xiaomi: 'The formulas of Xiaomi’s own app: the same numbers as Zepp Life. Not published or validated; all five measures.',
  wu2015: 'Validated against DXA with a foot-to-foot scale like yours (554 adults, Asian). Fat and water by it; muscle from them; bone and visceral fat by Xiaomi’s formulas.',
  sun2003: 'The NHANES III reference (four-compartment model), made for hand-to-foot devices. Fat and water by it; muscle from them; bone and visceral fat by Xiaomi’s formulas.',
} as const
