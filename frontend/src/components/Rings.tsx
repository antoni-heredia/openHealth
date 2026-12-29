// Activity's rings (core/rings.ts): moving, cardio points and steps, today's big and the week's small under them. Tapping
// a day of the week shows it above; the goals change in a sheet.

import { useState } from 'react'
import { api } from '../api.ts'
import { lang, num, t } from '../i18n.ts'
import { Card, Row, Sheet, useData } from './ui.tsx'
import { dayText } from '../lib/describe.ts'
import { shiftDay } from '../../../core/sessions.ts'
import { dayPoints, dayRings, DEFAULT_GOALS, hourPoints, moveGoal, ringPart, type ActivityGoals, type DayRings } from '../../../core/rings.ts'
import type { Point } from '../../../core/curves.ts'

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const localDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(ms)

export const RING_COLORS = { move: 'var(--d-hr)', points: 'var(--d-activity)', steps: 'var(--d-sys)' } as const
type Ring = keyof typeof RING_COLORS
const RINGS: Ring[] = ['move', 'points', 'steps']

/** Three rings, one inside the other: moving outside, steps inside. */
function RingSet({ r, size, width }: { r: DayRings; size: number; width: number }) {
  const gap = width * 0.25
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {RINGS.map((k, i) => {
        const radius = size / 2 - width / 2 - i * (width + gap)
        const around = 2 * Math.PI * radius
        const part = ringPart(r[k])
        const arc = (p: number, key: string) => p > 0 && (
          <circle key={key} cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={RING_COLORS[k]} strokeWidth={width} strokeLinecap="round"
            strokeDasharray={`${Math.max(0.001, Math.min(p, 0.9999)) * around} ${around}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        )
        return (
          <g key={k}>
            <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={RING_COLORS[k]} strokeOpacity=".2" strokeWidth={width} />
            {arc(Math.min(part, 1), 'once')}
            {part > 1 && arc(part - 1, 'again')}
          </g>
        )
      })}
    </svg>
  )
}

const RING_NAMES: Record<Ring, string> = { move: 'Move', points: 'Cardio points', steps: 'Steps' }
const value = (k: Ring, [v, goal]: [number | null, number]) => `${v === null ? '—' : num(v)} / ${num(goal)}${k === 'move' ? ' kcal' : ''}`

function GoalsSheet({ goals, auto, onClose, onSaved }: { goals: ActivityGoals; auto: number; onClose: () => void; onSaved: () => void }) {
  const [move, setMove] = useState(goals.move === null ? '' : String(goals.move))
  const [points, setPoints] = useState(String(goals.points))
  const [steps, setSteps] = useState(String(goals.steps))
  const [busy, setBusy] = useState(false)
  const next: ActivityGoals = { move: move.trim() ? Math.round(Number(move)) : null, points: Math.round(Number(points)), steps: Math.round(Number(steps)) }
  const ok = (next.move === null || (next.move >= 50 && next.move <= 5000)) && next.points >= 10 && next.points <= 2000 && next.steps >= 500 && next.steps <= 100_000
  const save = async (g: ActivityGoals | null) => {
    setBusy(true)
    try { await api.saveProfile({ activityGoals: g }); onSaved(); onClose() } finally { setBusy(false) }
  }
  const field = (label: string, v: string, set: (s: string) => void, unit: string, placeholder?: string) => (
    <Row plain title={label} right={<span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
      <input className="input num" inputMode="numeric" value={v} placeholder={placeholder} aria-label={label} onChange={e => set(e.target.value.replace(/\D/g, ''))} style={{ width: 90, textAlign: 'right' }} />
      <span className="small muted">{unit}</span></span>} />
  )
  return (
    <Sheet label={t('Goals')} onClose={onClose}>
      <div className="group">
        {field(t('Move'), move, setMove, move.trim() ? t('kcal a day') : t('kcal a day, auto'), num(auto))}
        {field(t('Cardio points'), points, setPoints, t('a week'))}
        {field(t('Steps'), steps, setSteps, t('a day'))}
      </div>
      <div className="small muted">{t('A minute of moderate activity is a point, a minute of vigorous two: 150 a week is what the WHO advises.')}</div>
      <button className="btn" disabled={busy || !ok} onClick={() => save(next)}>{t('Save')}</button>
      <button className="btn secondary" disabled={busy} onClick={() => save(null)}>{t('Usual goals')}</button>
      <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
    </Sheet>
  )
}

const pointsOf = (c: { curves: { points?: Point[] }[] }) => c.curves.flatMap(x => x.points ?? [])

export function ActivityRings() {
  const today = localDay(Date.now())
  const from7 = shiftDay(today, -6)
  const [picked, setPicked] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const data = useData(async () => {
    const none = { curves: [] }
    const [energy, sessions, profile, steps, walk, run, hc, hr] = await Promise.all([
      api.energy(tz(), shiftDay(today, -28), today), api.sessions({ from: new Date(from7 + 'T00:00:00').getTime(), limit: 1000 }), api.profile(),
      ...['steps', 'walk_min', 'run_min', 'steps_hc', 'hr'].map(metric => api.curves({ metric, from: from7, to: today }).catch(() => none)),
    ])
    const hours = hourPoints({ sessions: sessions.sessions, steps: pointsOf(steps), walkMin: pointsOf(walk), runMin: pointsOf(run), stepsHc: pointsOf(hc), hr: pointsOf(hr), age: profile.age ?? null })
    const points = dayPoints(hours, localDay)
    const goals = profile.activityGoals ?? DEFAULT_GOALS
    const auto = moveGoal({ ...goals, move: null }, energy.days.filter(d => d.day < today).map(d => d.activeKcal))
    const move = goals.move ?? auto
    const byDay = new Map(energy.days.map(d => [d.day, d]))
    const week = Array.from({ length: 7 }, (_, i) => shiftDay(from7, i)).map(day => dayRings(day, byDay.get(day), points.get(day) ?? 0, goals, move))
    return { goals, auto, week, weekPoints: week.reduce((n, r) => n + r.points[0], 0) }
  }, [today])
  const d = data.data
  if (!d) return null
  const r = d.week.find(x => x.day === picked) ?? d.week[d.week.length - 1]
  const letter = (day: string) => new Date(day + 'T12:00:00Z').toLocaleDateString(lang, { weekday: 'narrow', timeZone: 'UTC' })
  return (
    <Card className="appear">
      <div className="card-head"><span className="kicker">{r.day === today ? t('Today') : dayText(r.day)}</span>
        <button className="linklike" onClick={() => setEditing(true)}>{t('Goals')}</button></div>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
        <RingSet r={r} size={124} width={14} />
        <div className="stack" style={{ gap: 8, flex: 1, minWidth: 0 }}>
          {RINGS.map(k => (
            <div key={k}>
              <div className="small" style={{ color: RING_COLORS[k], fontWeight: 600 }}>{t(RING_NAMES[k])}</div>
              <div className="num">{value(k, r[k])}</div>
              {k === 'points' && <div className="small muted num">{t('Week {n} / {goal}', { n: num(d.weekPoints), goal: num(d.goals.points) })}</div>}
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
        {d.week.map(x => (
          <button key={x.day} className="linklike" onClick={() => setPicked(x.day)} aria-label={dayText(x.day)}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, opacity: x.day === r.day ? 1 : 0.65, padding: 0 }}>
            <RingSet r={x} size={36} width={4} />
            <span className="small" style={{ fontWeight: x.day === r.day ? 700 : 400 }}>{letter(x.day)}</span>
          </button>
        ))}
      </div>
      {editing && <GoalsSheet goals={d.goals} auto={d.auto} onClose={() => setEditing(false)} onSaved={data.reload} />}
    </Card>
  )
}
