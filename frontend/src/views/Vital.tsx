// What a band measures through the day (heart rate, oxygen, variability, stress, skin temperature, its blood pressure): one
// screen for all of them, a day by its hours and the days of the range behind it.

import { useMemo, useState } from 'react'
import { api } from '../api.ts'
import { num, t, tn } from '../i18n.ts'
import { goBack, linkTo } from '../router.ts'
import { Icon, VITAL_ICONS } from '../components/icons.tsx'
import { MeasureSheet } from '../components/MeasureSheet.tsx'
import { ShareButton } from '../components/ShareSheet.tsx'
import { Card, Empty, Group, Row, Screen, Spinner, Tile, useData } from '../components/ui.tsx'
import { orNeedsServer } from '../components/SyncBar.tsx'
import { TrendChart, type Series } from '../components/TrendChart.tsx'
import { SECOND, VITAL_COLORS, VITAL_DIGITS, VITAL_NAMES, VITAL_NOTES, VITAL_UNITS, type VitalMetric } from '../lib/bandText.ts'
import { modelOf, useBand } from '../lib/bands.ts'
import { chartStart, dayStart, dayText, timeText, vitalText } from '../lib/describe.ts'
import { isNative, phoneSettings } from '../lib/native.ts'
import type { ShareModel } from '../lib/shareCard.ts'
import { rangeText, useRange } from './History.tsx'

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
  const latestOf = useData(() => api.vitals(), [news])
  const never = !!latestOf.data && !latestOf.data.metrics.some(m => m.metric === metric)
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
  // The ones that also come one by one
  const summary = useData(() => (metric === 'spo2' || metric === 'hr' ? api.summary() : Promise.resolve(null)), [metric])
  const typed = metric === 'spo2' && summary.data?.spo2 ? '/readings/spo2' : metric === 'hr' && summary.data?.restingHr ? '/readings/resting_hr' : null
  const MetricIcon = VITAL_ICONS[metric]
  const pts = (points?: [number, number][]) => (points ?? []).map(p => ({ x: p[0] * 60_000, y: p[1] }))
  // Without a cuff: an image goes about on its own, and it says where it comes from
  const ours = pair ? ` · ${t('From the band')}` : ''
  const said = (v: number, dia?: number | null) => vitalText(metric, v, dia) + (unit ? ` ${unit}` : '')
  const dayChart = c && {
    from: dayStart(c.day, c.tz), to: dayStart(c.day, c.tz, 1), hours: { tz: c.tz, gap: metric === 'hr' ? HOUR / 2 : 2 * HOUR },
    series: [
      { name: t(pair ? 'Systolic' : VITAL_NAMES[metric]), color, line: !pair, dots: pair, digits, points: pts(c.points) },
      ...(second ? [{ name: t(pair ? 'Diastolic' : 'Lowest'), color: 'var(--label-2)', dots: true, digits, points: pts(second.points) }] : []),
    ] as Series[],
  }
  const shareDay = (): ShareModel => {
    const hours = new Map<string, [number, number][]>()
    for (const p of c!.points ?? []) { const h = timeText(p[0] * 60_000, c!.tz).replace(/:\d\d/, ':00'); hours.set(h, [...(hours.get(h) ?? []), p]) }
    const dia = new Map(second?.points ?? [])
    return {
      title: t(VITAL_NAMES[metric]), color, date: dayText(c!.day), value: vitalText(metric, c!.avg, pair ? second?.avg : null), unit,
      note: `${t('Average')} · ${tn(c!.n, '{n} reading', '{n} readings')}${ours}`,
      figures: pair ? (latest ? [{ label: t('Latest'), value: vitalText(metric, latest[1], dia.get(latest[0])) }] : []) : [
        { label: t('Lowest'), value: said(lowest!) }, { label: t('Highest'), value: said(c!.max) },
      ],
      chart: dayChart!,
      // One by one the few of a day; the many, by the hour
      rows: pair || c!.n <= 24
        ? (c!.points ?? []).map(p => ({ label: timeText(p[0] * 60_000, c!.tz), value: said(p[1], pair ? dia.get(p[0]) : null) })).reverse()
        : [...hours].map(([label, of]) => ({ label, value: said(of.reduce((n, p) => n + p[1], 0) / of.length) })).reverse(),
    }
  }
  const shareRange = (): ShareModel => {
    const mean = (of: { avg: number }[]) => of.reduce((n, x) => n + x.avg, 0) / of.length
    const lows = new Map((days.data?.low ?? []).map(x => [x.day, x])), dia = whole.flatMap(x => lows.get(x.day) ?? [])
    const start = noon(chartStart(first, whole[0].day, last))
    return {
      title: t(VITAL_NAMES[metric]), color, date: rangeText(start, noon(last)), value: vitalText(metric, mean(whole), pair && dia.length ? mean(dia) : null), unit,
      note: `${t('Average')} · ${tn(whole.length, '{n} day', '{n} days')}${ours}`,
      figures: pair ? [] : [
        { label: t('Lowest'), value: said(Math.min(...(dia.length ? dia : whole).map(x => x.min))) }, { label: t('Highest'), value: said(Math.max(...whole.map(x => x.max))) },
      ],
      chart: { from: start, to: noon(last), series: range },
      rows: whole.map(x => ({ label: dayText(x.day), value: said(x.avg, pair ? lows.get(x.day)?.avg : null) })).reverse(),
    }
  }

  return (
    <Screen title={t(VITAL_NAMES[metric])} back={() => goBack('/health')}>
      {chips}
      {!days.data && !days.error && <Spinner />}
      {(days.error || one.error) && <Card><div className="error">{orNeedsServer(days.error ?? one.error, t('Could not load. Try again.'))}</div></Card>}
      {days.data && !list.length && (never
        ? <Empty icon={<Icon.band />} title={t('Nothing yet')} text={isNative ? t('It comes from a band.') : t('It comes from a band, with the phone app.')}
          action={isNative && !band ? <a className="btn small" {...linkTo('/you/band')}><Icon.band />{t('Add a band')}</a> : undefined} />
        : <Empty icon={<MetricIcon />} title={t('Nothing in these dates')} text={t('Try a longer range.')} />)}
      {day && c && (
        <Card>
          <div className="cal-head">
            <button className="icon-btn small" aria-label={t('Previous day')} disabled={i <= 0} onClick={() => setPicked(list[i - 1].day)}><Icon.back /></button>
            <div className="cal-title">{dayText(day)}</div>
            <button className="icon-btn small" aria-label={t('Next day')} disabled={i >= list.length - 1} onClick={() => setPicked(list[i + 1].day)}><Icon.chevron /></button>
            <ShareButton model={shareDay} name={metric} />
          </div>
          <div>
            <TrendChart height={200} unit={unit} {...dayChart!} />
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
      {measures && <button className="btn over" onClick={() => setMeasuring(true)}><MetricIcon />{t('Measure now')}</button>}
      {measuring && <MeasureSheet metric={metric} onClose={() => { setPicked(null); setMeasuring(false) }} />}
      {whole.length > 1 && (
        <Card>
          <div className="card-head"><span className="kicker">{t('Day by day')}</span>
            {range.length > 1 && <span className="legend">{range.map(s => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</span>}
            <ShareButton model={shareRange} name={`${metric}-days`} /></div>
          <div><TrendChart height={180} unit={unit} from={noon(chartStart(first, whole[0].day, last))} to={noon(last)} series={range} /></div>
        </Card>
      )}
      {typed && <Group><Row icon={<MetricIcon />} color={color} title={t('Single readings')} sub={t('Typed in, or from Health Connect')} href={linkTo(typed)} /></Group>}
      {list.length > 0 && <div className="note" style={{ padding: '0 4px' }}>{t(VITAL_NOTES[metric])}</div>}
    </Screen>
  )
}
