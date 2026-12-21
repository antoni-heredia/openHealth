// Readings over time: each series as dots (the readings) and/or a 2 px line (a trend), quiet grid lines, optional
// reference lines (the home blood-pressure limits) and a crosshair that reads the nearest day.

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { lang, num } from '../i18n.ts'

export interface Series { name: string; color: string; points: { x: number; y: number }[]; dots?: boolean; line?: boolean; digits?: number }

const PAD = { l: 40, r: 10, t: 22, b: 22 }
const DAY = 86400_000

function niceStep(span: number, ticks: number) {
  const raw = span / ticks
  const p = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) ?? raw
}

export function TrendChart({ series, refs = [], height = 200, unit = '', from, to }: {
  series: Series[]
  /** Horizontal lines: a limit and its label. */
  refs?: { y: number; label: string; color?: string }[]
  height?: number
  unit?: string
  from?: number
  to?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const [at, setAt] = useState<number | null>(null)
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
    const w = Math.max(60, width - PAD.l - PAD.r)
    const h = height - PAD.t - PAD.b
    const sx = (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * w
    const sy = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * h
    const yTicks: number[] = []
    for (let v = lo; v <= hi + step / 2; v += step) yTicks.push(Number(v.toFixed(6)))
    // About one date label per 90 px
    const n = Math.max(2, Math.min(6, Math.floor(w / 90)))
    const xTicks = Array.from({ length: n }, (_, i) => x0 + ((x1 - x0) * i) / (n - 1))
    return { x0, x1, sx, sy, yTicks, xTicks, w, h, step }
  }, [series, refs, width, height, from, to])

  const fmtDate = (ms: number, span: number) =>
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
    const f = Math.min(1, Math.max(0, (x - PAD.l) / g.w))
    setAt(g.x0 + f * (g.x1 - g.x0))
  }

  return (
    <div className="tchart" ref={ref} onPointerMove={e => onMove(e.clientX)} onPointerDown={e => onMove(e.clientX)} onPointerLeave={() => setAt(null)}>
      {g && (
        <svg width={width} height={height} role="img" aria-label={series.map(s => s.name).join(', ')}>
          {g.yTicks.map(v => (
            <g key={v}>
              <line className="grid" x1={PAD.l} x2={PAD.l + g.w} y1={g.sy(v)} y2={g.sy(v)} />
              <text className="axis" x={PAD.l - 6} y={g.sy(v) + 4} textAnchor="end">{num(v, g.step < 1 ? 1 : 0)}</text>
            </g>
          ))}
          {g.xTicks.map((v, i) => (
            <text key={i} className="axis" x={g.sx(v)} y={height - 6} textAnchor={i === 0 ? 'start' : i === g.xTicks.length - 1 ? 'end' : 'middle'}>
              {fmtDate(v, g.x1 - g.x0)}
            </text>
          ))}
          {refs.map(r => (
            <g key={r.label}>
              <line x1={PAD.l} x2={PAD.l + g.w} y1={g.sy(r.y)} y2={g.sy(r.y)} stroke={r.color ?? 'var(--label-3)'} strokeDasharray="4 4" strokeWidth="1" />
              <text className="axis" x={PAD.l + 4} y={g.sy(r.y) - 4} textAnchor="start" style={{ fill: r.color ?? 'var(--label-3)' }}>{r.label}</text>
            </g>
          ))}
          {series.map(s => (
            <g key={s.name}>
              {s.line && s.points.length > 1 && (
                <polyline fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
                  points={s.points.map(p => `${g.sx(p.x).toFixed(1)},${g.sy(p.y).toFixed(1)}`).join(' ')} />
              )}
              {(s.dots ?? !s.line) && s.points.map((p, i) => <circle key={i} cx={g.sx(p.x)} cy={g.sy(p.y)} r={s.points.length > 120 ? 2 : 3} fill={s.color} opacity={s.line ? 0.5 : 0.9} />)}
            </g>
          ))}
          {read?.[0] && <line x1={g.sx(read[0].p.x)} x2={g.sx(read[0].p.x)} y1={PAD.t} y2={PAD.t + g.h} stroke="var(--label-3)" strokeWidth="1" />}
          {read?.map(({ s, p }) => <circle key={s.name} cx={g.sx(p.x)} cy={g.sy(p.y)} r="4.5" fill={s.color} stroke="var(--surface)" strokeWidth="2" />)}
        </svg>
      )}
      {read?.length ? (
        <div className="read">
          {new Date(read[0].p.x).toLocaleDateString(lang, { day: 'numeric', month: 'short' })} ·{' '}
          {read.map(({ s, p }) => `${num(p.y, s.digits ?? 0)}`).join(' / ')} {unit}
        </div>
      ) : null}
    </div>
  )
}
