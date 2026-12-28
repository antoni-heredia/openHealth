// Readings over time: each series as dots (the readings) and/or a 2 px line (a trend), quiet grid lines, optional
// reference lines (the home blood-pressure limits) and a crosshair that reads the nearest day. Without numbers
// (lib/chartNumbers.ts, the eye in its corner): the same shape and dates, no values. With [hours], one day by its hours.

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { lang, num, t } from '../i18n.ts'
import { useChartNumbers } from '../lib/chartNumbers.ts'
import { Icon } from './icons.tsx'

export interface Series { name: string; color: string; points: { x: number; y: number }[]; dots?: boolean; line?: boolean; digits?: number }

const PAD = { l: 40, r: 10, t: 22, b: 22 }
/** Without the values on the left, the plot takes the room. */
const BARE = { ...PAD, l: 10 }
const DAY = 86400_000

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

export function TrendChart({ series, refs = [], height = 200, unit = '', from, to, hours }: {
  series: Series[]
  /** Horizontal lines: a limit and its label. */
  refs?: { y: number; label: string; color?: string }[]
  height?: number
  unit?: string
  from?: number
  to?: number
  /** A day by its hours, in the zone it was measured in. A line is cut where nothing was measured for [gap] ms. */
  hours?: { tz: string; gap: number }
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

  const g = useMemo(() => {
    const all = series.flatMap(s => s.points)
    if (!all.length) return null
    const xs = all.map(p => p.x)
    const ys = [...all.map(p => p.y), ...refs.map(r => r.y)]
    const x0 = from ?? Math.min(...xs)
    const x1 = Math.max(to ?? Math.max(...xs), x0 + DAY)
    let lo = Math.min(...ys)
    let hi = Math.max(...ys)
    if (hi - lo < 1) { lo -= 1; hi += 1 }
    const step = niceStep(hi - lo, 4)
    lo = Math.floor(lo / step) * step
    hi = Math.ceil(hi / step) * step
    const w = Math.max(60, width - P.l - P.r)
    const h = height - P.t - P.b
    const sx = (v: number) => P.l + ((v - x0) / (x1 - x0)) * w
    const sy = (v: number) => P.t + (1 - (v - lo) / (hi - lo)) * h
    const yTicks: number[] = []
    for (let v = lo; v <= hi + step / 2; v += step) yTicks.push(Number(v.toFixed(6)))
    // About one date label per 90 px
    const n = hours ? 5 : Math.max(2, Math.min(6, Math.floor(w / 90)))
    const xTicks = Array.from({ length: n }, (_, i) => x0 + ((x1 - x0) * i) / (n - 1))
    return { x0, x1, sx, sy, yTicks, xTicks, w, h, step }
  }, [series, refs, width, height, from, to, P, hours])

  const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', timeZone: hours?.tz })
  const fmtDate = (ms: number, span: number) => hours ? fmtTime(ms) :
    new Date(ms).toLocaleDateString(lang, span > 300 * DAY ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })

  // The readings nearest the pointer, one per series
  const read = useMemo(() => {
    if (at === null || !g) return null
    return series.map(s => {
      let best: { x: number; y: number } | null = null
      for (const p of s.points) if (!best || Math.abs(p.x - at) < Math.abs(best.x - at)) best = p
      return best && { s, p: best }
    }).filter(Boolean) as { s: Series; p: { x: number; y: number } }[]
  }, [at, g, series])

  const onMove = (clientX: number) => {
    const el = ref.current
    if (!el || !g) return
    const x = clientX - el.getBoundingClientRect().left
    const f = Math.min(1, Math.max(0, (x - P.l) / g.w))
    setAt(g.x0 + f * (g.x1 - g.x0))
  }

  return (
    <div className="tchart" ref={ref} onPointerMove={e => onMove(e.clientX)} onPointerDown={e => onMove(e.clientX)} onPointerLeave={() => setAt(null)}>
      {g && (
        <svg width={width} height={height} role="img" aria-label={series.map(s => s.name).join(', ')}>
          {g.yTicks.map(v => (
            <g key={v}>
              <line className="grid" x1={P.l} x2={P.l + g.w} y1={g.sy(v)} y2={g.sy(v)} />
              {numbers && <text className="axis" x={P.l - 6} y={g.sy(v) + 4} textAnchor="end">{num(v, g.step < 1 ? 1 : 0)}</text>}
            </g>
          ))}
          {g.xTicks.map((v, i) => (
            <text key={i} className="axis" x={g.sx(v)} y={height - 6} textAnchor={i === 0 ? 'start' : i === g.xTicks.length - 1 ? 'end' : 'middle'}>
              {fmtDate(v, g.x1 - g.x0)}
            </text>
          ))}
          {refs.map(r => (
            <g key={r.label}>
              <line x1={P.l} x2={P.l + g.w} y1={g.sy(r.y)} y2={g.sy(r.y)} stroke={r.color ?? 'var(--label-3)'} strokeDasharray="4 4" strokeWidth="1" />
              {numbers && <text className="axis" x={P.l + 4} y={g.sy(r.y) - 4} textAnchor="start" style={{ fill: r.color ?? 'var(--label-3)' }}>{r.label}</text>}
            </g>
          ))}
          {series.map(s => (
            <g key={s.name}>
              {s.line && stretches(s.points, hours?.gap).map((part, i) => (
                <polyline key={i} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
                  points={(part.length > 1 ? part : [part[0], part[0]]).map(p => `${g.sx(p.x).toFixed(1)},${g.sy(p.y).toFixed(1)}`).join(' ')} />
              ))}
              {(s.dots ?? !s.line) && s.points.map((p, i) => <circle key={i} cx={g.sx(p.x)} cy={g.sy(p.y)} r={s.points.length > 120 ? 2 : 3} fill={s.color} opacity={s.line ? 0.5 : 0.9} />)}
            </g>
          ))}
          {read?.[0] && <line x1={g.sx(read[0].p.x)} x2={g.sx(read[0].p.x)} y1={P.t} y2={P.t + g.h} stroke="var(--label-3)" strokeWidth="1" />}
          {read?.map(({ s, p }) => <circle key={s.name} cx={g.sx(p.x)} cy={g.sy(p.y)} r="4.5" fill={s.color} stroke="var(--surface)" strokeWidth="2" />)}
        </svg>
      )}
      {read?.length ? (
        <div className="read">
          {hours ? fmtTime(read[0].p.x) : new Date(read[0].p.x).toLocaleDateString(lang, { day: 'numeric', month: 'short' })}{numbers ? ' · ' : ''}
          {numbers ? <>{read.map(({ s, p }) => `${num(p.y, s.digits ?? 0)}`).join(' / ')} {unit}</> : null}
        </div>
      ) : null}
      <button className="chart-eye" aria-label={numbers ? t('Hide the numbers') : t('Show the numbers')} aria-pressed={!numbers}
        onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setNumbers(!numbers) }}>
        {numbers ? <Icon.eye /> : <Icon.eyeOff />}
      </button>
    </div>
  )
}
