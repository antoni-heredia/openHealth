// A day's steps by the hour, the band's and Health Connect's together (core/curves.ts stepsTogether), and the minutes walked and
// run when the band tells them apart.

import { useState } from 'react'
import { api } from '../api.ts'
import { num, t } from '../i18n.ts'
import { durationText } from '../lib/activityText.tsx'
import { useBand } from '../lib/bands.ts'
import { dayStart, dayText, timeText } from '../lib/describe.ts'
import { stepsTogether, type Curve, type Point } from '../../../core/curves.ts'
import type { ShareModel } from '../lib/shareCard.ts'
import { Icon } from './icons.tsx'
import { ShareButton } from './ShareSheet.tsx'
import { TrendChart } from './TrendChart.tsx'
import { Card, Tile, useData } from './ui.tsx'

const HOUR = 3600_000

/** What was counted in each hour, in the middle of it. */
function byHour(points: Point[], start: number) {
  const hours = new Map<number, number>()
  for (const [minute, n] of points) { const h = Math.floor((minute * 60_000 - start) / HOUR); hours.set(h, (hours.get(h) ?? 0) + n) }
  return [...hours].map(([h, y]) => ({ x: start + (h + 0.5) * HOUR, y }))
}

/** The days between two (YYYY-MM-DD) with steps through them, the last one first to show; without any, nothing. */
export function DaySteps({ from, to }: { from?: string; to: string }) {
  const { news } = useBand()
  const [picked, setPicked] = useState<string | null>(null)
  // A server from before the bands has none
  const days = useData(async () => {
    const of = await Promise.all(['steps', 'steps_hc'].map(metric => api.curves({ metric, from, to, points: false }).catch(() => null)))
    return [...new Set(of.flatMap(r => r?.curves ?? []).map(c => c.day))].sort()
  }, [from, to, news])
  const list = days.data ?? []
  const found = picked ? list.indexOf(picked) : -1
  const i = found < 0 ? list.length - 1 : found
  const day = list[i]
  const one = useData(async () => {
    if (!day) return null
    const [band, hc, walk, run] = (await Promise.all(['steps', 'steps_hc', 'walk_min', 'run_min'].map(metric => api.curves({ metric, from: day, to: day })))).map(r => r.curves[0])
    const tz = (band ?? hc)?.tz
    if (!tz) return null
    const of = (c?: Curve) => (c ? { tz: c.tz, points: c.points ?? [] } : null)
    return { day, tz, points: stepsTogether(of(band), of(hc)), note: !hc ? t('From the band') : band ? t('Band and Health Connect') : t('Health Connect'), walk: walk?.sum, run: run?.sum }
  }, [day, news])
  if (!day || !one.data) return null
  const { tz, points, note, walk, run } = one.data
  const start = dayStart(one.data.day, tz)
  const hours = byHour(points, start), total = num(points.reduce((n, p) => n + p[1], 0))
  const chart = { from: start, to: dayStart(one.data.day, tz, 1), hours: { tz, gap: HOUR }, series: [{ name: t('Steps'), color: 'var(--d-activity)', bars: true, digits: 0, points: hours }] }
  const share = (): ShareModel => ({
    title: t('Steps'), color: 'var(--d-activity)', date: dayText(one.data!.day), value: total,
    figures: [...(walk ? [{ label: t('Walking'), value: durationText(walk * 60_000) }] : []), ...(run ? [{ label: t('Running'), value: durationText(run * 60_000) }] : [])],
    chart,
    rows: hours.filter(h => h.y > 0).sort((a, b) => a.x - b.x).map(h => ({ label: `${timeText(h.x - HOUR / 2, tz)} – ${timeText(h.x + HOUR / 2, tz)}`, value: num(h.y) })),
  })
  return (
    <Card>
      <div className="cal-head">
        <button className="icon-btn small" aria-label={t('Previous day')} disabled={i <= 0} onClick={() => setPicked(list[i - 1])}><Icon.back /></button>
        <div className="cal-title">{dayText(one.data.day)}</div>
        <button className="icon-btn small" aria-label={t('Next day')} disabled={i >= list.length - 1} onClick={() => setPicked(list[i + 1])}><Icon.chevron /></button>
        <ShareButton model={share} name="steps" />
      </div>
      <TrendChart height={150} {...chart} />
      <div className={walk && run ? 'row3' : 'row2'} style={{ marginTop: 10 }}>
        <Tile label={t('Steps')} value={total} note={note} />
        {!!walk && <Tile label={t('Walking')} value={durationText(walk * 60_000)} />}
        {!!run && <Tile label={t('Running')} value={durationText(run * 60_000)} />}
      </div>
    </Card>
  )
}
