// A small curve along the bottom of a card, in its colour (--c): the shape, no scale. Its styles are in styles.css (.spark).

import type { Point } from '../../../core/curves.ts'

/** The points in a box of 100 × 100, in pieces; and where the last one is. */
function pathsOf(points: Point[], span: number, gap: number) {
  const values = points.map(p => p[1])
  const [low, high] = [Math.min(...values), Math.max(...values)]
  const half = Math.max(span, high - low) / 2
  const [from, to] = [points[0][0], points[points.length - 1][0]]
  const x = (m: number) => ((m - from) / (to - from)) * 100
  const y = (v: number) => 50 - ((v - (low + high) / 2) / half) * 42
  const pieces: Point[][] = []
  points.forEach((p, i) => { if (!i || p[0] - points[i - 1][0] > gap) pieces.push([]); pieces[pieces.length - 1].push(p) })
  const at = (p: Point) => `${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`
  return {
    lines: pieces.map(g => 'M' + g.map(at).join('L')).join(''),
    areas: pieces.map(g => `M${x(g[0][0]).toFixed(1)} 100L${g.map(at).join('L')}L${x(g[g.length - 1][0]).toFixed(1)} 100Z`).join(''),
    end: y(points[points.length - 1][1]),
  }
}

/** [span]: the least that is seen from bottom to top; [gap]: the minutes without a value that cut the line. */
export function Spark({ id, points, span, gap }: { id: string; points: Point[]; span: number; gap: number }) {
  const s = pathsOf(points, span, gap)
  return (
    <span className="spark" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs><linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--c)" stopOpacity=".42" /><stop offset="1" stopColor="var(--c)" stopOpacity="0" /></linearGradient></defs>
        <path d={s.areas} fill={`url(#spark-${id})`} />
        <path d={s.lines} fill="none" stroke="var(--c)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <i style={{ top: `${s.end}%` }} />
    </span>
  )
}
