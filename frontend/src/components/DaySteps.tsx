// A day's steps by the hour, as the band counted them, and the minutes walked and run when it tells them apart.

import { useState } from 'react'
import { api } from '../api.ts'
import { num, t } from '../i18n.ts'
import { durationText } from '../lib/activityText.tsx'
import { useBand } from '../lib/bands.ts'
import { dayStart, dayText } from '../lib/describe.ts'
import type { Curve } from '../../../core/curves.ts'
import { Icon } from './icons.tsx'
import { TrendChart } from './TrendChart.tsx'
import { Card, Tile, useData } from './ui.tsx'

const HOUR = 3600_000

/** What was counted in each hour, in the middle of it. */
function byHour(c: Curve) {
  const start = dayStart(c.day, c.tz), hours = new Map<number, number>()
  for (const [minute, n] of c.points ?? []) { const h = Math.floor((minute * 60_000 - start) / HOUR); hours.set(h, (hours.get(h) ?? 0) + n) }
  return [...hours].map(([h, y]) => ({ x: start + (h + 0.5) * HOUR, y }))
}

/** The days between two (YYYY-MM-DD) with steps of a band, the last one first to show; without any, nothing. */
export function DaySteps({ from, to }: { from?: string; to: string }) {
  const { news } = useBand()
  const [picked, setPicked] = useState<string | null>(null)
  // A server from before the bands has none
  const days = useData(() => api.curves({ metric: 'steps', from, to, points: false }).catch(() => null), [from, to, news])
  const list = days.data?.curves ?? []
  const found = list.findIndex(c => c.day === picked)
  const i = found < 0 ? list.length - 1 : found
  const day = list[i]?.day
  const one = useData(async () => {
    if (!day) return null
    const [steps, walk, run] = await Promise.all(['steps', 'walk_min', 'run_min'].map(metric => api.curves({ metric, from: day, to: day })))
    return { steps: steps.curves[0] ?? null, walk: walk.curves[0]?.sum, run: run.curves[0]?.sum }
  }, [day, news])
  const steps = one.data?.steps
  if (!day || !steps) return null
  const { walk, run } = one.data!
  return (
    <Card>
      <div className="cal-head">
        <button className="icon-btn small" aria-label={t('Previous day')} disabled={i <= 0} onClick={() => setPicked(list[i - 1].day)}><Icon.back /></button>
        <div className="cal-title">{dayText(day)}</div>
        <button className="icon-btn small" aria-label={t('Next day')} disabled={i >= list.length - 1} onClick={() => setPicked(list[i + 1].day)}><Icon.chevron /></button>
      </div>
      <TrendChart height={150} from={dayStart(steps.day, steps.tz)} to={dayStart(steps.day, steps.tz, 1)} hours={{ tz: steps.tz, gap: HOUR }}
        series={[{ name: t('Steps'), color: 'var(--d-activity)', bars: true, digits: 0, points: byHour(steps) }]} />
      <div className={walk && run ? 'row3' : 'row2'} style={{ marginTop: 10 }}>
        <Tile label={t('Steps')} value={num(steps.sum)} note={t('From the band')} />
        {!!walk && <Tile label={t('Walking')} value={durationText(walk * 60_000)} />}
        {!!run && <Tile label={t('Running')} value={durationText(run * 60_000)} />}
      </div>
    </Card>
  )
}
