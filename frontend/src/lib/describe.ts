// How readings are written on screen: weights in the person's units, blood-pressure categories, sources, times.

import { lang, num, t } from '../i18n.ts'
import type { BpCategory } from '../../../core/health.ts'
import type { Measurement } from '../../../core/measurements.ts'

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

/** "3 days ago" and the like, for how old a reading is. */
export function ageText(at: number, now = Date.now()): string {
  const days = Math.floor((now - at) / 86400_000)
  if (days < 1) return t('today')
  if (days === 1) return t('yesterday')
  return t('{n} days ago', { n: days })
}

/** How a share card says the range a chart covers. */
export const RANGE_NAMES: Record<'30' | '90' | '365' | 'all', string> = { '30': 'last month', '90': 'last 3 months', '365': 'last year', all: 'since the start' }
