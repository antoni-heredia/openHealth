// Activity by day: a month on a calendar (a dot per sport done, the day shaded by its active energy) and a day's sheet
// with everything in it: steps, active and total energy, the sessions, the weigh-in and the blood pressure.

import { useMemo, useState } from 'react'
import { api, type Measurement, type Session } from '../api.ts'
import { lang, num, t, tn } from '../i18n.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Tile, useData } from '../components/ui.tsx'
import { durationText, SPORT_COLORS, SPORT_NAMES } from '../lib/activityText.tsx'
import { SessionRow, SessionSheet } from './Activity.tsx'
import { ReadingRow, ReadingSheet } from './Reading.tsx'
import { dayOf } from '../../../core/measurements.ts'
import { SPORTS, type Sport } from '../../../core/sessions.ts'
import type { DayEnergy } from '../../../core/energy.ts'

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const pad = (n: number) => String(n).padStart(2, '0')
const key = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`

/** The days of a month on a Monday-first grid, with the blanks before the 1st. */
function monthGrid(y: number, m: number) {
  const first = new Date(y, m, 1)
  const blanks = (first.getDay() + 6) % 7
  const days = new Date(y, m + 1, 0).getDate()
  return [...Array(blanks).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)] as (number | null)[]
}

interface Day { day: string; sessions: Session[]; energy: DayEnergy | null; readings: Measurement[] }

export function ActivityCalendar() {
  const now = new Date()
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() })
  const [open, setOpen] = useState<string | null>(null)
  const from = new Date(ym.y, ym.m, 1).getTime()
  const to = new Date(ym.y, ym.m + 1, 1).getTime() - 1
  const first = key(ym.y, ym.m, 1)
  const last = key(ym.y, ym.m, new Date(ym.y, ym.m + 1, 0).getDate())
  const data = useData(async () => {
    const [s, e, r] = await Promise.all([
      api.sessions({ from: from - 86400_000, to: to + 86400_000, limit: 1000 }),
      api.energy(tz(), first, last),
      api.measurements({ from, to, limit: 1000 }),
    ])
    return { sessions: s.sessions, energy: e.days, readings: r.measurements }
  }, [ym.y, ym.m])

  // Everything by its day where it happened
  const days = useMemo(() => {
    const out = new Map<string, Day>()
    const get = (d: string) => { let x = out.get(d); if (!x) out.set(d, (x = { day: d, sessions: [], energy: null, readings: [] })); return x }
    for (const s of data.data?.sessions ?? []) { const d = dayOf(s.start, s.tz || tz()); if (d >= first && d <= last) get(d).sessions.push(s) }
    for (const e of data.data?.energy ?? []) get(e.day).energy = e
    for (const m of data.data?.readings ?? []) get(dayOf(m.at, m.tz || tz())).readings.push(m)
    for (const x of out.values()) x.sessions.sort((a, b) => a.start - b.start)
    return out
  }, [data.data, first, last])

  const maxActive = Math.max(1, ...[...days.values()].map(d => d.energy?.activeKcal ?? 0))
  const today = dayOf(Date.now(), tz())
  const monday = new Date(2024, 0, 1) // a Monday: the weekday initials in the person's language
  const initials = Array.from({ length: 7 }, (_, i) => new Date(monday.getFullYear(), 0, 1 + i).toLocaleDateString(lang, { weekday: 'narrow' }))
  const title = new Date(ym.y, ym.m, 1).toLocaleDateString(lang, { month: 'long', year: 'numeric' })
  const move = (n: number) => setYm(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() } })
  const inMonth = [...days.values()]
  const sessions = inMonth.flatMap(d => d.sessions)
  const used = SPORTS.filter(s => sessions.some(x => x.sport === s))

  return (
    <Card>
      <div className="cal-head">
        <button className="icon-btn small" aria-label={t('Previous month')} onClick={() => move(-1)}><Icon.back /></button>
        <div className="cal-title">{title.charAt(0).toUpperCase() + title.slice(1)}</div>
        <button className="icon-btn small" aria-label={t('Next month')} disabled={ym.y === now.getFullYear() && ym.m === now.getMonth()} onClick={() => move(1)}><Icon.chevron /></button>
      </div>
      <div className="cal-grid" role="grid">
        {initials.map((d, i) => <div key={'h' + i} className="cal-dow">{d}</div>)}
        {monthGrid(ym.y, ym.m).map((d, i) => {
          if (d === null) return <div key={'b' + i} />
          const k = key(ym.y, ym.m, d)
          const x = days.get(k)
          const sports = [...new Set(x?.sessions.map(s => s.sport) ?? [])]
          const share = (x?.energy?.activeKcal ?? 0) / maxActive
          const future = k > today
          return (
            <button key={k} className={'cal-day' + (k === today ? ' today' : '') + (future ? ' future' : '')} disabled={future}
              style={{ background: share > 0 ? `color-mix(in srgb, var(--green) ${Math.round(8 + share * 30)}%, transparent)` : undefined }}
              aria-label={new Date(ym.y, ym.m, d).toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' }) + (sports.length ? ': ' + sports.map(s => t(SPORT_NAMES[s])).join(', ') : '')}
              onClick={() => setOpen(k)}>
              <span className="num">{d}</span>
              <span className="cal-dots">{sports.slice(0, 3).map(s => <i key={s} style={{ background: SPORT_COLORS[s] }} />)}</span>
            </button>
          )
        })}
      </div>
      {sessions.length > 0 && (
        <div className="small muted" style={{ marginTop: 10 }}>
          {tn(sessions.length, '{n} session', '{n} sessions')} · {durationText(sessions.reduce((a, s) => a + s.end - s.start, 0))}
          {' · '}{t('{n} days with training', { n: inMonth.filter(d => d.sessions.length).length })}
        </div>
      )}
      {used.length > 0 && (
        <div className="sport-split">{used.map(s => <span key={s} className="small"><i style={{ background: SPORT_COLORS[s] }} />{t(SPORT_NAMES[s])}</span>)}</div>
      )}
      {open && <DaySheet day={days.get(open) ?? { day: open, sessions: [], energy: null, readings: [] }} onClose={() => setOpen(null)} onChanged={data.reload} />}
    </Card>
  )
}

/** One day: its numbers, its sessions (each opens), its weigh-in and blood pressure. */
function DaySheet({ day, onClose, onChanged }: { day: Day; onClose: () => void; onChanged: () => void }) {
  const [session, setSession] = useState<Session | null>(null)
  const [reading, setReading] = useState<Measurement | null>(null)
  const e = day.energy
  const date = new Date(day.day + 'T12:00:00').toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const trained = day.sessions.reduce((a, s) => a + s.end - s.start, 0)
  const bySport = new Map<Sport, number>()
  for (const s of day.sessions) bySport.set(s.sport, (bySport.get(s.sport) ?? 0) + s.end - s.start)
  const distance = day.sessions.reduce((a, s) => a + (s.distanceM ?? 0), 0)
  const hr = day.sessions.filter(s => s.hrAvg)
  const nothing = !day.sessions.length && !day.readings.length && !e
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet appear" onClick={ev => ev.stopPropagation()} role="dialog" aria-label={date}>
        <div className="stack">
          <h3 style={{ margin: 0 }}>{date.charAt(0).toUpperCase() + date.slice(1)}</h3>
          {nothing && <div className="muted">{t('Nothing this day')}</div>}
          {e && (
            <div className="row3">
              <Tile label={t('Steps')} value={e.steps !== null ? num(e.steps) : '—'} />
              <Tile label={t('Active')} value={e.activeKcal !== null ? num(e.activeKcal) : '—'} unit="kcal" />
              <Tile label={t('Total')} value={e.totalKcal !== null ? (e.totalEstimated ? '≈ ' : '') + num(e.totalKcal) : '—'} unit="kcal" />
            </div>
          )}
          {e?.totalEstimated && e.bmrKcal !== null && (
            <div className="small muted">{t('≈ basal {bmr} kcal × your day, plus the sessions', { bmr: num(e.bmrKcal) })}</div>
          )}
          {day.sessions.length > 0 && (
            <>
              <div className="row3">
                <Tile label={t('Training')} value={durationText(trained)} />
                {distance > 0 && <Tile label={t('Distance')} value={num(distance / 1000, 1)} unit="km" />}
                {hr.length > 0 && <Tile label={t('Heart rate')} value={Math.round(hr.reduce((a, s) => a + s.hrAvg! * (s.end - s.start), 0) / hr.reduce((a, s) => a + s.end - s.start, 0))} unit={t('bpm')} />}
              </div>
              {bySport.size > 1 && (
                <div className="sport-split" style={{ marginTop: 0 }}>
                  {[...bySport].map(([s, ms]) => <span key={s} className="small"><i style={{ background: SPORT_COLORS[s] }} />{t(SPORT_NAMES[s])} <span className="muted num">{durationText(ms)}</span></span>)}
                </div>
              )}
              <div className="group">{day.sessions.map(s => <SessionRow key={s.id} s={s} onOpen={() => setSession(s)} />)}</div>
            </>
          )}
          {day.readings.length > 0 && (
            <div className="group">{day.readings.sort((a, b) => a.at - b.at).map(m => <ReadingRow key={m.id} m={m} onOpen={() => setReading(m)} />)}</div>
          )}
          <button className="linklike" onClick={onClose}>{t('Done')}</button>
        </div>
      </div>
      {session && <div onClick={ev => ev.stopPropagation()}><SessionSheet s={session} onClose={() => setSession(null)} onDeleted={() => { setSession(null); onChanged(); onClose() }} /></div>}
      {reading && <div onClick={ev => ev.stopPropagation()}><ReadingSheet m={reading} onClose={() => setReading(null)} onChanged={() => { onChanged(); onClose() }} /></div>}
    </div>
  )
}
