// Readings over time: each series as dots (the readings) and/or a 2 px line (a trend), quiet grid lines, optional
// reference lines (the home blood-pressure limits) and a crosshair that reads the nearest day. Without numbers
// (lib/chartNumbers.ts, the eye in its corner): the same shape and dates, no values. With [hours], one day by its hours.
// With [bars], a column a day from zero (or an hour, with [hours]): what adds up through it (steps). It opens with two fingers (lib/useZoom.ts); then
// its scale is that of what shows, and each reading is a dot.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { lang, num, t } from '../i18n.ts'
import { useChartNumbers } from '../lib/chartNumbers.ts'
import { stillness, useZoom, type Zoom } from '../lib/useZoom.ts'
import { dayTicks, hourTicks } from '../lib/zoom.ts'
import { zoneOffset } from '../../../core/gatt.ts'
import { Icon } from './icons.tsx'

export interface Series { name: string; color: string; points: { x: number; y: number }[]; dots?: boolean; line?: boolean; bars?: boolean; digits?: number }

const PAD = { l: 40, r: 10, t: 22, b: 22 }
/** Without the values on the left, the plot takes the room. */
const BARE = { ...PAD, l: 10 }
const DAY = 86400_000
const HOUR = 3600_000
/** What is left, in days, beside the first and the last column. */
const EDGE = 0.6

function niceStep(span: number, ticks: number) {
  const raw = span / ticks
  const p = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) ?? raw
}

/** The points in runs with no more than [gap] ms between one and the next; all in one without it. */
function stretches<T extends { x: number }>(points: T[], gap = Infinity): T[][] {
  const out: T[][] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (last && p.x - last[last.length - 1].x <= gap) last.push(p); else out.push([p])
  }
  return out
}

/** The scale of some values: from a round one below them to a round one above. */
function scaleOf(ys: number[]) {
  let lo = Math.min(...ys), hi = Math.max(...ys)
  if (hi - lo < 1) { lo -= 1; hi += 1 }
  const step = niceStep(hi - lo, 4)
  return { lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step }
}

/** The points that show between two times, and the ones right before and after: the line goes on past the edge. */
function within<T extends { x: number }>(points: T[], from: number, to: number): T[] {
  const a = points.findIndex(p => p.x >= from), b = points.findLastIndex(p => p.x <= to)
  return a < 0 ? points.slice(-1) : b < 0 ? points.slice(0, 1) : points.slice(Math.max(0, a - 1), b + 2)
}

/** The scale goes to [target] little by little once the fingers let go, while the chart is open or closing. */
function useGlide(target: { lo: number; hi: number }, moving: boolean, zoomed: boolean) {
  const at = useRef(target)
  const open = useRef(false)
  const [, draw] = useState(0)
  if (zoomed) open.current = true
  useEffect(() => {
    if (!open.current || moving) return
    let frame = 0
    const step = () => {
      const { lo, hi } = at.current, near = (target.hi - target.lo) / 200
      const next = { lo: lo + (target.lo - lo) * 0.2, hi: hi + (target.hi - hi) * 0.2 }
      const there = stillness() || (Math.abs(next.lo - target.lo) < near && Math.abs(next.hi - target.hi) < near)
      at.current = there ? target : next
      if (there && !zoomed) open.current = false
      draw(n => n + 1)
      if (!there) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [target.lo, target.hi, moving, zoomed])
  if (!open.current) at.current = target
  return { at: at.current, open: open.current }
}

/** While a chart is open: how to see it whole ([side]: on the right, over it), and which part of it shows. */
export const ZoomBack = ({ zoom, side }: { zoom: Zoom; side?: boolean }) => (zoom.zoomed
  ? <button className={'zoom-back' + (side ? ' side' : '')} onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); zoom.whole() }}>{t('See it whole')}</button> : null)
export const ZoomPlace = ({ zoom, x, y, width }: { zoom: Zoom; x: number; y: number; width: number }) => (zoom.zoomed ? (
  <g aria-hidden="true">
    <rect x={x} y={y} width={width} height="2" rx="1" fill="var(--label-4)" />
    <rect x={x + zoom.part[0] * width} y={y} width={(zoom.part[1] - zoom.part[0]) * width} height="2" rx="1" fill="var(--label-2)" />
  </g>
) : null)

export function TrendChart({ series, refs = [], height = 200, unit = '', from, to, hours, still }: {
  series: Series[]
  /** Horizontal lines: a limit and its label. */
  refs?: { y: number; label: string; color?: string }[]
  height?: number
  unit?: string
  from?: number
  to?: number
  /** A day by its hours, in the zone it was measured in. A line is cut where nothing was measured for [gap] ms. */
  hours?: { tz: string; gap: number }
  /** It does not open: what it is in is tapped as a whole. */
  still?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const [at, setAt] = useState<number | null>(null)
  const [numbers, setNumbers] = useChartNumbers()
  const P = numbers ? PAD : BARE
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const bars = series.some(s => s.bars)
  const w = Math.max(60, width - P.l - P.r)
  const h = height - P.t - P.b
  const base = useMemo(() => {
    const all = series.flatMap(s => s.points)
    if (!all.length) return null
    const xs = all.map(p => p.x)
    // The first and the last column whole
    const days = bars && !hours, room = days ? DAY * EDGE : 0
    const x0 = (days ? Math.min(...xs) : from ?? Math.min(...xs)) - room
    return { x0, x1: Math.max((days ? Math.max(...xs) : to ?? Math.max(...xs)) + room, x0 + (hours ? HOUR : DAY)), scale: scaleOf([...all.map(p => p.y), ...refs.map(r => r.y), ...(bars ? [0] : [])]) }
  }, [series, refs, from, to])
  const long = base ? base.x1 - base.x0 : DAY
  const zoom = useZoom(ref, {
    left: P.l, width: w, least: still || !base ? 1 : (hours ? HOUR : 3 * DAY) / long,
    // Another day or another range; a range that ends now is the same one a moment later
    id: `${hours ? base?.x0 : ''} ${Math.round(long / DAY)}`,
    read: at => setAt(at),
  })
  const [a, b] = zoom.part
  const x0 = (base?.x0 ?? 0) + a * long
  const x1 = (base?.x0 ?? 0) + b * long
  const sorted = useMemo(() => (zoom.zoomed ? series.map(s => ({ ...s, points: [...s.points].sort((p, q) => p.x - q.x) })) : series), [series, zoom.zoomed])
  const shown = useMemo(() => (zoom.zoomed ? sorted.map(s => ({ ...s, points: within(s.points, x0, x1) })) : series), [sorted, zoom.zoomed, x0, x1])
  const scale = useMemo(() => {
    const ys = zoom.zoomed ? shown.flatMap(s => s.points.filter(p => p.x >= x0 && p.x <= x1).map(p => p.y)) : []
    return ys.length ? scaleOf(bars ? [0, ...ys] : ys) : base?.scale ?? { lo: 0, hi: 1, step: 1 }
  }, [base, shown, zoom.zoomed])
  const { at: dom, open } = useGlide(scale, zoom.moving, zoom.zoomed)

  const g = useMemo(() => {
    if (!base) return null
    const sx = (v: number) => P.l + ((v - x0) / (x1 - x0)) * w
    const sy = (v: number) => P.t + (1 - (v - dom.lo) / (dom.hi - dom.lo)) * h
    const step = zoom.moving ? niceStep(dom.hi - dom.lo, 4) : scale.step
    const yTicks: number[] = []
    for (let v = Math.ceil(dom.lo / step - 0.01) * step; v <= dom.hi + step / 100; v += step) yTicks.push(Number(v.toFixed(6)))
    if (zoom.zoomed) {
      const ahead = (ms: number) => (hours ? zoneOffset(ms, hours.tz) : -new Date(ms).getTimezoneOffset() * 60_000)
      const ticks = (hours ? hourTicks : dayTicks)(x0, x1, Math.max(2, Math.floor(w / 64)), ahead)
      return { sx, sy, yTicks, step, xTicks: ticks.filter(v => sx(v) > P.l + 12 && sx(v) < P.l + w - 12) }
    }
    // About one date label per 90 px
    const n = hours ? 5 : Math.max(2, Math.min(6, Math.floor(w / 90)))
    const edge = bars && !hours ? DAY * EDGE : 0
    return { sx, sy, yTicks, step, xTicks: Array.from({ length: n }, (_, i) => x0 + edge + ((x1 - x0 - 2 * edge) * i) / (n - 1)) }
  }, [base, x0, x1, w, h, P, hours, dom.lo, dom.hi, scale.step, zoom.zoomed, zoom.moving])

  const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', timeZone: hours?.tz })
  const fmtDate = (ms: number, span: number) => hours ? fmtTime(ms) :
    new Date(ms).toLocaleDateString(lang, span > 300 * DAY ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })

  // The readings nearest the pointer, one per series
  const read = useMemo(() => {
    if (at === null || !g) return null
    const ms = x0 + at * (x1 - x0)
    return shown.map(s => {
      let best: { x: number; y: number } | null = null
      for (const p of s.points) if ((!zoom.zoomed || (p.x >= x0 && p.x <= x1)) && (!best || Math.abs(p.x - ms) < Math.abs(best.x - ms))) best = p
      return best && { s, p: best }
    }).filter(Boolean) as { s: Series; p: { x: number; y: number } }[]
  }, [at, g, shown])
  const clip = 'clip' + useId().replace(/\W/g, '')

  return (
    <div className="tchart" ref={ref} {...zoom.on}>
      {g && (
        <svg width={width} height={height} role="img" aria-label={series.map(s => s.name).join(', ')}>
          {g.yTicks.map(v => (
            <g key={v}>
              <line className="grid" x1={P.l} x2={P.l + w} y1={g.sy(v)} y2={g.sy(v)} />
              {numbers && <text className="axis" x={P.l - 6} y={g.sy(v) + 4} textAnchor="end">{num(v, g.step < 1 ? 1 : 0)}</text>}
            </g>
          ))}
          {g.xTicks.map((v, i) => (
            <text key={zoom.zoomed ? v : i} className="axis" x={g.sx(v)} y={height - 6} textAnchor={zoom.zoomed ? 'middle' : i === 0 ? 'start' : i === g.xTicks.length - 1 ? 'end' : 'middle'}>
              {fmtDate(v, x1 - x0)}
            </text>
          ))}
          <ZoomPlace zoom={zoom} x={P.l} y={P.t + h + 3} width={w} />
          <clipPath id={clip}><rect x={P.l - 3} y={P.t - 5} width={w + 6} height={h + 8} /></clipPath>
          <g clipPath={open ? `url(#${clip})` : undefined}>
          {refs.map(r => (
            <g key={r.label}>
              <line x1={P.l} x2={P.l + w} y1={g.sy(r.y)} y2={g.sy(r.y)} stroke={r.color ?? 'var(--label-3)'} strokeDasharray="4 4" strokeWidth="1" />
              {numbers && <text className="axis" x={P.l + 4} y={g.sy(r.y) - 4} textAnchor="start" style={{ fill: r.color ?? 'var(--label-3)' }}>{r.label}</text>}
            </g>
          ))}
          {shown.map(s => (
            <g key={s.name}>
              {s.bars && s.points.map((p, i) => {
                const wide = Math.max(1.5, Math.min(22, (w * (hours ? HOUR : DAY)) / (x1 - x0) - 2)), top = g.sy(p.y), r = Math.min(4, wide / 2)
                const x = g.sx(p.x) - wide / 2, foot = g.sy(0)
                return p.y > 0 && <path key={i} fill={s.color} opacity={read && read[0]?.p !== p ? 0.55 : 1}
                  d={`M${x} ${foot}V${Math.min(foot, top + r)}q0 ${-r} ${r} ${-r}h${wide - 2 * r}q${r} 0 ${r} ${r}V${foot}z`} />
              })}
              {s.line && stretches(s.points, hours?.gap).map((part, i) => (
                <polyline key={i} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
                  points={(part.length > 1 ? part : [part[0], part[0]]).map(p => `${g.sx(p.x).toFixed(1)},${g.sy(p.y).toFixed(1)}`).join(' ')} />
              ))}
              {/* Open enough, a line shows the readings it goes through */}
              {!s.bars && ((s.dots ?? !s.line) || (zoom.zoomed && s.points.length * 9 < w)) && s.points.map((p, i) => <circle key={i} cx={g.sx(p.x)} cy={g.sy(p.y)} r={s.points.length > 120 ? 2 : 3} fill={s.color} opacity={s.line && s.dots !== false ? 0.5 : 0.9} />)}
            </g>
          ))}
          </g>
          {read?.[0] && <line x1={g.sx(read[0].p.x)} x2={g.sx(read[0].p.x)} y1={P.t} y2={P.t + h} stroke="var(--label-3)" strokeWidth="1" />}
          {read?.filter(({ s }) => !s.bars).map(({ s, p }) => <circle key={s.name} cx={g.sx(p.x)} cy={g.sy(p.y)} r="4.5" fill={s.color} stroke="var(--surface)" strokeWidth="2" />)}
        </svg>
      )}
      {read?.length ? (
        <div className="read">
          {hours ? bars ? `${fmtTime(read[0].p.x - HOUR / 2)}–${fmtTime(read[0].p.x + HOUR / 2)}` : fmtTime(read[0].p.x) : new Date(read[0].p.x).toLocaleDateString(lang, { day: 'numeric', month: 'short' })}{numbers ? ' · ' : ''}
          {numbers ? <>{read.map(({ s, p }) => `${num(p.y, s.digits ?? 0)}`).join(' / ')} {unit}</> : null}
        </div>
      ) : null}
      <button className="chart-eye" aria-label={numbers ? t('Hide the numbers') : t('Show the numbers')} aria-pressed={!numbers}
        onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setNumbers(!numbers) }}>
        {numbers ? <Icon.eye /> : <Icon.eyeOff />}
      </button>
      <ZoomBack zoom={zoom} />
    </div>
  )
}
