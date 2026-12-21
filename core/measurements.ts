// Measurements: what each type holds and the checks every reading passes, wherever it is saved (the server, or the
// phone in standalone mode). docs/DATA_MODEL.md#measurements.

export const TYPES = ['weight', 'bp', 'resting_hr', 'spo2'] as const
export type MeasurementType = (typeof TYPES)[number]

export const SOURCES = ['manual', 'ble', 'healthconnect', 'opengym', 'device', 'import'] as const
export type Source = (typeof SOURCES)[number]

/** A weigh-in. Everything but kg comes from a body-composition scale (or the formulas in core/body.ts). */
export interface WeightValue {
  kg: number
  fatPct?: number
  muscleKg?: number
  waterPct?: number
  boneKg?: number
  visceralFat?: number
  bmrKcal?: number
  /** Ohms, as the scale measured it: kept so the composition can be worked out again with better formulas. */
  impedance?: number
  /** How the composition was worked out: a method of core/body.ts, or the app it came from (zepp). */
  method?: 'xiaomi' | 'wu2015' | 'sun2003' | 'zepp'
}

export interface BpValue {
  sys: number
  dia: number
  pulse?: number
  /** The monitor saw an irregular pulse. */
  irregular?: boolean
  /** The monitor saw the arm move during the reading. */
  movement?: boolean
  arm?: 'left' | 'right'
}

export interface RestingHrValue { bpm: number }
export interface Spo2Value { pct: number }

export type Value = WeightValue | BpValue | RestingHrValue | Spo2Value

export interface Measurement {
  id: string
  type: MeasurementType
  at: number
  tz: string | null
  value: Value
  source: Source
  sourceRef: string | null
  device: string | null
  note: string
  createdAt: number
  updatedAt: number
}

type Field = { min: number; max: number; step: number; required?: boolean; int?: boolean }

/** Each type's numbers: the range a real reading falls in and the precision it is kept at. */
export const FIELDS: Record<MeasurementType, Record<string, Field>> = {
  weight: {
    kg: { min: 2, max: 400, step: 0.01, required: true },
    fatPct: { min: 2, max: 75, step: 0.1 },
    muscleKg: { min: 2, max: 200, step: 0.01 },
    waterPct: { min: 20, max: 85, step: 0.1 },
    boneKg: { min: 0.2, max: 10, step: 0.01 },
    visceralFat: { min: 1, max: 60, step: 0.1 },
    bmrKcal: { min: 300, max: 6000, step: 1, int: true },
    impedance: { min: 20, max: 3000, step: 1, int: true },
  },
  bp: {
    sys: { min: 50, max: 300, step: 1, required: true, int: true },
    dia: { min: 20, max: 200, step: 1, required: true, int: true },
    pulse: { min: 20, max: 250, step: 1, int: true },
  },
  resting_hr: { bpm: { min: 20, max: 200, step: 1, required: true, int: true } },
  spo2: { pct: { min: 50, max: 100, step: 0.1, required: true } },
}

const METHODS = ['xiaomi', 'wu2015', 'sun2003', 'zepp']

const FLAGS: Record<MeasurementType, string[]> = { weight: [], bp: ['irregular', 'movement'], resting_hr: [], spo2: [] }

export const isType = (v: unknown): v is MeasurementType => TYPES.includes(v as MeasurementType)
export const isSource = (v: unknown): v is Source => SOURCES.includes(v as Source)

const round = (v: number, step: number) => Math.round(v / step) * step
const clean = (v: number, f: Field) => (f.int ? Math.round(v) : Number(round(v, f.step).toFixed(2)))

/** A type's value checked: the known fields, rounded, or the first one that is missing or out of range. */
export function checkValue(type: MeasurementType, v: unknown): { ok: true; value: Value } | { ok: false; field: string; problem: string } {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return { ok: false, field: 'value', problem: 'value must be an object' }
  const input = v as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, f] of Object.entries(FIELDS[type])) {
    const x = input[key]
    if (x === undefined || x === null) {
      if (f.required) return { ok: false, field: `value.${key}`, problem: `${key} is required` }
      continue
    }
    if (typeof x !== 'number' || !Number.isFinite(x) || x < f.min || x > f.max) {
      return { ok: false, field: `value.${key}`, problem: `${key} must be between ${f.min} and ${f.max}` }
    }
    out[key] = clean(x, f)
  }
  for (const flag of FLAGS[type]) if (input[flag] === true) out[flag] = true
  if (type === 'weight' && typeof input.method === 'string' && METHODS.includes(input.method)) out.method = input.method
  if (type === 'bp') {
    if ((out.dia as number) >= (out.sys as number)) return { ok: false, field: 'value.dia', problem: 'dia must be lower than sys' }
    if (input.arm === 'left' || input.arm === 'right') out.arm = input.arm
  }
  return { ok: true, value: out as unknown as Value }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EARLIEST = Date.UTC(1990, 0, 1)

export interface MeasurementInput {
  id?: string
  type: MeasurementType
  at: number
  tz?: string | null
  value: Value
  source?: Source
  sourceRef?: string | null
  device?: string | null
  note?: string
}

/** A reading as sent (POST /api/v1/measurements), checked and cleaned; [now] bounds how far ahead it may be. */
export function checkMeasurement(body: unknown, now = Date.now()):
  { ok: true; m: Required<Omit<MeasurementInput, 'id'>> & { id: string | null } } | { ok: false; field: string; problem: string } {
  if (typeof body !== 'object' || body === null) return { ok: false, field: '', problem: 'a measurement must be an object' }
  const b = body as Record<string, unknown>
  if (b.id !== undefined && (typeof b.id !== 'string' || !UUID.test(b.id))) return { ok: false, field: 'id', problem: 'id must be a uuid' }
  if (!isType(b.type)) return { ok: false, field: 'type', problem: `type must be one of ${TYPES.join(', ')}` }
  // A few minutes ahead are a phone's clock; more is a mistake
  if (!Number.isInteger(b.at) || (b.at as number) < EARLIEST || (b.at as number) > now + 10 * 60_000) {
    return { ok: false, field: 'at', problem: 'at must be a time in epoch milliseconds, not in the future' }
  }
  if (b.tz != null && (typeof b.tz !== 'string' || !validZone(b.tz))) return { ok: false, field: 'tz', problem: 'tz must be an IANA time zone' }
  const source = b.source ?? 'manual'
  if (!isSource(source)) return { ok: false, field: 'source', problem: `source must be one of ${SOURCES.join(', ')}` }
  if (b.sourceRef != null && (typeof b.sourceRef !== 'string' || !b.sourceRef || b.sourceRef.length > 200)) {
    return { ok: false, field: 'sourceRef', problem: 'sourceRef must be a short text' }
  }
  if (b.device != null && typeof b.device !== 'string') return { ok: false, field: 'device', problem: 'device must be a text' }
  if (b.note != null && typeof b.note !== 'string') return { ok: false, field: 'note', problem: 'note must be a text' }
  const v = checkValue(b.type, b.value)
  if (!v.ok) return v
  return {
    ok: true,
    m: {
      id: (b.id as string | undefined)?.toLowerCase() ?? null,
      type: b.type, at: b.at as number, tz: (b.tz as string | null | undefined) ?? null, value: v.value, source,
      sourceRef: (b.sourceRef as string | null | undefined) ?? null,
      device: b.device ? String(b.device).trim().slice(0, 80) || null : null,
      note: b.note ? String(b.note).trim().slice(0, 500) : '',
    },
  }
}

export function validZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true } catch { return false }
}

/** The calendar day a reading belongs to, where it was taken: YYYY-MM-DD. */
export function dayOf(at: number, tz?: string | null): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
  } catch {
    return new Date(at).toISOString().slice(0, 10)
  }
}

/** The hour of the day (0–23) where it was taken: morning and evening readings of blood pressure. */
export function hourOf(at: number, tz?: string | null): number {
  try {
    return Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'UTC', hour: '2-digit', hourCycle: 'h23' }).format(at))
  } catch {
    return new Date(at).getUTCHours()
  }
}
