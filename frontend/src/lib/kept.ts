// The account as the server's last answers leave it (api.ts keeps them): what the device's copy (lib/replica.ts) starts from
// until the server gives it whole. So an app updated with its server already down shows what it knew, with what is added
// meanwhile, and what a server put back from an older backup lost goes up again. Each answer is a view of the account at a
// moment: of the same thing the newest one counts, and what a newer one should have had and does not was deleted by then.

import { curveKey, type Curve, type Point } from '../../../core/curves.ts'
import type { DayEnergy } from '../../../core/energy.ts'
import type { Measurement } from '../../../core/measurements.ts'
import { PROFILE_KEYS, type ProfileFields } from '../../../core/profile.ts'
import type { DailyActivity, Session } from '../../../core/sessions.ts'
import type { Night, ShownSleep } from '../../../core/sleep.ts'
import type { VitalMetric, Vitals } from '../../../core/vitals.ts'
import type { LabReport } from '../../../core/labs.ts'
import type { StoredCurve, StoredEcg } from './local.ts'

/** An answer of the server: to what, and when. */
export interface Kept { path: string; at: number; data: any }

type Listed = 'measurements' | 'sessions' | 'labs' | 'ecg' | 'sleeps'
/** Of a day, only what was worked out from it is known: shown, and never sent. */
export type DraftDay = DailyActivity & { updatedAt: number; draft: true }

export interface Draft {
  rows: Record<Listed, any[]>
  daily: DraftDay[]
  curves: { row: StoredCurve; points?: Point[] }[]
  samples: Map<string, string>
  profile: ProfileFields | null
  /** Whether an answer from after [since] should have had that one. */
  covered: (store: Listed, row: any, since: number) => boolean
}

const parse = (path: string) => new URL(path, 'http://kept')
/** The same question, whatever days it was about. */
export const question = (path: string) => { const u = parse(path); return [u.pathname, u.searchParams.get('type') ?? u.searchParams.get('metric') ?? ''].join(' ') }

/** What one answer says: its rows, and which ones it would have had. */
interface View { at: number; has: (row: any) => boolean }

const DAY_ENDS = ['0000', '9999']
/** How far back the summary looks (lib/local.ts). */
const SUMMARY_MS = 90 * 86400_000

export function draftOf(answers: Kept[]): Draft {
  const views: Record<Listed, View[]> = { measurements: [], sessions: [], labs: [], ecg: [], sleeps: [] }
  const rows: Record<Listed, Map<string, any>> = { measurements: new Map(), sessions: new Map(), labs: new Map(), ecg: new Map(), sleeps: new Map() }
  const daily = new Map<string, DraftDay>()
  const curves = new Map<string, { row: StoredCurve; points?: Point[] }>()
  /** Of which days of which metric something newer said all there was. */
  const drawn: { metric: string | null; from: string; to: string }[] = []
  const samples = new Map<string, string>()
  let profile: ProfileFields | null = null

  const covered = (store: Listed, row: any, since: number) => views[store].some(v => v.at > since && v.has(row))
  const add = (store: Listed, list: any[], at: number, has: View['has'] | null) => {
    // One of several found already in a newer answer is that one
    for (const row of list) if (!rows[store].has(row.id) && !covered(store, row, -Infinity)) rows[store].set(row.id, { ...row, deletedAt: null })
    if (has) views[store].push({ at, has })
  }
  /** A list cut short says nothing of what comes before its last one. */
  const within = (q: URLSearchParams, kind: string, list: any[], more: boolean, time: (x: any) => number) => {
    const n = (k: string, other: number) => (q.has(k) ? Number(q.get(k)) : other)
    const [from, to, before, only] = [n('from', -Infinity), n('to', Infinity), n('before', Infinity), q.get(kind)]
    const since = more ? Math.min(Infinity, ...list.map(time)) : -Infinity
    return (x: any) => (!only || x[kind] === only) && time(x) >= from && time(x) <= to && time(x) < before && time(x) >= since
  }
  const addCurve = ({ points, ...c }: Curve & { points?: Point[] }) => {
    const had = curves.get(curveKey(c))
    if (!had) curves.set(curveKey(c), { row: c, points })
    // The newest answer said only its figures: the points of an older one are the last ones if nothing changed since
    else if (points && !had.points) curves.set(curveKey(c), { row: c.updatedAt === had.row.updatedAt ? had.row : { ...had.row, stale: true }, points })
  }
  /** The last point of each, by the newest answer. */
  const lasts = new Map<string, VitalMetric>()

  for (const { path, at, data } of [...answers].sort((a, b) => b.at - a.at)) {
    const { pathname, searchParams: q } = parse(path)
    const days = [q.get('from') ?? DAY_ENDS[0], q.get('to') ?? DAY_ENDS[1]] as const
    const one = /^\/api\/v1\/(measurements|sessions|labs|ecg)\/[^/]+$/.exec(pathname)
    if (one) {
      const { samples: s, ...row } = data as any
      add(one[1] as Listed, [row], at, null)
      if (s && rows.ecg.has(row.id)) samples.set(row.id, s)
      continue
    }
    switch (pathname) {
      case '/api/v1/profile':
        profile ??= { ...Object.fromEntries(PROFILE_KEYS.map(k => [k, data[k] ?? null])), updatedAt: data.updatedAt } as unknown as ProfileFields
        break
      case '/api/v1/measurements': {
        const list = data.measurements as Measurement[]
        add('measurements', list, at, within(q, 'type', list, data.more, x => x.at))
        break
      }
      // Of each kind, the last one of the last three months
      case '/api/v1/summary': {
        const last: Record<string, Measurement | undefined> = { weight: data.weight?.latest, bp: data.bp?.latest, resting_hr: data.restingHr?.latest, spo2: data.spo2?.latest }
        add('measurements', Object.values(last).filter(x => x), at, x => x.type in last && x.at > (last[x.type]?.at ?? at - SUMMARY_MS))
        break
      }
      case '/api/v1/sessions': {
        const list = data.sessions as Session[]
        add('sessions', list, at, within(q, 'sport', list, data.more, x => x.start))
        break
      }
      case '/api/v1/labs': add('labs', data.reports as LabReport[], at, () => true); break
      case '/api/v1/ecg': add('ecg', data.strips as StoredEcg[], at, () => true); break
      case '/api/v1/sleeps':
      case '/api/v1/vitals': {
        // A night as it was shown, its times already corrected: whatever the server has of it goes before (updatedAt)
        const nights = (pathname === '/api/v1/vitals' ? [data.night] : data.nights ?? []) as (Night | null)[]
        const raw = ({ parts: _p, band: _b, fixed: _f, ...s }: ShownSleep) => ({ ...s, own: s.own ?? null, updatedAt: 0 })
        add('sleeps', data.sleeps ?? nights.flatMap(n => (n ? n.sleeps.map(raw) : [])), at, pathname === '/api/v1/sleeps' ? x => x.day >= days[0] && x.day <= days[1] : null)
        for (const v of (data as Partial<Vitals>).metrics ?? []) if (!lasts.has(curveKey(v))) lasts.set(curveKey(v), v)
        break
      }
      case '/api/v1/daily':
        for (const d of data.days as (DayEnergy | DailyActivity)[]) {
          if (!daily.has(d.day)) daily.set(d.day, { day: d.day, steps: d.steps, activeKcal: d.activeKcal, totalKcal: 'totalEstimated' in d && d.totalEstimated ? null : d.totalKcal ?? null, updatedAt: 0, draft: true })
        }
        break
      case '/api/v1/curves': {
        const metric = q.get('metric')
        const gone = (c: Curve) => drawn.some(v => (!v.metric || v.metric === c.metric) && c.day >= v.from && c.day <= v.to)
        for (const c of data.curves as Curve[]) if (curves.has(curveKey(c)) || !gone(c)) addCurve(c)
        drawn.push({ metric, from: days[0], to: days[1] })
      }
    }
  }
  for (const [key, { last, ...c }] of lasts) {
    const had = curves.get(key), points = had?.points ?? []
    if (!points.length || points[points.length - 1][0] < last[0]) curves.set(key, { row: { ...(had?.row ?? { ...c, updatedAt: 0 }), stale: true }, points: [...points, last] })
  }
  return { rows: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, [...v.values()]])) as Draft['rows'], daily: [...daily.values()], curves: [...curves.values()], samples, profile, covered }
}
