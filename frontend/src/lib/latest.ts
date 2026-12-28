// The latest of everything openHealth keeps, for Today, its editor and Health: what each thing says in a few characters
// and when it was.

import { api, type EcgStrip, type LabReport, type Summary, type Vitals } from '../api.ts'
import { useSession } from '../context.ts'
import { num, t, tn } from '../i18n.ts'
import { useData } from '../components/ui.tsx'
import type { ActivitySummary } from '../../../core/sessions.ts'
import type { CardId } from '../../../core/today.ts'
import type { BpValue, WeightValue } from '../../../core/measurements.ts'
import { flagOf } from '../../../core/labs.ts'
import { VITAL_UNITS, VITALS } from './bandText.ts'
import { useBand } from './bands.ts'
import { durationText } from './activityText.tsx'
import { ageText, dayAge, lowerOf, vitalText, weightIn, weightUnit } from './describe.ts'
import { DIRECTION_ARROWS, DIRECTION_NAMES, direction, useChartNumbers } from './chartNumbers.ts'

/** [when]: "today", "3 days ago". */
export interface Latest { value: string; unit: string; when: string }

export interface Everything {
  summary: Summary | null
  vitals: Vitals | null
  activity: ActivitySummary | null
  labs: LabReport[] | null
  ecg: EcgStrip[] | null
  /** All that could be loaded has been. */
  ready: boolean
  error: boolean
  of: Partial<Record<CardId, Latest>>
}

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** The way of the weight, for when the charts go without numbers; steady within 0.1 kg a week. */
export const weightWay = (rate: number | null) => direction(rate ?? 0, 0.1)

/** Oxygen comes from two places, a band and a reading typed in or from Health Connect: the newer one. */
export function oxygen(summary: Summary | null, vitals: Vitals | null): 'band' | 'reading' | null {
  const band = vitals?.metrics.find(m => m.metric === 'spo2')
  const one = summary?.spo2?.latest
  return band && (!one || band.last[0] * 60_000 >= one.at) ? 'band' : one ? 'reading' : null
}

export const outOfRange = (r: LabReport) => r.results.filter(x => flagOf(x) !== null).length

export function useLatest(): Everything {
  const { imperial } = useSession()
  const [numbers] = useChartNumbers()
  const { news } = useBand()
  const summary = useData(() => api.summary(), [], 'summary')
  const vitals = useData(() => api.vitals(), [news], 'vitals')
  const activity = useData(() => api.activity(tz()), [news], 'activity')
  const labs = useData(() => api.labs(), [], 'labs')
  const ecg = useData(() => api.ecgStrips(), [], 'ecg')
  const all = [summary, vitals, activity, labs, ecg]
  const s = summary.data, v = vitals.data, a = activity.data

  const of: Everything['of'] = {}
  if (s?.weight) {
    const way = weightWay(s.weight.weeklyRate)
    of.weight = { ...(numbers ? { value: num(weightIn((s.weight.latest.value as WeightValue).kg, imperial), 1), unit: weightUnit(imperial) }
      : { value: `${DIRECTION_ARROWS[way]} ${t(DIRECTION_NAMES[way])}`, unit: '' }), when: ageText(s.weight.latest.at) }
  }
  if (s?.bp) { const b = s.bp.latest.value as BpValue; of.bp = { value: `${b.sys}/${b.dia}`, unit: 'mmHg', when: ageText(s.bp.latest.at) } }
  if (s?.restingHr) of.resting_hr = { value: num((s.restingHr.latest.value as { bpm: number }).bpm), unit: t('bpm'), when: ageText(s.restingHr.latest.at) }
  if (v?.night) of.sleep = { value: durationText(v.night.total.asleep * 60_000), unit: '', when: dayAge(v.night.day) }
  for (const metric of VITALS) {
    const m = v?.metrics.find(x => x.metric === metric)
    if (m) of[metric] = { value: vitalText(metric, m.last[1], lowerOf(m, v!.metrics)), unit: metric === 'hr' ? t('bpm') : VITAL_UNITS[metric], when: dayAge(m.day) }
  }
  if (oxygen(s, v) === 'reading') { const o = s!.spo2!.latest; of.spo2 = { value: num((o.value as { pct: number }).pct), unit: '%', when: ageText(o.at) } }
  if (a && (a.today.steps !== null || a.today.totalKcal !== null || a.week.sessions)) {
    of.activity = a.today.steps !== null ? { value: num(a.today.steps), unit: t('steps'), when: t('today') } : { value: num(a.week.sessions), unit: tn(a.week.sessions, 'session', 'sessions'), when: t('Last 7 days').toLowerCase() }
  }
  const report = labs.data?.reports[0]
  if (report) { const n = outOfRange(report); of.labs = { value: n ? tn(n, '{n} out of range', '{n} out of range') : t('All in range'), unit: '', when: dayAge(report.date) } }
  const strip = ecg.data?.strips[0]
  if (strip) of.ecg = { value: strip.summary.hr === null ? '—' : num(strip.summary.hr), unit: t('bpm'), when: ageText(strip.start) }

  return { summary: s, vitals: v, activity: a, labs: labs.data?.reports ?? null, ecg: ecg.data?.strips ?? null, of,
    ready: all.every(x => x.data || x.error), error: !!summary.error }
}
