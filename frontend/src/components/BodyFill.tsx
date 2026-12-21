// A body filled from the feet up to a percentage, one per measure (fat, muscle, water): a picture of how much of the
// weight each one is. The outline is MuscleMap's front view (MIT, via openGym; NOTICE.md), loaded on first use like
// openGym's body map, since it weighs ~50 KB.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { num } from '../i18n.ts'

type Outline = { vb: string; paths: string[] }
let CACHE: Record<'male' | 'female', Outline> | null = null
let PENDING: Promise<Record<'male' | 'female', Outline>> | null = null

function useOutline(sex: 'male' | 'female') {
  const [body, setBody] = useState<Outline | null>(CACHE?.[sex] ?? null)
  useEffect(() => {
    if (CACHE) { setBody(CACHE[sex]); return }
    let alive = true
    PENDING ??= import('../lib/bodyOutline.ts').then(m => (CACHE = m.BODY))
    PENDING.then(b => { if (alive) setBody(b[sex]) }).catch(() => {})
    return () => { alive = false }
  }, [sex])
  return body
}

export interface Fill { label: string; pct: number; color: string }

function Figure({ body, fill }: { body: Outline; fill: Fill }) {
  const id = useId().replace(/:/g, '')
  const g = useRef<SVGGElement>(null)
  // The body's own top and bottom (the view box has margins): the level is a share of the body, feet to head
  const [box, setBox] = useState<{ y: number; h: number; x: number; w: number } | null>(null)
  useLayoutEffect(() => {
    try { const b = g.current!.getBBox(); if (b.height > 0) setBox({ x: b.x, y: b.y, w: b.width, h: b.height }) } catch { /* not laid out */ }
  }, [body])
  const [vx, vy, vw, vh] = body.vb.split(' ').map(Number)
  const b = box ?? { x: vx, y: vy, w: vw, h: vh }
  const pct = Math.max(0, Math.min(100, fill.pct))
  const level = b.y + b.h * (1 - pct / 100)
  return (
    <figure className="body-fill">
      <svg viewBox={`${b.x - 10} ${b.y - 10} ${b.w + 20} ${b.h + 20}`} role="img" aria-label={`${fill.label} ${num(pct, 1)} %`}>
        <defs>
          <clipPath id={`c${id}`}>{body.paths.map((d, i) => <path key={i} d={d} />)}</clipPath>
        </defs>
        <g ref={g} className="body-empty">{body.paths.map((d, i) => <path key={i} d={d} />)}</g>
        <g clipPath={`url(#c${id})`}>
          <rect className="body-level" x={b.x - 10} y={level} width={b.w + 20} height={b.y + b.h - level + 10} style={{ fill: fill.color }} />
          <line x1={b.x - 10} x2={b.x + b.w + 10} y1={level} y2={level} style={{ stroke: fill.color }} className="body-surface" />
        </g>
      </svg>
      <figcaption>
        <span className="num" style={{ color: fill.color }}>{num(pct, pct < 10 ? 1 : 0)} %</span>
        <span>{fill.label}</span>
      </figcaption>
    </figure>
  )
}

export function BodyFill({ sex, fills }: { sex: 'f' | 'm' | null | undefined; fills: Fill[] }) {
  const body = useOutline(sex === 'f' ? 'female' : 'male')
  if (!body) return <div className="body-fills" style={{ minHeight: 180 }} />
  return <div className="body-fills">{fills.map(f => <Figure key={f.label} body={body} fill={f} />)}</div>
}
