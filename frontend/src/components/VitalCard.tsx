// One of what the band measures, on Today: the last value and the day's curve under it, all in its colour. The colour says
// which measure it is, never whether the value is good or bad. Its styles are in styles.css (.vital-card…).

import type { CSSProperties } from 'react'
import type { Point } from '../../../core/curves.ts'
import type { VitalMetric as Latest } from '../../../core/vitals.ts'
import { num, t } from '../i18n.ts'
import { VITAL_COLORS, VITAL_DIGITS, VITAL_NAMES, VITAL_UNITS, type VitalMetric } from '../lib/bandText.ts'
import { timeText } from '../lib/describe.ts'
import { navigate } from '../router.ts'
import { VITAL_ICONS } from './icons.tsx'

/** The least that is seen from bottom to top, so that a quiet day looks quiet. */
const SPAN: Record<VitalMetric, number> = { hr: 40, spo2: 8, hrv: 40, stress: 40, temp: 3 }
/** Minutes without a value that cut the line: some bands give the oxygen once an hour. */
const GAP = 90

/** The day's curve in a box of 100 × 100, in pieces; and where its last point is. */
function spark(points: Point[], span: number) {
  const values = points.map(p => p[1])
  const [low, high] = [Math.min(...values), Math.max(...values)]
  const half = Math.max(span, high - low) / 2
  const [from, to] = [points[0][0], points[points.length - 1][0]]
  const x = (m: number) => ((m - from) / (to - from)) * 100
  const y = (v: number) => 50 - ((v - (low + high) / 2) / half) * 42
  const pieces: Point[][] = []
  points.forEach((p, i) => { if (!i || p[0] - points[i - 1][0] > GAP) pieces.push([]); pieces[pieces.length - 1].push(p) })
  const at = (p: Point) => `${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`
  return {
    lines: pieces.map(g => 'M' + g.map(at).join('L')).join(''),
    areas: pieces.map(g => `M${x(g[0][0]).toFixed(1)} 100L${g.map(at).join('L')}L${x(g[g.length - 1][0]).toFixed(1)} 100Z`).join(''),
    end: y(points[points.length - 1][1]),
  }
}

export function VitalCard({ latest, points }: { latest: Latest; points: Point[] | undefined }) {
  const metric = latest.metric as VitalMetric
  const MetricIcon = VITAL_ICONS[metric]
  const s = points && points.length > 1 ? spark(points, SPAN[metric]) : null
  return (
    <button className="vital-card lit appear" style={{ '--c': VITAL_COLORS[metric] } as CSSProperties} onClick={() => navigate(`/vitals/${metric}`)}>
      <span className="top"><span className="halo"><MetricIcon /></span><span className="at">{timeText(latest.last[0] * 60_000, latest.tz)}</span></span>
      <span className="name">{t(VITAL_NAMES[metric])}</span>
      <span className="value">{num(latest.last[1], VITAL_DIGITS[metric])}<span className="unit">{metric === 'hr' ? t('bpm') : VITAL_UNITS[metric]}</span></span>
      <span className="spark" aria-hidden="true">
        {s && (
          <>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
              <defs><linearGradient id={`spark-${metric}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--c)" stopOpacity=".42" /><stop offset="1" stopColor="var(--c)" stopOpacity="0" /></linearGradient></defs>
              <path d={s.areas} fill={`url(#spark-${metric})`} />
              <path d={s.lines} fill="none" stroke="var(--c)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </svg>
            <i style={{ top: `${s.end}%` }} />
          </>
        )}
      </span>
    </button>
  )
}
