// Activity: the training sessions (Health Connect's from any app, and later the sister apps' own) and each day's steps
// and active energy. The week on top, the steps on a chart, the sessions by week below; one opens with all it has.

import { useEffect, useState } from 'react'
import { api, type Session, type Sport } from '../api.ts'
import { lang, num, t, tn } from '../i18n.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Chips, Empty, Row, Screen, Spinner, Tile, useData, lit } from '../components/ui.tsx'
import { TrendChart } from '../components/TrendChart.tsx'
import { useRange } from './History.tsx'
import { whenText } from '../lib/describe.ts'
import { distanceText, durationText, paceText, SPORT_COLORS, SPORT_ICONS, SPORT_NAMES } from '../lib/activityText.tsx'
import { originName, SPORTS } from '../../../core/sessions.ts'
import { ACTIVITY_FACTORS, DEFAULT_LEVEL } from '../../../core/energy.ts'
import { isNative } from '../lib/native.ts'
import { linkTo } from '../router.ts'
import { ActivityCalendar } from './ActivityCalendar.tsx'

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const localDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(ms)

/** What a session says in a list: its time, and the one or two numbers that matter for its sport. */
function sessionSub(s: Session) {
  const parts = [whenText(s.start), durationText(s.end - s.start)]
  if (s.distanceM) parts.push(distanceText(s.distanceM))
  if (s.sport === 'strength' && typeof s.details.volumeKg === 'number') parts.push(`${num(s.details.volumeKg as number)} kg`)
  if (s.kcal) parts.push(`${Math.round(s.kcal)} kcal`)
  return parts.join(' · ')
}

export const sessionTitle = (s: Session) => s.title || t(SPORT_NAMES[s.sport])

export function SessionRow({ s, onOpen }: { s: Session; onOpen: () => void }) {
  const I = SPORT_ICONS[s.sport]
  return <Row icon={<I />} color={SPORT_COLORS[s.sport]} title={sessionTitle(s)} sub={sessionSub(s)} onClick={onOpen} />
}

/** One session, everything it has, and where it came from. Deleting it here leaves its app alone. */
export function SessionSheet({ s, onClose, onDeleted }: { s: Session; onClose: () => void; onDeleted: (ids: string[]) => void }) {
  const [busy, setBusy] = useState(false)
  const lines: [string, string][] = [[t('Duration'), durationText(s.end - s.start)]]
  if (s.distanceM) lines.push([t('Distance'), distanceText(s.distanceM)])
  const pace = paceText(s)
  if (pace) lines.push([t('Pace'), pace])
  if (s.elevGainM) lines.push([t('Climb'), `${Math.round(s.elevGainM)} m`])
  if (s.kcal) lines.push([t('Active energy'), `${Math.round(s.kcal)} kcal`])
  if (s.totalKcal) lines.push([t('Total energy'), `${Math.round(s.totalKcal)} kcal`])
  if (s.hrAvg) lines.push([t('Heart rate'), `${Math.round(s.hrAvg)} ${t('bpm')}${s.hrMax ? ` · ${t('max {n}', { n: Math.round(s.hrMax) })}` : ''}`])
  const d = s.details as Record<string, unknown>
  if (typeof d.volumeKg === 'number') lines.push([t('Volume'), `${num(d.volumeKg)} kg`])
  if (typeof d.sets === 'number') lines.push([t('Sets'), String(d.sets)])
  if (typeof d.runs === 'number') lines.push([t('Runs'), String(d.runs)])
  if (typeof d.verticalM === 'number') lines.push([t('Vertical'), `${num(d.verticalM)} m`])
  if (typeof d.topSpeedKmh === 'number') lines.push([t('Top speed'), `${num(d.topSpeedKmh, 1)} km/h`])
  if (typeof d.resort === 'string') lines.push([t('Resort'), d.resort])
  const from = s.source === 'healthconnect' ? `Health Connect${s.origin ? ` · ${originName(s.origin)}` : ''}` : originName(`com.toniheredia.${s.source}`) ?? s.source
  lines.push([t('Source'), s.source === 'opengym' ? 'openGym' : from])
  const remove = async () => {
    if (!confirm(t('Delete this session from openHealth? Its own app keeps it.'))) return
    setBusy(true)
    try { const r = await api.deleteSessions([s.id]); onDeleted(r.deleted); onClose() } finally { setBusy(false) }
  }
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet appear" onClick={e => e.stopPropagation()} role="dialog" aria-label={sessionTitle(s)}>
        <div className="stack">
          <div>
            <div className="small muted">{t(SPORT_NAMES[s.sport])} · {whenText(s.start)}</div>
            <div className="reading"><span className="big" style={{ fontSize: 28 }}>{sessionTitle(s)}</span></div>
          </div>
          <div className="group">{lines.map(([k, v]) => <Row key={k} plain title={k} value={v} />)}</div>
          <button className="btn danger" disabled={busy} onClick={remove}><Icon.trash />{t('Delete')}</button>
          <button className="linklike" onClick={onClose}>{t('Done')}</button>
        </div>
      </div>
    </div>
  )
}

/** Monday to Sunday, newest first. */
function byWeek(list: Session[]) {
  const out: { key: string; label: string; items: Session[] }[] = []
  for (const s of list) {
    const d = new Date(s.start)
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6)
    const f = (x: Date) => x.toLocaleDateString(lang, { day: 'numeric', month: 'short', ...(x.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
    const key = monday.toDateString()
    const last = out[out.length - 1]
    if (last?.key === key) last.items.push(s)
    else out.push({ key, label: `${f(monday)} – ${f(sunday)}`, items: [s] })
  }
  return out
}

export function Activity() {
  const { from, to, chips } = useRange('activity', '30')
  const [sport, setSport] = useState<Sport | 'all'>('all')
  const [open, setOpen] = useState<Session | null>(null)
  const [shown, setShown] = useState(60)
  const [undo, setUndo] = useState<string[] | null>(null)
  const week = useData(() => api.activity(tz()))
  const list = useData(() => api.sessions({ from, to, limit: 1000 }), [from, to])
  const days = useData(() => api.energy(tz(), from !== undefined ? localDay(from) : undefined, localDay(to)), [from, to])
  useEffect(() => {
    if (!undo) return
    const id = setTimeout(() => setUndo(null), 8000)
    return () => clearTimeout(id)
  }, [undo])
  const reload = () => { list.reload(); week.reload() }

  const all = list.data?.sessions ?? []
  const present = SPORTS.filter(x => all.some(s => s.sport === x))
  const sessions = sport === 'all' ? all : all.filter(s => s.sport === sport)
  const steps = (days.data?.days ?? []).filter(d => d.steps !== null)
  const energy = (days.data?.days ?? []).filter(d => d.totalKcal !== null || d.activeKcal !== null)
  const w = week.data?.week
  const nothing = list.data && days.data && !all.length && !steps.length

  let rows = 0
  const groups = byWeek(sessions).filter(g => { const ok = rows < shown; rows += g.items.length; return ok })

  return (
    <Screen title={t('Activity')}>
      {chips}
      {(!list.data || !days.data) && !list.error && <Spinner />}
      {list.error && <Card><div className="error">{t('Could not load. Try again.')}</div></Card>}
      {nothing && (
        <Empty icon={<Icon.activity />} title={t('No sessions yet')}
          text={isNative ? t('Turn on Health Connect in You and allow activity: the workouts of openGym, openRunning, your watch and other apps come in, with your steps.')
            : t('They come from the phone app, through Health Connect: openGym, openRunning, your watch and other apps.')} />
      )}
      {w && (w.sessions > 0 || w.steps !== null) && (
        <Card className="appear">
          <div className="card-head"><span className="kicker" style={{ color: 'var(--green)' }}>{t('Last 7 days')}</span></div>
          <div className="row3">
            <Tile label={t('Sessions')} value={w.sessions} />
            <Tile label={t('Time')} value={durationText(w.minutes * 60_000)} />
            {w.steps !== null ? <Tile label={t('Steps a day')} value={num(w.steps)} /> : <Tile label={t('Active energy')} value={num(w.kcal)} unit="kcal" />}
          </div>
          {(w.activeKcal !== null || w.totalKcal !== null) && (
            <div className="row2" style={{ marginTop: 8 }}>
              <Tile label={t('Active a day')} value={w.activeKcal !== null ? num(w.activeKcal) : '—'} unit="kcal" />
              <Tile label={t('Total a day')} value={w.totalKcal !== null ? (w.totalEstimated ? '≈ ' : '') + num(w.totalKcal) : '—'} unit="kcal" />
            </div>
          )}
          {w.bySport.length > 0 && (
            <div className="sport-split">
              {w.bySport.map(b => (
                <span key={b.sport} className="small"><i style={{ background: SPORT_COLORS[b.sport] }} />{t(SPORT_NAMES[b.sport])} <span className="muted num">{durationText(b.minutes * 60_000)}</span></span>
              ))}
            </div>
          )}
        </Card>
      )}
      <ActivityCalendar />
      {energy.length > 1 && (
        <Card>
          <div className="card-head"><span className="kicker" style={{ color: 'var(--orange)' }}>{t('Energy')}</span>
            <span className="small muted num">kcal</span></div>
          <TrendChart height={150} from={from} to={to} unit="kcal" series={[
            { name: t('Total'), color: 'var(--orange)', dots: true, line: true, digits: 0, points: energy.filter(d => d.totalKcal !== null).map(d => ({ x: new Date(d.day + 'T12:00:00').getTime(), y: d.totalKcal! })) },
            { name: t('Active'), color: 'var(--red)', dots: true, line: true, digits: 0, points: energy.filter(d => d.activeKcal !== null).map(d => ({ x: new Date(d.day + 'T12:00:00').getTime(), y: d.activeKcal! })) },
          ]} />
          {energy.some(d => d.totalEstimated) && week.data?.bmr && (
            <div className="small muted" style={{ marginTop: 8 }}>
              {t('≈ estimated: basal {bmr} kcal ({source}) × {factor} for your day, plus the sessions. Change your day in You.', {
                bmr: num(week.data.bmr.kcal), source: week.data.bmr.source === 'lean' ? t('your lean mass') : week.data.bmr.source === 'scale' ? t('the scale') : t('a formula'),
                factor: num(ACTIVITY_FACTORS[week.data.activityLevel ?? DEFAULT_LEVEL], 2),
              })}
            </div>
          )}
        </Card>
      )}
      {steps.length > 1 && (
        <Card>
          <div className="card-head"><span className="kicker" style={{ color: 'var(--teal)' }}>{t('Steps')}</span>
            <span className="small muted num">{t('{n} a day', { n: num(steps.reduce((a, d) => a + (d.steps ?? 0), 0) / steps.length) })}</span></div>
          <TrendChart height={140} from={from} to={to} series={[
            { name: t('Steps'), color: 'var(--teal)', dots: true, line: false, digits: 0, points: steps.map(d => ({ x: new Date(d.day + 'T12:00:00').getTime(), y: d.steps! })) },
          ]} />
        </Card>
      )}
      {present.length > 1 && (
        <Chips value={sport} onChange={setSport} options={[{ value: 'all' as const, label: t('All') }, ...present.map(x => ({ value: x, label: t(SPORT_NAMES[x]) }))]} />
      )}
      {groups.map(g => (
        <div key={g.key}>
          <div className="group-title split">
            <span>{g.label}</span>
            <span className="num">{tn(g.items.length, '{n} session', '{n} sessions')} · {durationText(g.items.reduce((a, s) => a + s.end - s.start, 0))}</span>
          </div>
          <div className="group">{g.items.map(s => <SessionRow key={s.id} s={s} onOpen={() => setOpen(s)} />)}</div>
        </div>
      ))}
      {rows > shown && <button className="linklike" onClick={() => setShown(n => n + 100)}>{t('Show more')}</button>}
      {open && <SessionSheet s={open} onClose={() => setOpen(null)} onDeleted={ids => { setUndo(ids); reload() }} />}
      {undo && (
        <div className="toast undo" role="status">
          {t('Session deleted')}
          <button className="linklike" onClick={async () => { await api.restoreSessions(undo).catch(() => {}); setUndo(null); reload() }}>{t('Undo')}</button>
        </div>
      )}
    </Screen>
  )
}

/** On Today: the day's sessions, steps and active energy, and the week in a line. Nothing when there is nothing. */
export function ActivityToday() {
  const a = useData(() => api.activity(tz()))
  const [open, setOpen] = useState<Session | null>(null)
  const d = a.data
  if (!d || (!d.week.sessions && d.today.steps === null && d.today.totalKcal === null)) return null
  return (
    <Card className="appear lit" style={lit('var(--green)')}>
      <div className="card-head">
        <span className="kicker" style={{ color: 'var(--green)' }}>{t('Activity')}</span>
        <a className="linklike" style={{ fontSize: 14 }} {...linkTo('/activity')}>{t('See all')}</a>
      </div>
      {d.today.steps !== null && (
        <div className="reading"><span className="big">{num(d.today.steps)}</span><span className="unit">{t('steps')}</span></div>
      )}
      {(d.today.activeKcal !== null || d.today.totalKcal !== null) && (
        <div className="small" style={{ marginTop: 2 }}>
          {d.today.activeKcal !== null && <><span className="num" style={{ fontWeight: 600 }}>{num(d.today.activeKcal)}</span> <span className="muted">{t('kcal active')}</span></>}
          {d.today.activeKcal !== null && d.today.totalKcal !== null && <span className="muted"> · </span>}
          {d.today.totalKcal !== null && <><span className="num" style={{ fontWeight: 600 }}>{d.today.totalEstimated ? '≈ ' : ''}{num(d.today.totalKcal)}</span> <span className="muted">{t('kcal in all so far')}</span></>}
        </div>
      )}
      {d.today.sessions.length > 0 && (
        <div className="group" style={{ marginTop: 8 }}>{d.today.sessions.map(s => <SessionRow key={s.id} s={s} onOpen={() => setOpen(s)} />)}</div>
      )}
      <div className="small muted" style={{ marginTop: 8 }}>
        {t('Last 7 days')}: {tn(d.week.sessions, '{n} session', '{n} sessions')}{d.week.minutes ? ` · ${durationText(d.week.minutes * 60_000)}` : ''}
      </div>
      {open && <SessionSheet s={open} onClose={() => setOpen(null)} onDeleted={() => a.reload()} />}
    </Card>
  )
}
