// How readings are written on screen: weights in the person's units, blood-pressure categories, sources, times.

import { lang, num, t } from '../i18n.ts'
import type { BpCategory } from '../../../core/health.ts'
import { zoneOffset } from '../../../core/gatt.ts'
import type { Measurement } from '../../../core/measurements.ts'
import type { VitalMetric as Latest } from '../../../core/vitals.ts'
import { SECOND, VITAL_DIGITS, type VitalMetric } from './bandText.ts'

const LB = 0.45359237

/** A weight in the person's units, as text with its unit. */
export const weightText = (kg: number, imperial: boolean, digits = 1) => `${num(imperial ? kg / LB : kg, digits)} ${imperial ? 'lb' : 'kg'}`
export const weightIn = (kg: number, imperial: boolean) => (imperial ? kg / LB : kg)
export const weightFrom = (v: number, imperial: boolean) => (imperial ? v * LB : v)
export const weightUnit = (imperial: boolean) => (imperial ? 'lb' : 'kg')

export const BP_NAMES: Record<BpCategory, string> = {
  optimal: 'Optimal',
  normal: 'Normal',
  'high-normal': 'High normal',
  'grade-1': 'High, grade 1',
  'grade-2': 'High, grade 2',
  'grade-3': 'High, grade 3',
}

export const BP_INDEX: Record<BpCategory, number> = { optimal: 0, normal: 1, 'high-normal': 2, 'grade-1': 3, 'grade-2': 4, 'grade-3': 5 }
export const bpColor = (c: BpCategory) => `var(--bp-${BP_INDEX[c]})`

export const SOURCE_NAMES: Record<Measurement['source'], string> = {
  manual: 'Typed in',
  ble: 'Bluetooth',
  healthconnect: 'Health Connect',
  opengym: 'openGym',
  device: 'Device',
  import: 'Imported',
}

export const TYPE_NAMES: Record<Measurement['type'], string> = {
  weight: 'Weight',
  bp: 'Blood pressure',
  resting_hr: 'Resting heart rate',
  spo2: 'Oxygen saturation',
}

/** "Today 08:12", "Yesterday 21:40", "Mon 3 Dec 08:12". */
export function whenText(at: number): string {
  const d = new Date(at)
  const time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
  const day = (x: Date) => x.toDateString()
  const now = new Date()
  const yesterday = new Date(now.getTime() - 86400_000)
  if (day(d) === day(now)) return t('Today {time}', { time })
  if (day(d) === day(yesterday)) return t('Yesterday {time}', { time })
  const sameYear = d.getFullYear() === now.getFullYear()
  return `${d.toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })} ${time}`
}

/** When a day (YYYY-MM-DD) begins in [tz], and [plus] days later. */
export function dayStart(day: string, tz: string, plus = 0): number {
  const wall = Date.parse(day + 'T00:00:00Z') + plus * 86400_000
  return wall - zoneOffset(wall - zoneOffset(wall, tz), tz)
}

/** What a band measured, without its unit; a blood pressure, "118/76". */
export const vitalText = (metric: VitalMetric, value: number, dia?: number | null) => num(value, VITAL_DIGITS[metric]) + (dia == null ? '' : '/' + num(dia))

/** The last blood pressure's lower number, among [all] the band's last ones. Of anything else, none. */
export const lowerOf = (m: Latest, all: Latest[]) => (m.metric === 'bp_sys' ? all.find(x => x.metric === SECOND.bp_sys && x.last[0] === m.last[0])?.last[1] : undefined)

/** "23:25", where it happened. */
export const timeText = (ms: number, tz?: string) => new Date(ms).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', timeZone: tz })

/** "Mon 28 Dec", with its year when it is another, and "08:15" after it with [time]: on what is shared, where "today" is soon untrue. */
export const dateText = (ms: number, time = false) => {
  const d = new Date(ms), other = d.getFullYear() !== new Date().getFullYear()
  const s = d.toLocaleDateString(lang, { ...(other ? { year: 'numeric' } : { weekday: 'short' }), day: 'numeric', month: 'short', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) })
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** "Mon 28 Dec" of a YYYY-MM-DD. */
export const dayText = (day: string) => {
  const s = new Date(day + 'T12:00:00Z').toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Where a chart of days begins: at the range's [first] day, or at the first with something, two weeks at least before [last]. */
export function chartStart(first: string | undefined, something: string, last: string): string {
  const twoWeeks = new Date(Date.parse(last + 'T12:00:00Z') - 13 * 86400_000).toISOString().slice(0, 10)
  const from = something < twoWeeks ? something : twoWeeks
  return first !== undefined && first > from ? first : from
}

/** "3 days ago" and the like, for how old a reading is. */
export function ageText(at: number, now = Date.now()): string {
  const midnight = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) }
  const days = Math.round((midnight(now) - midnight(at)) / 86400_000)
  if (days < 1) return t('today')
  if (days === 1) return t('yesterday')
  return t('{n} days ago', { n: days })
}

/** The same of a YYYY-MM-DD. */
export const dayAge = (day: string) => ageText(new Date(day + 'T12:00:00').getTime())

/** How a share card says the range a chart covers. */
export const RANGE_NAMES: Record<'30' | '90' | '365' | 'all', string> = { '30': 'last month', '90': 'last 3 months', '365': 'last year', all: 'since the start' }
