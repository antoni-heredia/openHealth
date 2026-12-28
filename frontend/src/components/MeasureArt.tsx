// What is seen while the band measures: a ring that fills in the time it takes and, inside, something of what it looks for:
// a heart, water that rises, uneven beats, a slow breath, the wave of an artery. None of it is a reading: many bands say nothing until they end.
// The value comes at the end, counting up. Its styles are in styles.css (.ma-…).

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { num, t } from '../i18n.ts'
import { VITAL_COLORS, VITAL_UNITS, type VitalMetric } from '../lib/bandText.ts'
import { vitalText } from '../lib/describe.ts'
import { VITAL_ICONS } from './icons.tsx'

/** waiting: looking for the band, or reading it first; nothing: over, without a value. */
export type Measuring = 'waiting' | 'measuring' | 'done' | 'nothing'

const css = (o: Record<`--${string}`, string | number>) => o as CSSProperties
const each = (n: number, f: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => f(i))
/** Four waves in 400, so that half of it is where it began. */
const WAVE = `M0 10 ${each(8, i => `Q${i * 50 + 25} ${i % 2 ? 20 : 0} ${i * 50 + 50} 10`).join(' ')} V200 H0 Z`

const Heart = () => (
  <div className="ma-heart">
    {each(3, i => <i key={i} style={css({ '--i': i })} />)}
    <svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.6-9.3C1 8.5 2.8 4.8 6.4 4.5 8.6 4.3 10.4 5.5 12 7.6c1.6-2.1 3.4-3.3 5.6-3.1 3.6.3 5.4 4 4 7.2C19.5 16.4 12 21 12 21z" /></svg>
  </div>
)
const Water = () => (
  <div className="ma-water">
    {each(2, i => <svg key={i} viewBox="0 0 400 200" preserveAspectRatio="none"><path d={WAVE} /></svg>)}
    {each(6, i => <i key={i} style={css({ '--i': i, '--x': `${[22, 67, 41, 80, 54, 33][i]}%`, '--s': `${[7, 5, 9, 6, 4, 6][i]}px` })} />)}
  </div>
)
const Beats = () => (
  <div className="ma-beats">
    {[34, 58, 88, 50, 100, 66, 92, 46, 28].map((h, i) => <i key={i} style={css({ '--h': `${h}%`, '--t': `${[1.15, .9, 1.4, 1.05, 1.25, .95, 1.5, 1.1, 1.3][i]}s`, '--g': `${[0, 4, 0, 9, 2, 7, 0, 5, 0][i]}px` })} />)}
  </div>
)
const Breath = () => <div className="ma-breath">{each(6, i => <i key={i} style={css({ '--i': i })} />)}</div>
/** Four beats of an artery in 400: up at once, down slowly, with the notch of the valve that closes; between its two levels. */
const BEATS = each(4, i => `C${i * 100 + 6} 100 ${i * 100 + 12} 0 ${i * 100 + 20} 0 C${i * 100 + 31} 0 ${i * 100 + 36} 50 ${i * 100 + 43} 54 C${i * 100 + 48} 57 ${i * 100 + 50} 42 ${i * 100 + 57} 44 C${i * 100 + 70} 48 ${i * 100 + 82} 92 ${i * 100 + 100} 100`).join(' ')
const Pulse = () => (
  <div className="ma-pulse">
    <i /><i />
    <svg viewBox="0 0 400 100" preserveAspectRatio="none">
      <defs><linearGradient id="ma-pulse" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--c)" stopOpacity=".5" /><stop offset="1" stopColor="var(--c)" stopOpacity="0" /></linearGradient></defs>
      <path d={`M0 100 ${BEATS} Z`} /><path d={`M0 100 ${BEATS}`} />
    </svg>
  </div>
)
const ARTS: Record<VitalMetric, () => ReactNode> = { hr: Heart, spo2: Water, hrv: Beats, stress: Breath, temp: Breath, bp_sys: Pulse }

/** Counts up to [value] when it comes, slower as it gets there. */
function useCount(value: number | null) {
  const [shown, setShown] = useState(value)
  useEffect(() => {
    if (value === null || matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(value); return }
    const from = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const x = Math.min(1, (now - from) / 900)
      setShown(value * (1 - (1 - x) ** 4))
      if (x < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [value])
  return shown
}

/** Whole seconds left of [seconds], while [on]. */
function useLeft(seconds: number, on: boolean) {
  const [left, setLeft] = useState(seconds)
  useEffect(() => {
    if (!on) return
    const from = Date.now()
    const tick = () => setLeft(Math.max(0, Math.ceil(seconds - (Date.now() - from) / 1000)))
    tick()
    const timer = setInterval(tick, 250)
    return () => clearInterval(timer)
  }, [seconds, on])
  return left
}

/** [dia]: the lower number, of a blood pressure. */
export function MeasureArt({ metric, seconds, state, value, dia = null }: { metric: VitalMetric; seconds: number; state: Measuring; value: number | null; dia?: number | null }) {
  const ring = useRef<SVGCircleElement>(null)
  const shown = useCount(value), lower = useCount(dia)
  const left = useLeft(seconds, state === 'measuring')
  const [Art, MetricIcon] = [ARTS[metric], VITAL_ICONS[metric]]
  // Almost whole in the time it takes; the rest, when it is over, from wherever it was
  useLayoutEffect(() => {
    const el = ring.current!
    const at = getComputedStyle(el).strokeDashoffset
    el.getAnimations().forEach(a => a.cancel())
    if (state === 'waiting') return
    const [from, to] = state === 'measuring' ? ['100', '3'] : [at, state === 'done' ? '0' : at]
    el.animate([{ strokeDashoffset: from }, { strokeDashoffset: to }], {
      duration: state === 'measuring' ? seconds * 1000 : 600, easing: state === 'measuring' ? 'linear' : 'cubic-bezier(.32, .72, 0, 1)', fill: 'forwards',
    })
  }, [state, seconds])
  return (
    <div className={`ma ma-${state}`} style={css({ '--c': VITAL_COLORS[metric], '--secs': `${seconds}s` })}>
      <div className="ma-glow" />
      <svg className="ma-ring" viewBox="0 0 240 240" role="progressbar" aria-label={t('Measuring')} aria-valuemin={0} aria-valuemax={seconds} aria-valuenow={state === 'measuring' ? seconds - left : undefined}>
        <circle cx="120" cy="120" r="110" />
        <circle ref={ring} cx="120" cy="120" r="110" pathLength="100" />
      </svg>
      <div className="ma-in">
        {state === 'waiting' && <div className="ma-icon"><MetricIcon /></div>}
        {(state === 'measuring' || state === 'done') && <div className="ma-art"><Art /></div>}
        {state === 'nothing' && <div className="ma-value"><b>—</b></div>}
        {shown !== null && value !== null && <div className={'ma-value' + (dia !== null ? ' pair' : '')}><b>{vitalText(metric, shown, lower)}</b><span>{metric === 'hr' ? t('bpm') : VITAL_UNITS[metric]}</span></div>}
      </div>
      {state === 'done' && <div className="ma-burst">{each(16, i => <i key={i} style={css({ '--i': i })} />)}</div>}
      <div className="ma-left" aria-hidden="true">{state === 'measuring' && left > 0 ? `${num(left)} s` : ''}</div>
    </div>
  )
}
