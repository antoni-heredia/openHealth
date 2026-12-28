// Weight, Blood pressure, and the resting heart rate and the oxygen that are typed in or come from Health Connect: the
// readings over a range (a month, three, a year, all), on a chart and in a list.

import { useEffect, useState } from 'react'
import { api, type Measurement, type MeasurementType } from '../api.ts'
import { useSession } from '../context.ts'
import { goBack, linkTo } from '../router.ts'
import { lang, num, t, tn } from '../i18n.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Chips, Empty, Group, Row, Screen, Spinner, Tile, useData } from '../components/ui.tsx'
import { TrendChart } from '../components/TrendChart.tsx'
import { ageOn, bpAverage, bpCategory, fatRanges, HOME_LIMIT, trendDays } from '../../../core/health.ts'
import type { BpValue, WeightValue } from '../../../core/measurements.ts'
import { BP_NAMES, bpColor, RANGE_NAMES, TYPE_NAMES, weightIn, weightText, weightUnit, whenText } from '../lib/describe.ts'
import { CompositionCard, METRICS, metricText, type Metric } from '../components/Composition.tsx'
import { ShareSheet } from '../components/ShareSheet.tsx'
import type { ChartCard, Ink } from '../lib/shareCard.ts'
import { useToast } from '../components/ui.tsx'
import { ReadingRow, ReadingSheet, Tick } from './Reading.tsx'
import { Fab, TYPE_COLORS, TYPE_ICONS } from './Add.tsx'
import { VITAL_NAMES } from '../lib/bandText.ts'
import { DIRECTION_ARROWS, DIRECTION_NAMES, direction, useChartNumbers } from '../lib/chartNumbers.ts'

const DAY = 86400_000
const WARM_UP = 60 * DAY
const startOfDay = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime() }
type Range = '30' | '90' | '365' | 'all' | 'dates'

const INK: Record<Metric, Ink> = { kg: 'weight', fatPct: 'fat', muscleKg: 'muscle', waterPct: 'water', visceralFat: 'visceral', boneKg: 'bone' }

/** "22 Sep – 21 Dec 2026": the range a card shows. */
export function rangeText(from: number, to: number) {
  const f = (ms: number, y: boolean) => new Date(ms).toLocaleDateString(lang, { day: 'numeric', month: 'short', ...(y ? { year: 'numeric' } : {}) })
  return `${f(from, new Date(from).getFullYear() !== new Date(to).getFullYear())} – ${f(to, true)}`
}

const shareButton = (onClick: () => void) => (
  <button className="icon-btn small chart-share" aria-label={t('Share')} onClick={onClick}><Icon.share /></button>
)

function useReadings(type: MeasurementType, from: number | undefined, to: number) {
  return useData(() => api.measurements({ type, from, to, limit: 1000 }), [type, from, to])
}

const day = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const startOf = (d: string) => new Date(d + 'T00:00:00').getTime()
const endOf = (d: string) => new Date(d + 'T23:59:59.999').getTime()

/**
 * The range a screen shows: the last month, three, a year, everything, or dates of your own (kept per screen, on this
 * device). Answers from (undefined: from the start), to, its name for a share card, and the chips to change it.
 */
export function useRange(screen: string, dflt: Range) {
  const key = `oh.range.${screen}`
  const kept = (() => { try { return JSON.parse(localStorage.getItem(key) || 'null') } catch { return null } })()
  const [range, setRangeState] = useState<Range>(kept?.range ?? dflt)
  const today = day(Date.now())
  const [dates, setDatesState] = useState<{ from: string; to: string }>(kept?.dates ?? { from: day(Date.now() - 30 * DAY), to: today })
  const save = (r: Range, d: { from: string; to: string }) => { try { localStorage.setItem(key, JSON.stringify({ range: r, dates: d })) } catch { /* private mode */ } }
  const setRange = (r: Range) => { setRangeState(r); save(r, dates) }
  const setDates = (d: { from: string; to: string }) => {
    // Typed the other way round: swapped, so the range is never empty
    const next = d.from > d.to ? { from: d.to, to: d.from } : d
    setDatesState(next); save(range, next)
  }
  const now = Date.now()
  // "Now" is kept to the minute, so the readings are not asked for again on every redraw
  const nowMin = Math.floor(now / 60_000) * 60_000 + 59_999
  const from = range === 'dates' ? startOf(dates.from) : range === 'all' ? undefined : nowMin - Number(range) * DAY
  const to = range === 'dates' ? Math.min(endOf(dates.to), nowMin) : nowMin
  const name = range === 'dates' ? rangeText(startOf(dates.from), endOf(dates.to)) : t(RANGE_NAMES[range])
  const chips = (
    <>
      <Chips value={range} onChange={setRange} options={[
        { value: '30', label: t('Month') }, { value: '90', label: t('3 months') }, { value: '365', label: t('Year') }, { value: 'all', label: t('All') },
        { value: 'dates', label: t('Dates') },
      ]} />
      {range === 'dates' && (
        <div className="date-range">
          <label className="field"><span>{t('From')}</span>
            <input className="input" type="date" value={dates.from} max={today} onChange={e => e.target.value && setDates({ ...dates, from: e.target.value })} />
          </label>
          <label className="field"><span>{t('To')}</span>
            <input className="input" type="date" value={dates.to} max={today} onChange={e => e.target.value && setDates({ ...dates, to: e.target.value })} />
          </label>
        </div>
      )}
    </>
  )
  return { range, from, to, name, chips, custom: range === 'dates' }
}

type Grouping = 'week' | 'month'

/** The readings by month, or by week (Monday to Sunday), newest first, each with its own label and mean. */
function groupsOf(list: Measurement[], by: Grouping) {
  const out: { key: string; label: string; items: Measurement[] }[] = []
  for (const m of list) {
    const d = new Date(m.at)
    let key: string, label: string
    if (by === 'month') {
      key = `${d.getFullYear()}-${d.getMonth()}`
      label = d.toLocaleDateString(lang, { month: 'long', year: 'numeric' })
    } else {
      const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
      const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6)
      key = monday.toDateString()
      const f = (x: Date) => x.toLocaleDateString(lang, { day: 'numeric', month: 'short', ...(x.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
      label = `${f(monday)} – ${f(sunday)}`
    }
    const last = out[out.length - 1]
    if (last?.key === key) last.items.push(m)
    else out.push({ key, label: label.charAt(0).toUpperCase() + label.slice(1), items: [m] })
  }
  return out
}

/** The mean of a group, as the list's heading says it. */
function meanText(items: Measurement[], imperial: boolean) {
  if (items[0]?.type === 'weight') return weightText(items.reduce((a, m) => a + (m.value as WeightValue).kg, 0) / items.length, imperial)
  if (items[0]?.type === 'bp') {
    const v = items.map(m => m.value as BpValue)
    return `${Math.round(v.reduce((a, x) => a + x.sys, 0) / v.length)}/${Math.round(v.reduce((a, x) => a + x.dia, 0) / v.length)}`
  }
  if (items[0]?.type === 'spo2') return `${num(items.reduce((a, m) => a + single(m), 0) / items.length, 0)} %`
  return `${num(items.reduce((a, m) => a + single(m), 0) / items.length, 0)} ${t('bpm')}`
}
/** The number of a reading that has only one. */
const single = (m: Measurement) => (m.type === 'spo2' ? (m.value as { pct: number }).pct : (m.value as { bpm: number }).bpm)

/**
 * The readings, grouped by month or week. Select some (one by one, or a whole week or month) to delete them; an undo
 * stays a few seconds after.
 */
function List({ list, reload }: { list: Measurement[]; reload: () => void }) {
  const { imperial } = useSession()
  const [open, setOpen] = useState<Measurement | null>(null)
  const [shown, setShown] = useState(40)
  const [by, setBy] = useState<Grouping>('month')
  const [selecting, setSelecting] = useState(false)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [undo, setUndo] = useState<{ ids: string[]; at: number } | null>(null)
  useEffect(() => {
    if (!undo) return
    const id = setTimeout(() => setUndo(null), 8000)
    return () => clearTimeout(id)
  }, [undo])

  const groups = groupsOf(list, by)
  const toggle = (ids: string[], on: boolean) => setSel(s => { const n = new Set(s); for (const id of ids) on ? n.add(id) : n.delete(id); return n })
  const stop = () => { setSelecting(false); setSel(new Set()) }
  const remove = async () => {
    if (!sel.size || !confirm(tn(sel.size, 'Delete {n} reading?', 'Delete {n} readings?'))) return
    setBusy(true)
    try {
      const r = await api.deleteMeasurements({ ids: [...sel] })
      setUndo({ ids: r.deleted, at: Date.now() })
      stop(); reload()
    } finally { setBusy(false) }
  }
  const restore = async () => {
    if (!undo) return
    await api.restoreMeasurements(undo.ids).catch(() => {})
    setUndo(null); reload()
  }

  // As many groups as fit the rows shown; a group is never cut in two
  let rows = 0
  const visible = groups.filter(g => { const ok = rows < shown; rows += g.items.length; return ok })
  return (
    <>
      <div className="list-head">
        <div className="group-title" style={{ margin: 0 }}>{t('Readings')}</div>
        <div className="list-tools">
          <div className="seg small-seg">
            {(['week', 'month'] as Grouping[]).map(g => <button key={g} className={by === g ? 'on' : ''} onClick={() => setBy(g)}>{g === 'week' ? t('Weeks') : t('Months')}</button>)}
          </div>
          <button className="linklike" onClick={() => (selecting ? stop() : setSelecting(true))}>{selecting ? t('Cancel') : t('Select')}</button>
        </div>
      </div>
      {visible.map(g => {
        const ids = g.items.map(m => m.id)
        const all = ids.every(id => sel.has(id))
        return (
          <div key={g.key}>
            <div className="group-title split">
              {selecting
                ? <button className="group-pick" onClick={() => toggle(ids, !all)}><Tick on={all} />{g.label}</button>
                : <span>{g.label}</span>}
              <span className="num">{tn(g.items.length, '{n} reading', '{n} readings')} · {meanText(g.items, imperial)}</span>
            </div>
            <div className="group pairs">
              {g.items.map(m => <ReadingRow key={m.id} m={m} selecting={selecting} selected={sel.has(m.id)} onOpen={() => (selecting ? toggle([m.id], !sel.has(m.id)) : setOpen(m))} />)}
            </div>
          </div>
        )
      })}
      {rows > shown && <button className="linklike" onClick={() => setShown(n => n + 80)}>{t('Show more')}</button>}
      {selecting && (
        <div className="sticky-foot select-foot">
          <div>
            <button className="btn danger" disabled={!sel.size || busy} onClick={remove}><Icon.trash />{sel.size ? tn(sel.size, 'Delete {n} reading', 'Delete {n} readings') : t('Choose readings')}</button>
          </div>
        </div>
      )}
      {undo && (
        <div className="toast undo" role="status">
          {tn(undo.ids.length, '{n} reading deleted', '{n} readings deleted')}
          <button className="linklike" onClick={restore}>{t('Undo')}</button>
        </div>
      )}
      {open && <ReadingSheet m={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </>
  )
}

const noon = (day: string) => new Date(day + 'T12:00:00Z').getTime()

export function Weight() {
  const { imperial, profile } = useSession()
  const R = useRange('weight', '90')
  const [metric, setMetric] = useState<Metric>('kg')
  // Two months before the range too: the trend has warmed up by the time the range starts, it does not start from its
  // first weigh-in
  const data = useReadings('weight', R.from === undefined ? undefined : R.from - WARM_UP, R.to)
  const before = data.data?.measurements ?? []
  const list = R.from === undefined ? before : before.filter(m => m.at >= R.from!)
  const from = R.from
  const hasComposition = list.some(m => (m.value as WeightValue).fatPct !== undefined)
  const shown: Metric = hasComposition || metric === 'kg' ? metric : 'kg'
  const days = trendDays(before, m => (m.value as unknown as Record<string, number | undefined>)[shown]).filter(d => from === undefined || noon(d.day) >= startOfDay(from))
  const last = days.at(-1)
  const first = days[0]
  // The big number is the latest reading itself; the trend goes small under it
  const latestValue = list.map(m => (m.value as unknown as Record<string, number | undefined>)[shown]).find(v => v !== undefined) ?? last?.value
  const kgish = shown === 'kg' || shown === 'muscleKg' || shown === 'boneKg'
  const conv = (v: number) => (kgish ? weightIn(v, imperial) : v)
  const unit = kgish ? weightUnit(imperial) : shown === 'visceralFat' ? '' : '%'
  const age = ageOn(profile?.birthDate)
  const fr = fatRanges(profile?.sex, age)
  const refs = shown === 'kg' && profile?.goalWeightKg ? [{ y: weightIn(profile.goalWeightKg, imperial), label: t('Goal'), color: 'var(--green)' }]
    : shown === 'fatPct' && fr ? [{ y: fr[1], label: t('Healthy up to {n} %', { n: fr[1] }), color: 'var(--lv-healthy)' }]
    : shown === 'visceralFat' ? [{ y: 10, label: t('High from 10'), color: 'var(--lv-high)' }] : []
  const metrics = (Object.keys(METRICS) as Metric[]).filter(k => k === 'kg' || list.some(m => (m.value as unknown as Record<string, unknown>)[k] !== undefined))
  const [sharing, setSharing] = useState(false)
  const [toast, say] = useToast()
  // Without numbers: which way the trend went over the range, steady within what counts as a real change for the measure
  const [numbers] = useChartNumbers()
  const STEADY: Record<Metric, number> = { kg: 0.3, fatPct: 0.3, muscleKg: 0.3, waterPct: 0.3, visceralFat: 0.5, boneKg: 0.05 }
  const way = direction(last && first ? last.trend - first.trend : 0, STEADY[shown])
  const card = (): ChartCard | null => {
    if (!last || !first) return null
    const d = last.trend - first.trend
    const start = from ?? noon(first.day)
    const latest = list[0]?.value as WeightValue | undefined
    const figures: [string, string][] = shown === 'kg'
      ? [[t('Change'), `${d > 0 ? '+' : d < 0 ? '−' : ''}${metricText('kg', Math.abs(d), imperial)}`], ...(latest?.fatPct !== undefined ? [[t('Body fat'), metricText('fatPct', latest.fatPct, imperial)] as [string, string]] : []),
        ...(latest?.muscleKg !== undefined ? [[t('Muscle'), metricText('muscleKg', latest.muscleKg, imperial)] as [string, string]] : [])]
      : [[t('Change'), `${d > 0 ? '+' : d < 0 ? '−' : ''}${metricText(shown, Math.abs(d), imperial)}`], [t('Readings'), String(days.length)]]
    return {
      kicker: t(METRICS[shown].name), ink: INK[shown], value: metricText(shown, latestValue ?? last.trend, imperial).replace(/\s*(kg|lb|%)$/, ''), unit,
      sub: `${t('Trend {w}', { w: metricText(shown, last.trend, imperial) })} · ${d > 0 ? '▲' : d < 0 ? '▼' : ''} ${metricText(shown, Math.abs(d), imperial)} · ${R.custom ? t('in that time') : R.name}`,
      range: rangeText(start, R.to), from: start, to: R.to, digits: METRICS[shown].digits,
      series: [
        { ink: INK[shown], dots: true, points: days.map(x => ({ x: noon(x.day), y: conv(x.value) })) },
        { ink: 'trend', line: true, dots: false, points: days.map(x => ({ x: noon(x.day), y: conv(x.trend) })) },
      ],
      refs: refs.map(r => ({ y: r.y, label: r.label, ink: shown === 'visceralFat' ? 'high' as const : 'good' as const })),
      figures,
    }
  }

  return (
    <Screen title={t('Weight')} back={() => goBack('/health')}>
      {R.chips}
      {!data.data && <Spinner />}
      {data.data && !list.length && <Empty icon={<Icon.scale />} title={t('No weigh-ins here')} text={t('Type one in with +, or wait for the scale once the phone app reads it.')} />}
      {last && first && (
        <>
          <Card>
            {metrics.length > 1 && (
              <div className="metric-chips">
                {metrics.map(k => (
                  <button key={k} className={'chip' + (k === shown ? ' on' : '')} style={k === shown ? { background: METRICS[k].color, color: '#000' } : undefined} onClick={() => setMetric(k)}>
                    {t(METRICS[k].name)}
                  </button>
                ))}
              </div>
            )}
            <div className="metric-head">
              {numbers ? (
                <span className="reading"><span className="big" style={{ fontSize: 30 }}>{metricText(shown, latestValue ?? last.trend, imperial)}</span></span>
              ) : (
                <span className="reading"><span className="big" style={{ fontSize: 30 }}>{DIRECTION_ARROWS[way]} {t(DIRECTION_NAMES[way])}</span><span className="unit">{t('trend')}</span></span>
              )}
              {numbers && (
                <span className={'delta ' + (METRICS[shown].up === null || last.trend === first.trend ? '' : (last.trend > first.trend) === METRICS[shown].up ? 'good' : 'bad')}>
                  {last.trend - first.trend > 0 ? '▲' : last.trend < first.trend ? '▼' : ''} {metricText(shown, Math.abs(last.trend - first.trend), imperial)}
                </span>
              )}
              {shareButton(() => setSharing(true))}
            </div>
            {numbers && <div className="small muted" style={{ marginBottom: 6 }}>{t('Trend {w}', { w: metricText(shown, last.trend, imperial) })}</div>}
            <TrendChart unit={unit} from={from} to={R.to} height={220} refs={refs}
              series={[
                { name: t(METRICS[shown].name), color: METRICS[shown].color, dots: true, digits: METRICS[shown].digits, points: days.map(d => ({ x: noon(d.day), y: conv(d.value) })) },
                { name: t('Trend'), color: 'var(--d-trend)', line: true, dots: false, digits: METRICS[shown].digits, points: days.map(d => ({ x: noon(d.day), y: conv(d.trend) })) },
              ]} />
            <div className="note" style={{ marginTop: 8 }}>
              {t('{n} days with a reading.', { n: days.length })} {t('The line is the trend: it follows where you are going and how fast, without trailing behind like an average, and water or a big dinner barely move it.')}
            </div>
          </Card>
          <CompositionCard list={list} profile={profile} imperial={imperial} picked={shown} onPick={k => { setMetric(k); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
          <List list={list} reload={data.reload} />
        </>
      )}
      {sharing && card() && <ShareSheet card={card()!} name={`openhealth-${shown}-${new Date().toISOString().slice(0, 10)}`} onClose={() => setSharing(false)} say={say} />}
      {toast}
      <Fab what={{ is: 'type', type: 'weight' }} />
    </Screen>
  )
}

export function Pressure() {
  const R = useRange('pressure', '30')
  const data = useReadings('bp', R.from, R.to)
  const list = data.data?.measurements ?? []
  const from = R.from
  // The last seven days of the range (of now, unless dates of your own end earlier)
  const week = bpAverage(list, R.to - 7 * DAY)
  const weekName = R.custom && R.to < Date.now() - DAY ? t('7 days to {date}', { date: new Date(R.to).toLocaleDateString(lang, { day: 'numeric', month: 'short' }) }) : t('Last 7 days')
  const all = list.length ? bpAverage(list, 0) : null
  // Newest first
  const latest = (list[0]?.value ?? { sys: 0, dia: 0 }) as BpValue
  const { category } = bpCategory(latest.sys, latest.dia)
  const [sharing, setSharing] = useState(false)
  const [toast, say] = useToast()
  const card = (): ChartCard | null => {
    if (!list.length) return null
    const start = from ?? Math.min(...list.map(m => m.at))
    const shownAvg = week ?? all!
    return {
      kicker: t('Blood pressure'), ink: 'sys', value: `${shownAvg.sys}/${shownAvg.dia}`, unit: 'mmHg',
      sub: week ? `${R.custom ? weekName : t('Last 7 days at home')} · ${t('{n} readings', { n: week.n })}` : `${t('Whole range')} · ${t('{n} readings', { n: all!.n })}`,
      range: rangeText(start, R.to), from: start, to: R.to, digits: 0,
      series: [
        { ink: 'sys', dots: true, points: list.map(m => ({ x: m.at, y: (m.value as BpValue).sys })) },
        { ink: 'dia', dots: true, points: list.map(m => ({ x: m.at, y: (m.value as BpValue).dia })) },
      ],
      refs: [{ y: HOME_LIMIT.sys, label: '135', ink: 'sys' }, { y: HOME_LIMIT.dia, label: '85', ink: 'dia' }],
      figures: [
        ...(week ? [[weekName, `${week.sys}/${week.dia}`] as [string, string]] : []),
        ...(all ? [[t('Whole range'), `${all.sys}/${all.dia}`] as [string, string]] : []),
        ...(all?.pulse ? [[t('Pulse'), `${all.pulse} ${t('bpm')}`] as [string, string]] : []),
      ],
    }
  }

  return (
    <Screen title={t('Blood pressure')} back={() => goBack('/health')}>
      {R.chips}
      {!data.data && <Spinner />}
      {data.data && !list.length && <Empty icon={<Icon.pressure />} title={t('No readings here')} text={t('Type one in with +, or wait for the monitor once the phone app reads it.')} />}
      {list.length > 0 && (
        <>
          <Card>
            <div className="metric-head">
              <span className="reading"><span className="big" style={{ fontSize: 30 }}>{latest.sys}/{latest.dia}</span><span className="unit">mmHg</span></span>
              <span className="pill" style={{ background: bpColor(category) }}>{t(BP_NAMES[category])}</span>
              {shareButton(() => setSharing(true))}
            </div>
            <div className="small muted" style={{ marginBottom: 6 }}>{whenText(list[0].at)}{latest.pulse ? ` · ${latest.pulse} ${t('bpm')}` : ''}</div>
            <TrendChart unit="mmHg" from={from} to={R.to} height={220}
              refs={[{ y: HOME_LIMIT.sys, label: '135', color: 'var(--d-sys)' }, { y: HOME_LIMIT.dia, label: '85', color: 'var(--d-dia)' }]}
              series={[
                { name: t('Systolic'), color: 'var(--d-sys)', dots: true, points: list.map(m => ({ x: m.at, y: (m.value as BpValue).sys })) },
                { name: t('Diastolic'), color: 'var(--d-dia)', dots: true, points: list.map(m => ({ x: m.at, y: (m.value as BpValue).dia })) },
              ]} />
            <div className="mass-legend">
              <span><i style={{ background: 'var(--d-sys)' }} />{t('Systolic')}</span><span><i style={{ background: 'var(--d-dia)' }} />{t('Diastolic')}</span>
            </div>
            <div className="note" style={{ marginTop: 8 }}>{t('At home, an average of 135/85 or more counts as high. Measure for 7 days, morning and evening, two readings each time.')}</div>
          </Card>
          <div className="row2 over">
            {week && <Tile label={weekName} value={`${week.sys}/${week.dia}`} note={t('{n} readings · {m} mornings · {e} evenings', { n: week.n, m: week.morning, e: week.evening })} />}
            {all && <Tile label={t('Whole range')} value={`${all.sys}/${all.dia}`} note={all.pulse ? `${all.pulse} ${t('bpm')}` : undefined} />}
          </div>
          <List list={list} reload={data.reload} />
        </>
      )}
      {sharing && card() && <ShareSheet card={card()!} name={`openhealth-pressure-${new Date().toISOString().slice(0, 10)}`} onClose={() => setSharing(false)} say={say} />}
      {toast}
      <Fab what={{ is: 'type', type: 'bp' }} />
    </Screen>
  )
}

/** The resting heart rate and the oxygen of a finger: one number each. What a band measures through the day is apart (Vital.tsx). */
export function Readings({ type }: { type: 'resting_hr' | 'spo2' }) {
  const R = useRange('readings.' + type, '90')
  const data = useReadings(type, R.from, R.to)
  const vitals = useData(() => api.vitals())
  const list = data.data?.measurements ?? []
  const Mark = TYPE_ICONS[type], unit = type === 'spo2' ? '%' : t('bpm')
  const values = list.map(single)
  const band = type === 'spo2' ? 'spo2' as const : 'hr' as const
  return (
    <Screen title={t(TYPE_NAMES[type])} back={() => goBack('/health')}>
      {R.chips}
      {!data.data && !data.error && <Spinner />}
      {data.error && <Card><div className="error">{t('Could not load. Try again.')}</div></Card>}
      {data.data && !list.length && <Empty icon={<Mark />} title={t('No readings here')} text={t('Type one in with +, or let them come from Health Connect.')} />}
      {list.length > 0 && (
        <Card>
          <div className="metric-head">
            <span className="reading"><span className="big" style={{ fontSize: 30 }}>{num(values[0], 0)}</span><span className="unit">{unit}</span></span>
            <span className="small muted">{whenText(list[0].at)}</span>
          </div>
          <TrendChart unit={unit} from={R.from} to={R.to} height={200} series={[{ name: t(TYPE_NAMES[type]), color: TYPE_COLORS[type], dots: true, digits: 0, points: list.map(m => ({ x: m.at, y: single(m) })) }]} />
          <div className="row3" style={{ marginTop: 10 }}>
            <Tile label={t('Average')} value={num(values.reduce((a, v) => a + v, 0) / values.length, 0)} unit={unit} />
            <Tile label={t('Lowest')} value={num(Math.min(...values), 0)} unit={unit} />
            <Tile label={t('Highest')} value={num(Math.max(...values), 0)} unit={unit} />
          </div>
        </Card>
      )}
      {vitals.data?.metrics.some(m => m.metric === band) && <Group><Row icon={<Mark />} color={TYPE_COLORS[type]} title={t('What the band measures')} sub={t(VITAL_NAMES[band])} href={linkTo(`/vitals/${band}`)} /></Group>}
      {list.length > 0 && <List list={list} reload={data.reload} />}
      <Fab what={{ is: 'type', type }} />
    </Screen>
  )
}
