// Sleep: the night by its stages, and the nights of the weeks behind it. What a band estimates from movement and pulse
// (core/bands), said as such. Today's card is here too.

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, type Night, type Sleep as SleepRow, type Vitals } from '../api.ts'
import { lang, num, t } from '../i18n.ts'
import { navigate } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Empty, Group, Row, Screen, Spinner, Tile, useData } from '../components/ui.tsx'
import { TrendChart } from '../components/TrendChart.tsx'
import { STAGE_COLORS, STAGE_NAMES, STAGE_ORDER } from '../lib/bandText.ts'
import { useBand } from '../lib/bands.ts'
import { chartStart, dayText, timeText } from '../lib/describe.ts'
import { durationText } from '../lib/activityText.tsx'
import { useChartNumbers } from '../lib/chartNumbers.ts'
import { isNative } from '../lib/native.ts'
import { sleepStats, type SleepStats } from '../../../core/sleep.ts'
import { useRange } from './History.tsx'

const MINUTE = 60_000
const DAY = 86400_000
const localDay = (ms: number) => new Intl.DateTimeFormat('en-CA').format(ms)
const minutes = (n: number) => durationText(n * MINUTE)

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(340)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

/** Each stage with its colour and how long it lasted. */
function StageLegend({ s }: { s: SleepStats }) {
  const staged = s.deep + s.light + s.rem > 0
  if (!staged) return null
  return (
    <div className="mass-legend">
      {[...STAGE_ORDER].reverse().filter(x => s[x] > 0).map(x => <span key={x}><i style={{ background: STAGE_COLORS[x] }} />{t(STAGE_NAMES[x])} <b>{minutes(s[x])}</b></span>)}
    </div>
  )
}

/** The night from left to right, each stage in its own lane: the deeper, the lower. */
function Hypnogram({ s }: { s: SleepRow }) {
  const [ref, width] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  const lanes = STAGE_ORDER
  const L = 62, T = 22, H = 26, GAP = 6
  const h = lanes.length * H + (lanes.length - 1) * GAP
  const w = Math.max(80, width - L)
  const x = (ms: number) => L + ((ms - s.start) / (s.end - s.start)) * w
  const spans = useMemo(() => {
    let from = s.start
    return s.stages.map(([m, stage]) => { const a = from; from += m * MINUTE; return { from: a, to: from, stage } })
  }, [s])
  const y = (i: number) => T + i * (H + GAP)
  const under = at === null ? null : spans.find(p => at >= p.from && at < p.to) ?? null
  // The hours on the clock between the beginning and the end, away from both labels
  const marks: number[] = []
  const every = s.end - s.start > 6 * 3600_000 ? 2 : 1
  for (let ms = Math.ceil(s.start / 3600_000) * 3600_000; ms < s.end; ms += 3600_000) {
    if (Number(new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', timeZone: s.tz })) % every === 0 && x(ms) - x(s.start) > 48 && x(s.end) - x(ms) > 48) marks.push(ms)
  }
  const move = (clientX: number) => {
    const el = ref.current
    if (el) setAt(s.start + Math.min(0.9999, Math.max(0, (clientX - el.getBoundingClientRect().left - L) / w)) * (s.end - s.start))
  }
  return (
    <div className="tchart" ref={ref} onPointerMove={e => move(e.clientX)} onPointerDown={e => move(e.clientX)} onPointerLeave={() => setAt(null)}>
      <svg width={width} height={T + h + 22} role="img" aria-label={t('The night by its stages')}>
        {lanes.map((stage, i) => (
          <g key={stage}>
            <rect x={L} y={y(i)} width={w} height={H} rx="4" fill="var(--label-4)" opacity=".35" />
            <text className="axis" x={0} y={y(i) + H / 2 + 4}>{t(STAGE_NAMES[stage])}</text>
          </g>
        ))}
        {spans.map((p, i) => {
          const lane = lanes.indexOf(p.stage as never)
          // Asleep, without saying how: over the three lanes of sleep
          return <rect key={i} x={x(p.from)} y={lane < 0 ? y(1) : y(lane)} width={Math.max(1.5, x(p.to) - x(p.from) - 1)} height={lane < 0 ? h - H - GAP : H} rx="3"
            fill={STAGE_COLORS[p.stage]} opacity={under && under !== p ? 0.45 : 1} />
        })}
        <text className="axis" x={L} y={T + h + 16}>{timeText(s.start, s.tz)}</text>
        {marks.map(ms => <text key={ms} className="axis" x={x(ms)} y={T + h + 16} textAnchor="middle">{timeText(ms, s.tz)}</text>)}
        <text className="axis" x={L + w} y={T + h + 16} textAnchor="end">{timeText(s.end, s.tz)}</text>
      </svg>
      {under && <div className="read">{timeText(under.from, s.tz)} – {timeText(under.to, s.tz)} · {t(STAGE_NAMES[under.stage])} · {minutes((under.to - under.from) / MINUTE)}</div>}
    </div>
  )
}

/** One column a night, its stages on top of one another, deep at the bottom. Tapping one opens it above. */
function NightBars({ nights, from, to, open, onOpen }: { nights: Night[]; from: string; to: string; open: string; onOpen: (day: string) => void }) {
  const [ref, width] = useWidth()
  const [numbers] = useChartNumbers()
  const P = { l: numbers ? 34 : 4, r: 4, t: 10, b: 22 }
  const H = 180
  const byDay = useMemo(() => new Map(nights.map(n => [n.day, n])), [nights])
  const days = useMemo(() => {
    const out: string[] = []
    for (let d = Date.parse(from + 'T12:00:00Z'); d <= Date.parse(to + 'T12:00:00Z'); d += DAY) out.push(new Date(d).toISOString().slice(0, 10))
    return out
  }, [from, to])
  const top = Math.max(8, ...nights.map(n => Math.ceil((n.total.asleep + n.total.awake) / 60)))
  const step = top > 10 ? 4 : 2
  const w = width - P.l - P.r
  const slot = w / days.length
  const bar = Math.min(24, Math.max(2, slot - (slot > 7 ? 3 : 1)))
  const y = (min: number) => P.t + (1 - min / 60 / top) * (H - P.t - P.b)
  const label = (i: number) => new Date(days[i] + 'T12:00:00Z').toLocaleDateString(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const ticks = days.length > 12 ? [0, Math.floor((days.length - 1) / 2), days.length - 1] : [0, days.length - 1]
  const pick = (clientX: number) => {
    const el = ref.current
    if (!el || !nights.length) return
    const i = (clientX - el.getBoundingClientRect().left - P.l) / slot - 0.5
    const near = nights.map(n => ({ n, d: Math.abs(days.indexOf(n.day) - i) })).sort((a, b) => a.d - b.d)[0]
    onOpen(near.n.day)
  }
  return (
    <div className="tchart" ref={ref} onClick={e => pick(e.clientX)} style={{ cursor: 'pointer' }}>
      <svg width={width} height={H} role="img" aria-label={t('Hours of sleep each night')}>
        {Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step).map(hour => (
          <g key={hour}>
            <line className="grid" x1={P.l} x2={P.l + w} y1={y(hour * 60)} y2={y(hour * 60)} />
            {numbers && <text className="axis" x={P.l - 6} y={y(hour * 60) + 4} textAnchor="end">{hour} h</text>}
          </g>
        ))}
        {days.map((d, i) => {
          const n = byDay.get(d)
          if (!n) return null
          const s = n.total
          const staged = s.deep + s.light + s.rem > 0
          const parts: [string, number][] = staged
            ? [[STAGE_COLORS.deep, s.deep], [STAGE_COLORS.light, s.light + Math.max(0, s.asleep - s.deep - s.light - s.rem)], [STAGE_COLORS.rem, s.rem], [STAGE_COLORS.awake, s.awake]]
            : [[STAGE_COLORS.asleep, s.asleep]]
          let sum = 0
          return (
            <g key={d} opacity={d === open ? 1 : 0.6}>
              {parts.filter(p => p[1] > 0).map(([color, m], k, all) => {
                const y1 = y(sum); sum += m
                const y2 = y(sum) + (k < all.length - 1 ? 1.5 : 0)
                return <rect key={k} x={P.l + i * slot + (slot - bar) / 2} y={y2} width={bar} height={Math.max(1, y1 - y2)} rx={bar > 6 ? 2 : 0} fill={color} />
              })}
            </g>
          )
        })}
        {ticks.map((i, k) => <text key={i} className="axis" x={P.l + i * slot + slot / 2} y={H - 6} textAnchor={k === 0 ? 'start' : k === ticks.length - 1 ? 'end' : 'middle'}
          dx={k === 0 ? -slot / 2 : k === ticks.length - 1 ? slot / 2 : 0}>{label(i)}</text>)}
      </svg>
    </div>
  )
}

export function Sleep() {
  const { from, to, chips } = useRange('sleep', '30')
  const { news } = useBand()
  const first = from === undefined ? undefined : localDay(from)
  const last = localDay(to)
  const data = useData(() => api.nights(first, last), [first, last, news])
  const [picked, setPicked] = useState<string | null>(null)
  const list = data.data?.nights ?? []
  const i = Math.max(0, picked ? list.findIndex(n => n.day === picked) : list.length - 1)
  const night = list[i] as Night | undefined
  const mean = (f: (s: SleepStats) => number) => Math.round(list.reduce((n, x) => n + f(x.total), 0) / Math.max(1, list.length))
  // From the first night there is, two weeks at least: a new band does not begin with an empty chart
  const start = list.length ? chartStart(first, list[0].day, last) : last
  const span = Math.round((Date.parse(last) - Date.parse(start)) / DAY) + 1

  const remove = async () => {
    if (!night || !confirm(t('Delete this night?'))) return
    await api.deleteSleeps(night.sleeps.map(s => s.id))
    setPicked(null)
    data.reload()
  }
  return (
    <Screen title={t('Sleep')} back={() => navigate('/health')}>
      {chips}
      {!data.data && !data.error && <Spinner />}
      {data.error && <Card><div className="error">{t('Could not load. Try again.')}</div></Card>}
      {data.data && !list.length && (
        <Empty icon={<Icon.moon />} title={t('No nights here')} text={isNative ? t('They come from a band: add yours in You.') : t('They come from a band, through the phone app.')}
          action={isNative ? <button className="btn small" onClick={() => navigate('/you/band')}><Icon.band />{t('Add a band')}</button> : undefined} />
      )}
      {night && (
        <Card>
          <div className="cal-head">
            <button className="icon-btn small" aria-label={t('Previous night')} disabled={i <= 0} onClick={() => setPicked(list[i - 1].day)}><Icon.back /></button>
            <div className="cal-title">{dayText(night.day)}</div>
            <button className="icon-btn small" aria-label={t('Next night')} disabled={i >= list.length - 1} onClick={() => setPicked(list[i + 1].day)}><Icon.chevron /></button>
          </div>
          <div className="reading"><span className="big">{minutes(night.total.asleep)}</span><span className="unit">{t('asleep')}</span></div>
          <div className="small muted" style={{ margin: '2px 0 10px' }}>{timeText(night.sleeps[0].start, night.sleeps[0].tz)} – {timeText(night.sleeps[0].end, night.sleeps[0].tz)}</div>
          {night.sleeps[0].stages.length > 0 && <Hypnogram s={night.sleeps[0]} />}
          <StageLegend s={night.total} />
          {night.sleeps.length > 1 && (
            <div className="group" style={{ marginTop: 12 }}>
              {night.sleeps.slice(1).map(s => <Row key={s.id} plain title={t('Nap')} sub={`${timeText(s.start, s.tz)} – ${timeText(s.end, s.tz)}`} value={minutes(sleepStats(s).asleep)} />)}
            </div>
          )}
        </Card>
      )}
      {list.length > 1 && (
        <Card>
          <div className="card-head"><span className="kicker" style={{ color: 'var(--sl-kicker)' }}>{t('Night by night')}</span></div>
          {span <= 92
            ? <NightBars nights={list} from={start} to={last} open={night!.day} onOpen={setPicked} />
            : <TrendChart height={180} unit="h" from={Date.parse(start + 'T12:00:00Z')} to={Date.parse(last + 'T12:00:00Z')}
              series={[{ name: t('Asleep'), color: STAGE_COLORS.light, dots: true, digits: 1, points: list.map(n => ({ x: Date.parse(n.day + 'T12:00:00Z'), y: n.total.asleep / 60 })) }]} />}
          <div className="row3" style={{ marginTop: 10 }}>
            <Tile label={t('Average')} value={minutes(mean(s => s.asleep))} />
            {mean(s => s.deep) > 0 && <Tile label={t('Deep sleep')} value={minutes(mean(s => s.deep))} />}
            {mean(s => s.rem) > 0 && <Tile label={t('REM')} value={minutes(mean(s => s.rem))} />}
          </div>
        </Card>
      )}
      {night && <div className="note" style={{ padding: '0 4px' }}>{t('The stages are the band’s estimate from movement and pulse: the hours asleep are more to be trusted than the split between them.')}</div>}
      {night && <Group><Row icon={<Icon.trash />} color="var(--label-3)" title={t('Delete this night')} chevron={false} onClick={remove} /></Group>}
    </Screen>
  )
}

/** On Today: last night, once its day has come, and the last the band measured today. */
export function BandToday({ vitals }: { vitals: Vitals | null }) {
  const { phase } = useBand()
  const today = localDay(Date.now())
  const night = vitals?.night?.day === today ? vitals.night : null
  const now = (metric: string) => vitals?.metrics.find(m => m.metric === metric && m.day === today)
  const hr = now('hr')
  const spo2 = now('spo2')
  return (
    <>
      {phase !== 'idle' && <div className="band-line" role="status"><span className="spinner" />{phase === 'connecting' ? t('Looking for the band…') : t('Reading the band…')}</div>}
      {night && (
        <Card className="appear" onClick={() => navigate('/sleep')}>
          <div className="card-head">
            <span className="kicker" style={{ color: 'var(--sl-kicker)' }}>{t('Sleep')}</span>
            <span className="small muted">{timeText(night.sleeps[0].start, night.sleeps[0].tz)} – {timeText(night.sleeps[0].end, night.sleeps[0].tz)}</span>
          </div>
          <div className="reading"><span className="big">{minutes(night.total.asleep)}</span></div>
          <StageBar s={night.total} />
          <StageLegend s={night.total} />
        </Card>
      )}
      {(hr || spo2) && (
        <div className="row2">
          {hr && <Tile label={t('Heart rate')} icon={<Icon.pulse />} value={num(hr.last[1])} unit={t('bpm')} note={timeText(hr.last[0] * MINUTE, hr.tz)} />}
          {spo2 && <Tile label={t('Oxygen saturation')} icon={<Icon.drop />} value={num(spo2.last[1])} unit="%" note={timeText(spo2.last[0] * MINUTE, spo2.tz)} />}
        </div>
      )}
    </>
  )
}

/** A night in one thin bar, split by its stages; the legend under it says how long each. */
function StageBar({ s }: { s: SleepStats }) {
  const parts = [...STAGE_ORDER].reverse().filter(x => s[x] > 0)
  if (parts.length < 2) return null
  return <div className="mass-bar" style={{ height: 8, marginTop: 8 }}>{parts.map(x => <span key={x} style={{ flexGrow: s[x], background: STAGE_COLORS[x] }} />)}</div>
}
