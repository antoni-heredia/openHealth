// The cards of Today: each says its last value at a glance, in the colour of its measure, and opens its screen. All of a
// height, half a phone wide or all of it (.tcard in styles.css). A card with nothing to say yet is not there.

import type { ReactNode } from 'react'
import { api, type Measurement, type Session, type Summary } from '../api.ts'
import { useSession } from '../context.ts'
import { lang, num, t, tn } from '../i18n.ts'
import { linkTo } from '../router.ts'
import { Icon, VITAL_ICONS } from './icons.tsx'
import { lit, useData } from './ui.tsx'
import { Spark } from './Spark.tsx'
import { StageBar, StageLegend } from './Stages.tsx'
import { CARD_COLORS, CARD_NAMES } from '../lib/cardText.ts'
import { oxygen, weightWay, type Everything, type Latest } from '../lib/latest.ts'
import { SECOND, type VitalMetric } from '../lib/bandText.ts'
import { modelOf } from '../lib/bands.ts'
import { BP_NAMES, bpColor, dayAge, timeText, weightText } from '../lib/describe.ts'
import { durationText, SPORT_COLORS, SPORT_ICONS } from '../lib/activityText.tsx'
import { DIRECTION_ARROWS, DIRECTION_NAMES, useChartNumbers } from '../lib/chartNumbers.ts'
import { isNative, phoneSettings } from '../lib/native.ts'
import { useNewReading } from '../views/Add.tsx'
import { sessionTitle } from '../views/Activity.tsx'
import { shiftDay } from '../../../core/sessions.ts'
import { BP_CATEGORIES } from '../../../core/health.ts'
import type { CardId } from '../../../core/today.ts'

const DAY = 86400_000
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const localDay = (ms: number) => new Intl.DateTimeFormat('en-CA').format(ms)

export const CARD_ICONS: Record<CardId, () => ReactNode> = {
  measure: Icon.plus, sleep: Icon.moon, activity: Icon.walk, weight: Icon.scale, bp: Icon.pressure, resting_hr: Icon.beat, labs: Icon.tube, ecg: Icon.pulse, ...VITAL_ICONS,
}
/** The ones that take the whole width of a phone. */
export const WIDE: ReadonlySet<CardId> = new Set(['measure', 'sleep', 'activity', 'weight', 'bp'])

/** Where each one opens. */
export function cardPath(id: CardId, all: Everything): string {
  if (id === 'spo2') return oxygen(all.summary, all.vitals) === 'reading' ? '/readings/spo2' : '/vitals/spo2'
  if (id === 'resting_hr') return '/readings/resting_hr'
  if (id === 'labs') { const r = all.labs?.[0]; return r ? `/labs/${r.id}` : '/labs' }
  if (id === 'ecg') { const e = all.ecg?.[0]; return e ? `/ecg/${e.id}` : '/ecg' }
  return ({ sleep: '/sleep', activity: '/activity', weight: '/weight', bp: '/pressure' } as Partial<Record<CardId, string>>)[id] ?? `/vitals/${id}`
}

function Shell({ id, all, when, lone, children }: { id: CardId; all: Everything; when: ReactNode; lone?: boolean; children: ReactNode }) {
  const I = CARD_ICONS[id]
  const wide = WIDE.has(id)
  return (
    <a className={`tcard lit appear${wide ? ' wide' : ''}${lone ? ' lone' : ''}`} style={lit(CARD_COLORS[id])} {...linkTo(cardPath(id, all))}>
      <span className="top"><span className="halo"><I /></span>{wide && <span className="name">{t(CARD_NAMES[id])}</span>}<span className="at">{when}</span></span>
      {!wide && <span className="name">{t(CARD_NAMES[id])}</span>}
      {children}
    </a>
  )
}
const Value = ({ of }: { of: Latest }) => <span className={'value' + (of.value.length > 5 ? ' long' : '')}>{of.value}{of.unit && <span className="unit">{of.unit}</span>}</span>

function SleepCard({ all }: { all: Everything }) {
  const night = all.vitals!.night!, [s] = night.sleeps
  const today = night.day === localDay(Date.now())
  return (
    <Shell id="sleep" all={all} when={today ? `${timeText(s.start, s.tz)} – ${timeText(s.end, s.tz)}` : dayAge(night.day)}>
      <Value of={all.of.sleep!} />
      <span className="foot"><StageBar s={night.total} /><StageLegend s={night.total} /></span>
    </Shell>
  )
}

/** The last seven days' steps, today's bright. */
function Week({ days, today }: { days: { day: string; steps: number | null }[]; today: string }) {
  const week = Array.from({ length: 7 }, (_, i) => shiftDay(today, i - 6)).map(day => ({ day, steps: days.find(d => d.day === day)?.steps ?? 0 }))
  const most = Math.max(1, ...week.map(d => d.steps))
  return (
    <span className="week" role="img" aria-label={t('The last 7 days’ steps')}>
      {week.map(d => {
        const date = new Date(d.day + 'T12:00:00')
        return (
          <span key={d.day} className={d.day === today ? 'on' : ''} title={`${date.toLocaleDateString(lang, { weekday: 'long' })}: ${num(d.steps)}`}>
            <em><i style={{ height: `${Math.max(4, (d.steps / most) * 100)}%` }} /></em>
            <b>{date.toLocaleDateString(lang, { weekday: 'narrow' })}</b>
          </span>
        )
      })}
    </span>
  )
}

const SessionLine = ({ s }: { s: Session }) => {
  const I = SPORT_ICONS[s.sport]
  return <span className="session" style={lit(SPORT_COLORS[s.sport])}><I />{sessionTitle(s)} <span className="muted num">{durationText(s.end - s.start)}</span></span>
}

function ActivityCard({ all }: { all: Everything }) {
  const a = all.activity!, today = localDay(Date.now())
  const days = useData(() => api.energy(tz(), shiftDay(today, -6), today), [today, a], 'week')
  const week = days.data?.days ?? []
  return (
    <Shell id="activity" all={all} when={a.today.steps === null ? t('Last 7 days') : t('today')}>
      <span className="split">
        <span className="main">
          <Value of={all.of.activity!} />
          {a.today.activeKcal !== null && <span className="line">{t('{n} kcal active', { n: num(a.today.activeKcal) })}</span>}
          {a.week.sessions > 0 && <span className="line muted">{t('Last 7 days')}: {tn(a.week.sessions, '{n} session', '{n} sessions')}</span>}
        </span>
        {week.some(d => d.steps) && <Week days={week} today={today} />}
      </span>
      {a.today.sessions.length > 0 && <span className="foot sessions">{a.today.sessions.slice(0, 2).map(s => <SessionLine key={s.id} s={s} />)}</span>}
    </Shell>
  )
}

/** The last 30 days: each weigh-in a dot, and the trend. */
type WeightDay = NonNullable<Summary['weight']>['days'][number]
function WeightTrend({ days }: { days: WeightDay[] }) {
  if (days.length < 2) return null
  const at = (d: WeightDay) => Date.parse(d.day + 'T12:00:00Z')
  const all = days.flatMap(d => [d.kg, d.trend])
  const [low, high] = [Math.min(...all), Math.max(...all)], span = Math.max(1, high - low)
  const x = (d: WeightDay) => (100 * (at(d) - at(days[0]))) / (at(days[days.length - 1]) - at(days[0]))
  const y = (kg: number) => 50 - ((kg - (low + high) / 2) / span) * 88
  return (
    <span className="trend" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <path className="dots" d={days.map(d => `M${x(d).toFixed(1)} ${y(d.kg).toFixed(1)}h0`).join('')} />
        <path className="way" d={'M' + days.map(d => `${x(d).toFixed(1)} ${y(d.trend).toFixed(1)}`).join('L')} />
      </svg>
      <i style={{ top: `${y(days[days.length - 1].trend)}%` }} />
    </span>
  )
}

function WeightCard({ all }: { all: Everything }) {
  const { imperial } = useSession()
  const [numbers] = useChartNumbers()
  const w = all.summary!.weight!
  const recent = w.days.filter(d => Date.parse(d.day + 'T12:00:00Z') >= Date.now() - 30 * DAY)
  const way = weightWay(w.weeklyRate)
  return (
    <Shell id="weight" all={all} when={all.of.weight!.when}>
      <span className="split">
        <span className="main">
          <Value of={all.of.weight!} />
          {numbers && w.weeklyRate !== null && <span className="line">{DIRECTION_ARROWS[way]} {way === 'steady' ? t(DIRECTION_NAMES.steady) : `${weightText(Math.abs(w.weeklyRate), imperial, 2)} ${t('a week')}`}</span>}
          {numbers && w.toGoal !== null && <span className="line muted">{Math.abs(w.toGoal) < 0.05 ? t('At your goal') : t('{w} to your goal', { w: weightText(Math.abs(w.toGoal), imperial) })}</span>}
        </span>
        <WeightTrend days={recent} />
      </span>
    </Shell>
  )
}

function PressureCard({ all }: { all: Everything }) {
  const b = all.summary!.bp!
  return (
    <Shell id="bp" all={all} when={all.of.bp!.when}>
      <span className="split">
        <Value of={all.of.bp!} />
        <span className="pill" style={{ background: bpColor(b.category) }}>{t(BP_NAMES[b.category])}</span>
      </span>
      <span className="foot">
        <span className="bp-scale" aria-hidden="true">{BP_CATEGORIES.map((c, i) => <span key={c} className={c === b.category ? 'on' : ''} style={{ background: `var(--bp-${i})` }} />)}</span>
        {b.week && (
          <span className="line">
            <span className="muted">{t('Last 7 days at home')}: </span><b className="num">{b.week.sys}/{b.week.dia}</b>
            {b.week.high ? <span className="warn"> · {t('above 135/85')}</span> : <span className="muted"> · {tn(b.week.n, '{n} reading', '{n} readings')}</span>}
          </span>
        )}
        {(b.latest.value as { irregular?: boolean }).irregular && <span className="line warn">{t('The monitor saw an irregular pulse.')}</span>}
      </span>
    </Shell>
  )
}

/** The least that is seen from bottom to top, so that a quiet day looks quiet. */
const SPAN: Record<VitalMetric, number> = { hr: 40, spo2: 8, hrv: 40, stress: 40, temp: 3, bp_sys: 40 }

/** What the band measured: the last value and that day's curve under it. */
function VitalCard({ id, all, lone }: { id: VitalMetric; all: Everything; lone?: boolean }) {
  const m = all.vitals!.metrics.find(x => x.metric === id)!
  const today = localDay(Date.now())
  const one = useData(() => api.curves({ metric: id, from: m.day, to: m.day }), [id, m.day, m.last[0]], 'day ' + id)
  const points = one.data?.curves[0]?.points
  return (
    <Shell id={id} all={all} lone={lone} when={m.day === today ? timeText(m.last[0] * 60_000, m.tz) : dayAge(m.day)}>
      <Value of={all.of[id]!} />
      {/* Blood pressure only when asked for: a line between two would say what nobody measured */}
      {points && points.length > 1 && !SECOND[id]?.startsWith('bp') && <Spark id={id} points={points} span={SPAN[id]} gap={90} />}
    </Shell>
  )
}

/** One of the readings without a curve: the last ones, joined. */
function ReadingCard({ id, all, lone }: { id: 'resting_hr' | 'spo2'; all: Everything; lone?: boolean }) {
  const list = useData(() => api.measurements({ type: id, from: Date.now() - 90 * DAY, limit: 60 }), [id, all.summary], 'last ' + id)
  const value = (m: Measurement) => (id === 'spo2' ? (m.value as { pct: number }).pct : (m.value as { bpm: number }).bpm)
  const points = (list.data?.measurements ?? []).map(m => [m.at / 60_000, value(m)] as [number, number]).sort((a, b) => a[0] - b[0])
  return (
    <Shell id={id} all={all} lone={lone} when={all.of[id]!.when}>
      <Value of={all.of[id]!} />
      {points.length > 1 && <Spark id={id + '-readings'} points={points} span={id === 'spo2' ? 8 : 20} gap={Infinity} />}
    </Shell>
  )
}

const SmallCard = ({ id, all, lone }: { id: 'labs' | 'ecg'; all: Everything; lone?: boolean }) => (
  <Shell id={id} all={all} lone={lone} when={all.of[id]!.when}><Value of={all.of[id]!} /></Shell>
)

/** The buttons to measure, one tap away: the scale, the monitor and what the band takes when asked. */
function MeasureCard() {
  const start = useNewReading()
  const band = phoneSettings().band
  const measures = band && modelOf(band)?.model.measures
  const buttons: { name: string; icon: () => ReactNode; go: () => void }[] = [
    { name: t('Weigh in'), icon: Icon.scale, go: () => start({ is: 'scale' }) },
    { name: t('Pressure'), icon: Icon.pressure, go: () => start({ is: 'monitor' }) },
    ...(measures?.hr ? [{ name: t('Pulse'), icon: Icon.beat, go: () => start({ is: 'band', metric: 'hr' }) }] : []),
    { name: t('Other'), icon: Icon.plus, go: () => start({ is: 'menu' }) },
  ]
  return (
    <div className="measure-card wide appear" role="group" aria-label={t(CARD_NAMES.measure)}>
      {buttons.map(b => <button key={b.name} onClick={b.go}><span><b.icon /></span>{b.name}</button>)}
    </div>
  )
}

/** The buttons need the phone's Bluetooth. */
export const cardHere = (id: CardId) => id !== 'measure' || isNative
export const hasCard = (id: CardId, all: Everything) => id === 'measure' || !!all.of[id]

export function TodayCardOf({ id, all, lone }: { id: CardId; all: Everything; lone?: boolean }) {
  if (id === 'measure') return <MeasureCard />
  if (id === 'sleep') return <SleepCard all={all} />
  if (id === 'activity') return <ActivityCard all={all} />
  if (id === 'weight') return <WeightCard all={all} />
  if (id === 'bp') return <PressureCard all={all} />
  if (id === 'labs' || id === 'ecg') return <SmallCard id={id} all={all} lone={lone} />
  if (id === 'resting_hr' || (id === 'spo2' && oxygen(all.summary, all.vitals) === 'reading')) return <ReadingCard id={id} all={all} lone={lone} />
  return <VitalCard id={id} all={all} lone={lone} />
}
