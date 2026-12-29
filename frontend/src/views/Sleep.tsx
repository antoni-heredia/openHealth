// Sleep: the night by its stages, and the nights of the weeks behind it. What a band estimates from movement and pulse
// (core/bands), said as such.

import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, type Night, type ShownSleep, type Sleep as SleepRow } from '../api.ts'
import { lang, t, tn } from '../i18n.ts'
import { goBack, navigate } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Empty, Group, Row, Screen, Sheet, Spinner, Tile, useData } from '../components/ui.tsx'
import { ShareButton } from '../components/ShareSheet.tsx'
import { TrendChart, ZoomBack, ZoomPlace } from '../components/TrendChart.tsx'
import { StageLegend } from '../components/Stages.tsx'
import { FIXED_NAMES, STAGE_COLORS, STAGE_NAMES, STAGE_ORDER } from '../lib/bandText.ts'
import { useBand } from '../lib/bands.ts'
import { chartStart, dayText, timeText } from '../lib/describe.ts'
import { durationText } from '../lib/activityText.tsx'
import { useChartNumbers } from '../lib/chartNumbers.ts'
import { useZoom } from '../lib/useZoom.ts'
import { hourTicks } from '../lib/zoom.ts'
import { healthPush } from '../lib/healthOut.ts'
import { isNative } from '../lib/native.ts'
import type { ShareModel } from '../lib/shareCard.ts'
import { zoneOffset } from '../../../core/gatt.ts'
import { sleepStats, type SleepStats } from '../../../core/sleep.ts'
import { dayOf } from '../../../core/measurements.ts'
import { rangeText, useRange } from './History.tsx'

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

/** The night from left to right, each stage in its own lane: the deeper, the lower. It opens with two fingers. */
function Hypnogram({ s }: { s: SleepRow }) {
  const [ref, width] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  const lanes = STAGE_ORDER
  const L = 62, T = 22, H = 26, GAP = 6
  const h = lanes.length * H + (lanes.length - 1) * GAP
  const w = Math.max(80, width - L)
  const long = s.end - s.start
  const zoom = useZoom(ref, { left: L, width: w, least: (30 * MINUTE) / long, id: s.id, read: setAt })
  const from = s.start + zoom.part[0] * long, to = s.start + zoom.part[1] * long
  const x = (ms: number) => L + ((ms - from) / (to - from)) * w
  const clip = 'clip' + useId().replace(/\W/g, '')
  const spans = useMemo(() => {
    let from = s.start
    return s.stages.map(([m, stage]) => { const a = from; from += m * MINUTE; return { from: a, to: from, stage } })
  }, [s])
  const y = (i: number) => T + i * (H + GAP)
  const ms = at === null ? null : from + Math.min(0.9999, at) * (to - from)
  const under = ms === null ? null : spans.find(p => ms >= p.from && ms < p.to) ?? null
  // The hours on the clock between the beginning and the end, away from both labels
  const marks: number[] = []
  const every = s.end - s.start > 6 * 3600_000 ? 2 : 1
  if (zoom.zoomed) marks.push(...hourTicks(from, to, Math.max(2, Math.floor(w / 64)), at => zoneOffset(at, s.tz)).filter(ms => x(ms) > L + 12 && x(ms) < L + w - 12))
  else for (let ms = Math.ceil(s.start / 3600_000) * 3600_000; ms < s.end; ms += 3600_000) {
    if (Number(new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', timeZone: s.tz })) % every === 0 && x(ms) - x(s.start) > 48 && x(s.end) - x(ms) > 48) marks.push(ms)
  }
  return (
    <div className="tchart bare" ref={ref} {...zoom.on}>
      <svg width={width} height={T + h + 22} role="img" aria-label={t('The night by its stages')}>
        {lanes.map((stage, i) => (
          <g key={stage}>
            <rect x={L} y={y(i)} width={w} height={H} rx="4" fill="var(--label-4)" opacity=".35" />
            <text className="axis" x={0} y={y(i) + H / 2 + 4}>{t(STAGE_NAMES[stage])}</text>
          </g>
        ))}
        <clipPath id={clip}><rect x={L} y={T} width={w} height={h} rx="4" /></clipPath>
        <g clipPath={`url(#${clip})`}>
        {spans.map((p, i) => {
          if (p.to < from || p.from > to) return null
          const lane = lanes.indexOf(p.stage as never)
          // Asleep, without saying how: over the three lanes of sleep
          return <rect key={i} x={x(p.from)} y={lane < 0 ? y(1) : y(lane)} width={Math.max(1.5, x(p.to) - x(p.from) - 1)} height={lane < 0 ? h - H - GAP : H} rx="3"
            fill={STAGE_COLORS[p.stage]} opacity={under && under !== p ? 0.45 : 1} />
        })}
        </g>
        <ZoomPlace zoom={zoom} x={L} y={T + h + 2} width={w} />
        {!zoom.zoomed && <text className="axis" x={L} y={T + h + 16}>{timeText(s.start, s.tz)}</text>}
        {marks.map(ms => <text key={ms} className="axis" x={x(ms)} y={T + h + 16} textAnchor="middle">{timeText(ms, s.tz)}</text>)}
        {!zoom.zoomed && <text className="axis" x={L + w} y={T + h + 16} textAnchor="end">{timeText(s.end, s.tz)}</text>}
      </svg>
      {under && <div className="read">{timeText(under.from, s.tz)} – {timeText(under.to, s.tz)} · {t(STAGE_NAMES[under.stage])} · {minutes((under.to - under.from) / MINUTE)}</div>}
      <ZoomBack zoom={zoom} side />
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
  const w = Math.max(60, width - P.l - P.r)
  // It opens to a week; the nights out of sight are not drawn
  const zoom = useZoom(ref, { left: P.l, width: w, least: 7 / days.length, id: `${from} ${days.length}`, tap: at => pick(at) })
  const [a, b] = zoom.part
  const slot = w / (days.length * (b - a))
  const left = P.l - a * days.length * slot
  const clip = 'clip' + useId().replace(/\W/g, '')
  const bar = Math.min(24, Math.max(2, slot - (slot > 7 ? 3 : 1)))
  const y = (min: number) => P.t + (1 - min / 60 / top) * (H - P.t - P.b)
  const label = (i: number) => new Date(days[i] + 'T12:00:00Z').toLocaleDateString(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const ticks = days.length > 12 ? [0, Math.floor((days.length - 1) / 2), days.length - 1] : [0, days.length - 1]
  const every = zoom.zoomed ? [1, 2, 3, 7, 14].find(n => w / (n * slot) <= w / 56) ?? 30 : 0
  const pick = (at: number) => {
    if (!nights.length) return
    const i = (P.l + at * w - left) / slot - 0.5
    const near = nights.map(n => ({ n, d: Math.abs(days.indexOf(n.day) - i) })).sort((a, b) => a.d - b.d)[0]
    onOpen(near.n.day)
  }
  return (
    <div className="tchart bare" ref={ref} {...zoom.on} style={{ cursor: 'pointer' }}>
      <svg width={width} height={H} role="img" aria-label={t('Hours of sleep each night')}>
        {Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step).map(hour => (
          <g key={hour}>
            <line className="grid" x1={P.l} x2={P.l + w} y1={y(hour * 60)} y2={y(hour * 60)} />
            {numbers && <text className="axis" x={P.l - 6} y={y(hour * 60) + 4} textAnchor="end">{hour} h</text>}
          </g>
        ))}
        <clipPath id={clip}><rect x={P.l} y={0} width={w} height={H - P.b} /></clipPath>
        <g clipPath={zoom.zoomed ? `url(#${clip})` : undefined}>
        {days.map((d, i) => {
          const n = byDay.get(d)
          if (!n || left + (i + 1) * slot < P.l || left + i * slot > P.l + w) return null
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
                return <rect key={k} x={left + i * slot + (slot - bar) / 2} y={y2} width={bar} height={Math.max(1, y1 - y2)} rx={bar > 6 ? 2 : 0} fill={color} />
              })}
            </g>
          )
        })}
        </g>
        <ZoomPlace zoom={zoom} x={P.l} y={H - P.b + 3} width={w} />
        {zoom.zoomed ? days.map((d, i) => {
          const x = left + (i + 0.5) * slot
          return i % every === 0 && x > P.l + 14 && x < P.l + w - 14 ? <text key={d} className="axis" x={x} y={H - 6} textAnchor="middle">{label(i)}</text> : null
        }) : ticks.map((i, k) => <text key={i} className="axis" x={P.l + i * slot + slot / 2} y={H - 6} textAnchor={k === 0 ? 'start' : k === ticks.length - 1 ? 'end' : 'middle'}
          dx={k === 0 ? -slot / 2 : k === ticks.length - 1 ? slot / 2 : 0}>{label(i)}</text>)}
      </svg>
      <ZoomBack zoom={zoom} side />
    </div>
  )
}

/** The moment nearest [near] that reads [hhmm] on the clock in [tz]. */
function clockNear(near: number, hhmm: string, tz: string): number {
  const day = Date.parse(dayOf(near, tz) + 'T' + hhmm + ':00Z')
  // The zone's offset at that moment (two passes settle the change of hour)
  const all = [-1, 0, 1].map(d => day + d * DAY).map(ms => ms - zoneOffset(ms - zoneOffset(ms, tz), tz))
  return all.sort((a, b) => Math.abs(a - near) - Math.abs(b - near))[0]
}
const clock = (ms: number, tz: string) => new Date(ms + zoneOffset(ms, tz)).toISOString().slice(11, 16)


/** When the person says they fell asleep and woke up; or back to what the band and the pulse say. */
function TimesSheet({ s, onClose, onSaved }: { s: ShownSleep; onClose: () => void; onSaved: () => void }) {
  const [from, setFrom] = useState(clock(s.start, s.tz))
  const [to, setTo] = useState(clock(s.end, s.tz))
  const [busy, setBusy] = useState(false)
  const start = clockNear(s.start, from, s.tz), end = clockNear(s.end, to, s.tz)
  const ok = /^\d\d:\d\d$/.test(from) && /^\d\d:\d\d$/.test(to) && end - start >= 5 * MINUTE
  const save = async (own: { start: number; end: number } | null) => {
    setBusy(true)
    try { await api.setSleepTimes(s.parts, own); healthPush().catch(() => {}); onSaved(); onClose() } finally { setBusy(false) }
  }
  return (
    <Sheet label={t('Times of the night')} onClose={onClose}>
      <div className="small muted">{t('The band said {from} – {to}', { from: timeText(s.band.start, s.tz), to: timeText(s.band.end, s.tz) })}</div>
      <div className="group">
        <Row plain title={t('Fell asleep')} right={<input className="input num" type="time" value={from} aria-label={t('Fell asleep')} onChange={e => setFrom(e.target.value)} style={{ width: 'auto' }} />} />
        <Row plain title={t('Woke up')} right={<input className="input num" type="time" value={to} aria-label={t('Woke up')} onChange={e => setTo(e.target.value)} style={{ width: 'auto' }} />} />
      </div>
      <button className="btn" disabled={busy || !ok} onClick={() => save({ start, end })}>{t('Save')}</button>
      {s.own && <button className="btn secondary" disabled={busy} onClick={() => save(null)}>{t('As the band and the pulse say')}</button>}
      <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
    </Sheet>
  )
}

export function Sleep() {
  const { from, to, chips } = useRange('sleep', '30')
  const { news } = useBand()
  const first = from === undefined ? undefined : localDay(from)
  const last = localDay(to)
  const data = useData(() => api.nights(first, last), [first, last, news])
  const [picked, setPicked] = useState<string | null>(null)
  const [timing, setTiming] = useState(false)
  const list = data.data?.nights ?? []
  const i = Math.max(0, picked ? list.findIndex(n => n.day === picked) : list.length - 1)
  const night = list[i] as Night | undefined
  const mean = (f: (s: SleepStats) => number) => Math.round(list.reduce((n, x) => n + f(x.total), 0) / Math.max(1, list.length))
  // From the first night there is, two weeks at least: a new band does not begin with an empty chart
  const start = list.length ? chartStart(first, list[0].day, last) : last
  const span = Math.round((Date.parse(last) - Date.parse(start)) / DAY) + 1

  const COLOR = 'var(--d-sleep)'
  const shareNight = (): ShareModel => {
    const s = night!.sleeps[0], total = night!.total
    let at = s.start
    const spans = s.stages.map(([m, stage]) => { const from = at; at += m * MINUTE; return { from, to: at, lane: STAGE_ORDER.indexOf(stage as never) } })
    return {
      title: t('Sleep'), color: COLOR, date: dayText(night!.day), value: minutes(total.asleep), note: `${timeText(s.start, s.tz)} – ${timeText(s.end, s.tz)}`,
      figures: (['deep', 'light', 'rem', 'awake'] as const).filter(x => total[x] > 0).map(x => ({ label: t(STAGE_NAMES[x]), value: minutes(total[x]) })),
      chart: spans.length ? { series: [], from: s.start, to: s.end, lanes: { tz: s.tz, spans, names: STAGE_ORDER.map(x => ({ name: t(STAGE_NAMES[x]), color: STAGE_COLORS[x] })) } } : null,
      rows: [],
    }
  }
  const shareNights = (): ShareModel => {
    const staged = (s: SleepStats) => s.deep + s.light + s.rem > 0
    const bars = (stage: 'deep' | 'light' | 'rem' | 'awake' | 'asleep', of: (s: SleepStats) => number) => ({
      name: t(STAGE_NAMES[stage]), color: stage === 'asleep' ? COLOR : STAGE_COLORS[stage], bars: true, stack: true,
      points: list.map(n => ({ x: Date.parse(n.day + 'T12:00:00Z'), y: of(n.total) / 60 })).filter(p => p.y > 0),
    })
    const from = Date.parse(start + 'T12:00:00Z'), to = Date.parse(last + 'T12:00:00Z')
    return {
      title: t('Sleep'), color: COLOR, date: rangeText(from, to), value: minutes(mean(s => s.asleep)), note: `${t('Average')} · ${tn(list.length, '{n} night', '{n} nights')}`,
      figures: (['deep', 'light', 'rem'] as const).filter(x => mean(s => s[x]) > 0).map(x => ({ label: t(STAGE_NAMES[x]), value: minutes(mean(s => s[x])) })),
      chart: { from, to, unit: 'h', series: [
        bars('deep', s => s.deep), bars('light', s => (staged(s) ? s.asleep - s.deep - s.rem : 0)), bars('rem', s => s.rem),
        bars('asleep', s => (staged(s) ? 0 : s.asleep)), bars('awake', s => (staged(s) ? s.awake : 0)),
      ].filter(s => s.points.length) },
      rows: list.map(n => ({ label: dayText(n.day), value: minutes(n.total.asleep) })).reverse(),
    }
  }

  const remove = async () => {
    if (!night || !confirm(t('Delete this night?'))) return
    await api.deleteSleeps(night.sleeps.flatMap(s => s.parts))
    healthPush().catch(() => {})
    setPicked(null)
    data.reload()
  }
  return (
    <Screen title={t('Sleep')} back={() => goBack('/health')}>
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
            <ShareButton model={shareNight} name="night" />
          </div>
          <div className="reading"><span className="big">{minutes(night.total.asleep)}</span><span className="unit">{t('asleep')}</span></div>
          <div className="small muted" style={{ margin: '2px 0 10px' }}>
            {timeText(night.sleeps[0].start, night.sleeps[0].tz)} – {timeText(night.sleeps[0].end, night.sleeps[0].tz)}
            {night.sleeps[0].fixed.length > 0 && <> · {t('by {what}', { what: night.sleeps[0].fixed.map(f => t(FIXED_NAMES[f])).join(', ') })}</>}
          </div>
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
          <div className="card-head"><span className="kicker">{t('Night by night')}</span><ShareButton model={shareNights} name="sleep" /></div>
          {span <= 92
            ? <NightBars nights={list} from={start} to={last} open={night!.day} onOpen={setPicked} />
            : <TrendChart height={180} unit="h" from={Date.parse(start + 'T12:00:00Z')} to={Date.parse(last + 'T12:00:00Z')}
              series={[{ name: t('Asleep'), color: 'var(--d-sleep)', dots: true, digits: 1, points: list.map(n => ({ x: Date.parse(n.day + 'T12:00:00Z'), y: n.total.asleep / 60 })) }]} />}
          <div className="row3" style={{ marginTop: 10 }}>
            <Tile label={t('Average')} value={minutes(mean(s => s.asleep))} />
            {mean(s => s.deep) > 0 && <Tile label={t('Deep sleep')} value={minutes(mean(s => s.deep))} />}
            {mean(s => s.rem) > 0 && <Tile label={t('REM')} value={minutes(mean(s => s.rem))} />}
          </div>
        </Card>
      )}
      {night && <div className="note" style={{ padding: '0 4px' }}>{t('The stages are the band’s estimate from movement and pulse: the hours asleep are more to be trusted than the split between them.')}</div>}
      {night && <Group>
        <Row icon={<Icon.edit />} title={t('Times of the night')} sub={`${t('Band')}: ${timeText(night.sleeps[0].band.start, night.sleeps[0].tz)} – ${timeText(night.sleeps[0].band.end, night.sleeps[0].tz)}`} onClick={() => setTiming(true)} />
        <Row icon={<Icon.trash />} title={t('Delete this night')} chevron={false} onClick={remove} />
      </Group>}
      {timing && night && <TimesSheet s={night.sleeps[0]} onClose={() => setTiming(false)} onSaved={data.reload} />}
    </Screen>
  )
}
