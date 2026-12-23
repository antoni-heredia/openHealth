// Body composition: what the weight is made of (a bar of fat, the rest of the lean mass and bone), each measure with
// how it changed over the last weeks, and where fat and visceral fat sit in their reference ranges (docs/HEALTH.md).

import { num, t } from '../i18n.ts'
import type { Measurement, WeightValue } from '../../../core/measurements.ts'
import { ageOn, fatLevel, fatRanges, massSplit, visceralLevel, type Level } from '../../../core/health.ts'
import type { Profile } from '../api.ts'
import { weightIn, weightText } from '../lib/describe.ts'
import { LEVEL_NAMES, METRIC_NAMES } from '../lib/compositionText.ts'
import { BodyFill } from './BodyFill.tsx'
import { DIRECTION_ARROWS, DIRECTION_NAMES, useChartNumbers } from '../lib/chartNumbers.ts'

export type Metric = 'kg' | 'fatPct' | 'muscleKg' | 'waterPct' | 'visceralFat' | 'boneKg'

/** For each measure: its name, unit, colour, and whether going up is good (null: neither). */
export const METRICS: Record<Metric, { name: string; color: string; up: boolean | null; digits: number }> = {
  kg: { name: METRIC_NAMES.kg, color: 'var(--d-weight)', up: null, digits: 1 },
  fatPct: { name: METRIC_NAMES.fatPct, color: 'var(--d-fat)', up: false, digits: 1 },
  muscleKg: { name: METRIC_NAMES.muscleKg, color: 'var(--d-muscle)', up: true, digits: 1 },
  waterPct: { name: METRIC_NAMES.waterPct, color: 'var(--d-water)', up: true, digits: 1 },
  visceralFat: { name: METRIC_NAMES.visceralFat, color: 'var(--d-visceral)', up: false, digits: 0 },
  boneKg: { name: METRIC_NAMES.boneKg, color: 'var(--d-bone)', up: null, digits: 1 },
}

export { LEVEL_NAMES }
const LEVEL_COLOR: Record<Level, string> = { low: 'var(--lv-low)', healthy: 'var(--lv-healthy)', high: 'var(--lv-high)', 'very-high': 'var(--lv-very-high)' }

const DAY = 86400_000

/** A measure as text in the person's units. */
export function metricText(metric: Metric, v: number, imperial: boolean) {
  if (metric === 'kg' || metric === 'muscleKg' || metric === 'boneKg') return weightText(v, imperial)
  if (metric === 'visceralFat') return num(v, 0)
  return `${num(v, 1)} %`
}

/** A bar with coloured zones and a marker where the value is. */
function RangeBar({ value, zones, max }: { value: number; zones: [number, Level][]; max: number }) {
  // zones: [upper bound, level], ascending; the last runs to max
  const lo = 0
  const pct = (v: number) => `${Math.min(100, Math.max(0, ((v - lo) / (max - lo)) * 100))}%`
  let from = lo
  return (
    <div className="range-bar" aria-hidden="true">
      {zones.map(([to, level], i) => {
        const el = <span key={i} style={{ left: pct(from), width: `calc(${pct(Math.min(to, max))} - ${pct(from)})`, background: LEVEL_COLOR[level] }} />
        from = to
        return el
      })}
      <i style={{ left: pct(value) }} />
    </div>
  )
}

/** The latest reading with a composition, and the one about [weeks] weeks before it (for the change). */
function pair(list: Measurement[], weeks = 4) {
  const withFat = list.filter(m => (m.value as WeightValue).fatPct !== undefined).sort((a, b) => b.at - a.at)
  const latest = withFat[0]
  if (!latest) return null
  const before = withFat.find(m => m.at <= latest.at - (weeks * 7 - 3) * DAY) ?? withFat[withFat.length - 1]
  return { latest, before: before.id === latest.id ? null : before }
}

export function CompositionCard({ list, profile, imperial, onPick, picked, bare = false }: {
  list: Measurement[]; profile: Profile | null; imperial: boolean; onPick?: (m: Metric) => void; picked?: Metric
  /** Inside a sheet: no card of its own, no heading. */
  bare?: boolean
}) {
  // Without numbers (lib/chartNumbers.ts): the levels and the way each measure goes, not its figures
  const [numbers] = useChartNumbers()
  const p = pair(list)
  if (!p) return null
  const v = p.latest.value as WeightValue
  const b = p.before?.value as WeightValue | undefined
  const split = massSplit(v)!
  const age = ageOn(profile?.birthDate, new Date(p.latest.at))
  const fr = fatRanges(profile?.sex, age)
  const days = p.before ? Math.round((p.latest.at - p.before.at) / DAY) : 0
  const tiles: Metric[] = (['fatPct', 'muscleKg', 'waterPct', 'visceralFat', 'boneKg'] as Metric[]).filter(k => v[k as keyof WeightValue] !== undefined)

  const change = (k: Metric) => {
    const a = v[k as keyof WeightValue] as number | undefined
    const c = b?.[k as keyof WeightValue] as number | undefined
    if (a === undefined || c === undefined) return null
    const d = a - c
    const shown = k === 'muscleKg' || k === 'boneKg' ? weightIn(Math.abs(d), imperial) : Math.abs(d)
    if (shown < (k === 'visceralFat' ? 0.5 : 0.05)) return <span className="delta">{numbers ? '=' : `${DIRECTION_ARROWS.steady} ${t(DIRECTION_NAMES.steady)}`}</span>
    const good = METRICS[k].up === null ? null : (d > 0) === METRICS[k].up
    return <span className={'delta ' + (good === null ? '' : good ? 'good' : 'bad')}>{numbers ? `${d > 0 ? '▲' : '▼'} ${num(shown, METRICS[k].digits)}` : `${d > 0 ? DIRECTION_ARROWS.up : DIRECTION_ARROWS.down} ${t(d > 0 ? DIRECTION_NAMES.up : DIRECTION_NAMES.down)}`}</span>
  }

  const part = (kg: number) => `${num((kg / v.kg) * 100, 0)} %`
  return (
    <div className={bare ? 'comp' : 'card comp appear'}>
      {!bare && (
        <div className="card-head">
          <span className="kicker" style={{ color: 'var(--d-fat)' }}>{t('Body composition')}</span>
          <span className="small muted">{new Date(p.latest.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
        </div>
      )}
      <div className="mass-bar" role="img" aria-label={t('Fat {f}, lean mass {l}, bone {b}', { f: weightText(split.fatKg, imperial), l: weightText(split.restKg, imperial), b: weightText(split.boneKg, imperial) })}>
        <span style={{ flex: split.fatKg, background: 'var(--d-fat)' }} />
        <span style={{ flex: split.restKg, background: 'var(--d-muscle)' }} />
        {split.boneKg > 0 && <span style={{ flex: split.boneKg, background: 'var(--d-bone)' }} />}
      </div>
      <div className="mass-legend">
        <span><i style={{ background: 'var(--d-fat)' }} />{t('Fat')}{numbers && <> <b>{weightText(split.fatKg, imperial)}</b> <span className="muted">{part(split.fatKg)}</span></>}</span>
        <span><i style={{ background: 'var(--d-muscle)' }} />{t('Lean mass')}{numbers && <> <b>{weightText(split.restKg, imperial)}</b> <span className="muted">{part(split.restKg)}</span></>}</span>
        {split.boneKg > 0 && <span><i style={{ background: 'var(--d-bone)' }} />{t('Bone')}{numbers && <> <b>{weightText(split.boneKg, imperial)}</b></>}</span>}
      </div>

      <BodyFill sex={profile?.sex} numbers={numbers} fills={[
        // The weight: muscle from the feet, then bone, then fat (they add up to it)
        { key: 'weight', layers: [
          { label: t('Muscle'), pct: (split.restKg / v.kg) * 100, color: 'var(--d-muscle)' },
          ...(split.boneKg > 0 ? [{ label: t('Bone'), pct: (split.boneKg / v.kg) * 100, color: 'var(--d-bone)' }] : []),
          { label: t('Fat'), pct: (split.fatKg / v.kg) * 100, color: 'var(--d-fat)' },
        ] },
        ...(v.waterPct !== undefined ? [{ key: 'water', layers: [{ label: t('Water'), pct: v.waterPct, color: 'var(--d-water)' }] }] : []),
      ]} />
      <div className="comp-grid">
        {tiles.map(k => {
          const value = v[k as keyof WeightValue] as number
          const level = k === 'fatPct' && fr ? fatLevel(value, fr) : k === 'visceralFat' ? visceralLevel(Math.round(value)) : null
          return (
            <button key={k} className={'comp-tile' + (picked === k ? ' on' : '')} onClick={onPick ? () => onPick(k) : undefined} disabled={!onPick} style={{ '--c': METRICS[k].color } as React.CSSProperties}>
              <span className="label"><i />{t(METRICS[k].name)}</span>
              <span className="big num">{numbers ? metricText(k, value, imperial) : level ? t(LEVEL_NAMES[level]) : (change(k) ?? '—')}</span>
              <span className="foot">
                {(numbers || level) && change(k)}
                {level && numbers && <span className="lvl" style={{ color: LEVEL_COLOR[level] }}>{t(LEVEL_NAMES[level])}</span>}
              </span>
              {k === 'fatPct' && fr && (
                <RangeBar value={value} max={Math.max(fr[2] + 10, value + 3)} zones={[[fr[0], 'low'], [fr[1], 'healthy'], [fr[2], 'high'], [99, 'very-high']]} />
              )}
              {k === 'visceralFat' && <RangeBar value={value} max={Math.max(24, value + 2)} zones={[[10, 'healthy'], [15, 'high'], [99, 'very-high']]} />}
            </button>
          )
        })}
      </div>
      {!bare && <div className="note" style={{ marginTop: 8 }}>
        {p.before ? t('Changes against {n} days before.', { n: days }) + ' ' : ''}
        {fr ? (numbers ? t('Healthy body fat for your age and sex: {a}–{b} %.', { a: fr[0], b: fr[1] }) + ' ' : '') : t('Add your date of birth and sex in You to see the healthy range.') + ' '}
        {t('Scale estimates: compare trends over weeks, at the same time of day.')}
      </div>}
    </div>
  )
}
