// The stages of a night: a thin bar split by them, and how long each lasted.

import { t } from '../i18n.ts'
import { STAGE_COLORS, STAGE_NAMES, STAGE_ORDER } from '../lib/bandText.ts'
import { durationText } from '../lib/activityText.tsx'
import type { SleepStats } from '../../../core/sleep.ts'

const minutes = (n: number) => durationText(n * 60_000)

/** Each stage with its colour and how long it lasted. */
export function StageLegend({ s }: { s: SleepStats }) {
  const staged = s.deep + s.light + s.rem > 0
  if (!staged) return null
  return (
    <span className="mass-legend">
      {[...STAGE_ORDER].reverse().filter(x => s[x] > 0).map(x => <span key={x}><i style={{ background: STAGE_COLORS[x] }} />{t(STAGE_NAMES[x])} <b>{minutes(s[x])}</b></span>)}
    </span>
  )
}

/** A night in one thin bar, split by its stages; the legend under it says how long each. */
export function StageBar({ s }: { s: SleepStats }) {
  const parts = [...STAGE_ORDER].reverse().filter(x => s[x] > 0)
  if (parts.length < 2) return null
  return <span className="mass-bar thin">{parts.map(x => <span key={x} style={{ flexGrow: s[x], background: STAGE_COLORS[x] }} />)}</span>
}
