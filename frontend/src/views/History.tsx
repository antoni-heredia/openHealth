// Weight and Blood pressure: the readings over a range (a month, three, a year, all), on a chart and in a list.

import { useState } from 'react'
import { api, type Measurement, type MeasurementType } from '../api.ts'
import { useSession } from '../context.ts'
import { t } from '../i18n.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Chips, Empty, Group, Screen, Spinner, Tile, useData } from '../components/ui.tsx'
import { TrendChart } from '../components/TrendChart.tsx'
import { ageOn, bpAverage, fatRanges, HOME_LIMIT, trendDays } from '../../../core/health.ts'
import type { BpValue, WeightValue } from '../../../core/measurements.ts'
import { weightIn, weightUnit } from '../lib/describe.ts'
import { CompositionCard, METRICS, metricText, type Metric } from '../components/Composition.tsx'
import { ReadingRow, ReadingSheet } from './Reading.tsx'
import { AddSheet } from './Add.tsx'
import { Fab } from './Today.tsx'
import { isNative } from '../lib/native.ts'
import { typedIn } from '../lib/devices.ts'

const DAY = 86400_000
type Range = '30' | '90' | '365' | 'all'

function useReadings(type: MeasurementType, range: Range) {
  const from = range === 'all' ? undefined : Date.now() - Number(range) * DAY
  return useData(() => api.measurements({ type, from, limit: 1000 }), [type, range])
}

function RangeChips({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return <Chips value={value} onChange={onChange} options={[
    { value: '30', label: t('Month') }, { value: '90', label: t('3 months') }, { value: '365', label: t('Year') }, { value: 'all', label: t('All') },
  ]} />
}

function List({ list, reload }: { list: Measurement[]; reload: () => void }) {
  const [open, setOpen] = useState<Measurement | null>(null)
  const [shown, setShown] = useState(30)
  return (
    <>
      <Group title={t('Readings')}>
        {list.slice(0, shown).map(m => <ReadingRow key={m.id} m={m} onOpen={() => setOpen(m)} />)}
      </Group>
      {list.length > shown && <button className="linklike" onClick={() => setShown(n => n + 60)}>{t('Show more')}</button>}
      {open && <ReadingSheet m={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </>
  )
}

const noon = (day: string) => new Date(day + 'T12:00:00Z').getTime()

export function Weight() {
  const { imperial, profile } = useSession()
  const [range, setRange] = useState<Range>('90')
  const [metric, setMetric] = useState<Metric>('kg')
  const [adding, setAdding] = useState(false)
  const data = useReadings('weight', range)
  const list = data.data?.measurements ?? []
  const from = range === 'all' ? undefined : Date.now() - Number(range) * DAY
  const hasComposition = list.some(m => (m.value as WeightValue).fatPct !== undefined)
  const shown: Metric = hasComposition || metric === 'kg' ? metric : 'kg'
  const days = trendDays(list, m => (m.value as unknown as Record<string, number | undefined>)[shown])
  const last = days.at(-1)
  const first = days[0]
  const kgish = shown === 'kg' || shown === 'muscleKg' || shown === 'boneKg'
  const conv = (v: number) => (kgish ? weightIn(v, imperial) : v)
  const unit = kgish ? weightUnit(imperial) : shown === 'visceralFat' ? '' : '%'
  const age = ageOn(profile?.birthDate)
  const fr = fatRanges(profile?.sex, age)
  const refs = shown === 'kg' && profile?.goalWeightKg ? [{ y: weightIn(profile.goalWeightKg, imperial), label: t('Goal'), color: 'var(--green)' }]
    : shown === 'fatPct' && fr ? [{ y: fr[1], label: t('Healthy up to {n} %', { n: fr[1] }), color: 'var(--lv-healthy)' }]
    : shown === 'visceralFat' ? [{ y: 10, label: t('High from 10'), color: 'var(--lv-high)' }] : []
  const metrics = (Object.keys(METRICS) as Metric[]).filter(k => k === 'kg' || list.some(m => (m.value as unknown as Record<string, unknown>)[k] !== undefined))

  return (
    <Screen title={t('Weight')}>
      <RangeChips value={range} onChange={setRange} />
      {!data.data && <Spinner />}
      {data.data && !list.length && <Empty icon={<Icon.scale />} title={t('No weigh-ins here')} text={t('Type one in with +, or wait for the scale once the phone app reads it.')} />}
      {last && first && (
        <>
          <Card>
            {metrics.length > 1 && (
              <div className="metric-chips">
                {metrics.map(k => (
                  <button key={k} className={'chip' + (k === shown ? ' on' : '')} style={k === shown ? { background: METRICS[k].color, color: '#000' } : undefined} onClick={() => setMetric(k)}>
                    {t(METRICS[k].name)}
                  </button>
                ))}
              </div>
            )}
            <div className="metric-head">
              <span className="reading"><span className="big" style={{ fontSize: 30 }}>{metricText(shown, last.trend, imperial)}</span><span className="unit">{t('trend')}</span></span>
              <span className={'delta ' + (METRICS[shown].up === null || last.trend === first.trend ? '' : (last.trend > first.trend) === METRICS[shown].up ? 'good' : 'bad')}>
                {last.trend - first.trend > 0 ? '▲' : last.trend < first.trend ? '▼' : ''} {metricText(shown, Math.abs(last.trend - first.trend), imperial)}
              </span>
            </div>
            <TrendChart unit={unit} from={from} to={Date.now()} height={220} refs={refs}
              series={[
                { name: t(METRICS[shown].name), color: METRICS[shown].color, dots: true, digits: METRICS[shown].digits, points: days.map(d => ({ x: noon(d.day), y: conv(d.value) })) },
                { name: t('Trend'), color: 'var(--d-trend)', line: true, dots: false, digits: METRICS[shown].digits, points: days.map(d => ({ x: noon(d.day), y: conv(d.trend) })) },
              ]} />
            <div className="note" style={{ marginTop: 8 }}>
              {t('{n} days with a reading.', { n: days.length })} {t('The line is the trend: it follows where you are going and how fast, without trailing behind like an average, and water or a big dinner barely move it.')}
            </div>
          </Card>
          <CompositionCard list={list} profile={profile} imperial={imperial} picked={shown} onPick={k => { setMetric(k); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
          <List list={list} reload={data.reload} />
        </>
      )}
      <Fab onClick={() => setAdding(true)} />
      {adding && <AddSheet type="weight" onClose={() => setAdding(false)} onSaved={m => { setAdding(false); data.reload(); if (isNative) typedIn(m) }} />}
    </Screen>
  )
}

export function Pressure() {
  const [range, setRange] = useState<Range>('30')
  const [adding, setAdding] = useState(false)
  const data = useReadings('bp', range)
  const list = data.data?.measurements ?? []
  const from = range === 'all' ? undefined : Date.now() - Number(range) * DAY
  const week = bpAverage(list, Date.now() - 7 * DAY)
  const all = list.length ? bpAverage(list, 0) : null

  return (
    <Screen title={t('Blood pressure')}>
      <RangeChips value={range} onChange={setRange} />
      {!data.data && <Spinner />}
      {data.data && !list.length && <Empty icon={<Icon.pressure />} title={t('No readings here')} text={t('Type one in with +, or wait for the monitor once the phone app reads it.')} />}
      {list.length > 0 && (
        <>
          <Card>
            <TrendChart unit="mmHg" from={from} to={Date.now()} height={220}
              refs={[{ y: HOME_LIMIT.sys, label: '135', color: 'var(--d-sys)' }, { y: HOME_LIMIT.dia, label: '85', color: 'var(--d-dia)' }]}
              series={[
                { name: t('Systolic'), color: 'var(--d-sys)', dots: true, points: list.map(m => ({ x: m.at, y: (m.value as BpValue).sys })) },
                { name: t('Diastolic'), color: 'var(--d-dia)', dots: true, points: list.map(m => ({ x: m.at, y: (m.value as BpValue).dia })) },
              ]} />
            <div className="note" style={{ marginTop: 8 }}>{t('At home, an average of 135/85 or more counts as high. Measure for 7 days, morning and evening, two readings each time.')}</div>
          </Card>
          <div className="row2">
            {week && <Tile label={t('Last 7 days')} value={`${week.sys}/${week.dia}`} note={t('{n} readings · {m} mornings · {e} evenings', { n: week.n, m: week.morning, e: week.evening })} />}
            {all && <Tile label={t('Whole range')} value={`${all.sys}/${all.dia}`} note={all.pulse ? `${all.pulse} ${t('bpm')}` : undefined} />}
          </div>
          <List list={list} reload={data.reload} />
        </>
      )}
      <Fab onClick={() => setAdding(true)} />
      {adding && <AddSheet type="bp" onClose={() => setAdding(false)} onSaved={m => { setAdding(false); data.reload(); if (isNative) typedIn(m) }} />}
    </Screen>
  )
}
