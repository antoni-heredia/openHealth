// What a band measures through the day (heart rate, oxygen, variability, stress, skin temperature, its blood pressure): one
// screen for all of them, a day by its hours and the days of the range behind it.

import { useMemo, useState } from 'react'
import { api } from '../api.ts'
import { num, t, tn } from '../i18n.ts'
import { navigate } from '../router.ts'
import { Icon, VITAL_ICONS } from '../components/icons.tsx'
import { MeasureSheet } from '../components/MeasureSheet.tsx'
import { Card, Empty, Group, Row, Screen, Spinner, Tile, useData } from '../components/ui.tsx'
import { TrendChart, type Series } from '../components/TrendChart.tsx'
import { SECOND, VITAL_COLORS, VITAL_DIGITS, VITAL_NAMES, VITAL_NOTES, VITAL_UNITS, type VitalMetric } from '../lib/bandText.ts'
import { modelOf, useBand } from '../lib/bands.ts'
import { chartStart, dayStart, dayText, timeText, vitalText } from '../lib/describe.ts'
import { isNative, phoneSettings } from '../lib/native.ts'
import { useRange } from './History.tsx'

const localDay = (ms: number) => new Intl.DateTimeFormat('en-CA').format(ms)
const noon = (day: string) => Date.parse(day + 'T12:00:00Z')
const HOUR = 3600_000

export function Vital({ metric }: { metric: VitalMetric }) {
  const { from, to, chips } = useRange('vital.' + metric, '30')
  const { news } = useBand()
  const first = from === undefined ? undefined : localDay(from)
  const last = localDay(to)
  // Oxygen comes with the lowest of each hour, from the bands that give it; blood pressure, with its lower number
  const low = SECOND[metric]
  const pair = metric === 'bp_sys'
  const days = useData(async () => {
    const [a, b] = await Promise.all([api.curves({ metric, from: first, to: last, points: false }), low ? api.curves({ metric: low, from: first, to: last, points: false }) : null])
    return { main: a.curves, low: b?.curves ?? [] }
  }, [metric, first, last, news])
  const list = days.data?.main ?? []
  const [picked, setPicked] = useState<string | null>(null)
  const i = Math.max(0, picked ? list.findIndex(c => c.day === picked) : list.length - 1)
  const day = list[i]?.day
  const one = useData(async () => {
    if (!day) return null
    const [a, b] = await Promise.all([api.curves({ metric, from: day, to: day }), low ? api.curves({ metric: low, from: day, to: day }) : null])
    return { main: a.curves[0] ?? null, low: b?.curves[0] ?? null }
  }, [metric, day, news])

  const unit = metric === 'hr' ? t('bpm') : VITAL_UNITS[metric]
  const digits = VITAL_DIGITS[metric]
  const color = VITAL_COLORS[metric]
  const c = one.data?.main
  const second = one.data?.low
  const lowest = second ? second.min : c?.min
  const latest = c?.points?.at(-1)
  // Only days that are over: half a day, with its night and without its afternoon, is no average
  const today = localDay(Date.now())
  const whole = list.filter(x => x.day < today)
  const range = useMemo((): Series[] => {
    const lows = (low ? days.data?.low ?? [] : metric === 'hr' ? list : []).filter(x => x.day < today)
    if (pair) return [whole, lows].map((of, i) => ({ name: t(i ? 'Diastolic' : 'Systolic'), color: i ? 'var(--label-2)' : color, line: true, dots: true, digits, points: of.map(x => ({ x: noon(x.day), y: x.avg })) }))
    return [
      { name: t('Average'), color, line: true, digits, points: whole.map(x => ({ x: noon(x.day), y: x.avg })) },
      ...(lows.length ? [{ name: t('Lowest'), color: 'var(--label-2)', dots: true, digits, points: lows.map(x => ({ x: noon(x.day), y: x.min })) }] : []),
    ]
  }, [days.data, metric])
  const band = isNative ? phoneSettings().band : null
  const measures = !!band && !!modelOf(band)?.model.measures?.[metric]
  const [measuring, setMeasuring] = useState(false)
  const MetricIcon = VITAL_ICONS[metric]
  const pts = (points?: [number, number][]) => (points ?? []).map(p => ({ x: p[0] * 60_000, y: p[1] }))

  return (
    <Screen title={t(VITAL_NAMES[metric])} back={() => navigate('/health')}>
      {chips}
      {!days.data && !days.error && <Spinner />}
      {(days.error || one.error) && <Card><div className="error">{t('Could not load. Try again.')}</div></Card>}
      {days.data && !list.length && <Empty icon={<Icon.band />} title={t('Nothing in these dates')} text={t('Try a longer range.')} />}
      {day && c && (
        <Card>
          <div className="cal-head">
            <button className="icon-btn small" aria-label={t('Previous day')} disabled={i <= 0} onClick={() => setPicked(list[i - 1].day)}><Icon.back /></button>
            <div className="cal-title">{dayText(day)}</div>
            <button className="icon-btn small" aria-label={t('Next day')} disabled={i >= list.length - 1} onClick={() => setPicked(list[i + 1].day)}><Icon.chevron /></button>
          </div>
          <div style={{ marginTop: 14 }}>
            <TrendChart height={200} unit={unit} from={dayStart(c.day, c.tz)} to={dayStart(c.day, c.tz, 1)} hours={{ tz: c.tz, gap: metric === 'hr' ? HOUR / 2 : 2 * HOUR }} series={[
              { name: t(pair ? 'Systolic' : VITAL_NAMES[metric]), color, line: !pair, dots: pair, digits, points: pts(c.points) },
              ...(second ? [{ name: t(pair ? 'Diastolic' : 'Lowest'), color: 'var(--label-2)', dots: true, digits, points: pts(second.points) }] : []),
            ]} />
          </div>
          {pair ? (
            <div className="row2" style={{ marginTop: 10 }}>
              <Tile label={t('Average')} value={vitalText(metric, c.avg, second?.avg)} note={tn(c.n, '{n} reading', '{n} readings')} />
              {latest && <Tile label={t('Latest')} value={vitalText(metric, latest[1], second?.points?.at(-1)?.[1])} note={timeText(latest[0] * 60_000, c.tz)} />}
            </div>
          ) : (
            <div className="row3" style={{ marginTop: 10 }}>
              <Tile label={t('Average')} value={num(c.avg, digits)} unit={unit} />
              <Tile label={t('Lowest')} value={num(lowest!, digits)} unit={unit} />
              <Tile label={t('Highest')} value={num(c.max, digits)} unit={unit} />
            </div>
          )}
        </Card>
      )}
      {measures && <Group><Row icon={<MetricIcon />} color={color} title={t('Measure now')} chevron={false} onClick={() => setMeasuring(true)} /></Group>}
      {measuring && <MeasureSheet metric={metric} onClose={() => { setPicked(null); setMeasuring(false) }} />}
      {whole.length > 1 && (
        <Card>
          <div className="card-head"><span className="kicker" style={{ color }}>{t('Day by day')}</span></div>
          <div style={{ marginTop: 14 }}><TrendChart height={180} unit={unit} from={noon(chartStart(first, whole[0].day, last))} to={noon(last)} series={range} /></div>
          {range.length > 1 && <div className="mass-legend">{range.map(s => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>}
        </Card>
      )}
      {list.length > 0 && <div className="note" style={{ padding: '0 4px' }}>{t(VITAL_NOTES[metric])}</div>}
    </Screen>
  )
}
