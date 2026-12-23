// A body filled from the feet up, a layer per part: the weight as muscle, bone and fat stacked (they add up to the
// whole), and the water on a body of its own (it is part of the lean mass, so it would overlap). A picture of how much
// of the weight each one is. The outline is MuscleMap's front view (MIT, via openGym; NOTICE.md), loaded on first use like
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

/** One body: its layers from the feet up, and what it says under it. */
export interface Fill { key: string; layers: { label: string; pct: number; color: string }[] }

function Figure({ body, fill, numbers }: { body: Outline; fill: Fill; numbers: boolean }) {
  const id = useId().replace(/:/g, '')
  const g = useRef<SVGGElement>(null)
  // The body's own top and bottom (the view box has margins): the level is a share of the body, feet to head
  const [box, setBox] = useState<{ y: number; h: number; x: number; w: number } | null>(null)
  useLayoutEffect(() => {
    try { const b = g.current!.getBBox(); if (b.height > 0) setBox({ x: b.x, y: b.y, w: b.width, h: b.height }) } catch { /* not laid out */ }
  }, [body])
  const [vx, vy, vw, vh] = body.vb.split(' ').map(Number)
  const b = box ?? { x: vx, y: vy, w: vw, h: vh }
  // Each layer starts where the one below ends
  let from = 0
  const bands = fill.layers.map(l => {
    const pct = Math.max(0, Math.min(100 - from, l.pct))
    const band = { ...l, pct, bottom: b.y + b.h * (1 - from / 100), top: b.y + b.h * (1 - (from + pct) / 100) }
    from += pct
    return band
  })
  return (
    <figure className="body-fill">
      <svg viewBox={`${b.x - 10} ${b.y - 10} ${b.w + 20} ${b.h + 20}`} role="img" aria-label={bands.map(l => numbers ? `${l.label} ${num(l.pct, 1)} %` : l.label).join(', ')}>
        <defs>
          <clipPath id={`c${id}`}>{body.paths.map((d, i) => <path key={i} d={d} />)}</clipPath>
        </defs>
        <g ref={g} className="body-empty">{body.paths.map((d, i) => <path key={i} d={d} />)}</g>
        <g clipPath={`url(#c${id})`}>
          {bands.map((l, i) => (
            <rect key={l.label} className="body-level" x={b.x - 10} y={l.top} width={b.w + 20}
              height={l.bottom - l.top + (i === 0 ? 10 : 0.5)} style={{ fill: l.color }} />
          ))}
        </g>
      </svg>
      <figcaption>
        {bands.slice().reverse().map(l => (
          <span key={l.label} className="layer">{numbers ? <b className="num" style={{ color: l.color }}>{num(l.pct, l.pct < 10 ? 1 : 0)} %</b> : <i className="swatch" style={{ background: l.color }} />} {l.label}</span>
        ))}
      </figcaption>
    </figure>
  )
}

export function BodyFill({ sex, fills, numbers = true }: { sex: 'f' | 'm' | null | undefined; fills: Fill[]; numbers?: boolean }) {
  const body = useOutline(sex === 'f' ? 'female' : 'male')
  if (!body) return <div className="body-fills" style={{ minHeight: 180 }} />
  return <div className={'body-fills n' + fills.length}>{fills.map(f => <Figure key={f.key} body={body} fill={f} numbers={numbers} />)}</div>
}
