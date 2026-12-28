// Today: the latest of each reading with what it means (the weight trend, the blood-pressure category and the week's
// home average). Training, runs and food join it when the sister apps are linked (ROADMAP.md, v0.3).

import { useState } from 'react'
import { api, type Measurement } from '../api.ts'
import { useSession } from '../context.ts'
import { num, t } from '../i18n.ts'
import { navigate } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Empty, lit, Screen, Spinner, Tile, useData } from '../components/ui.tsx'
import { TrendChart } from '../components/TrendChart.tsx'
import { BP_CATEGORIES } from '../../../core/health.ts'
import type { BpValue, WeightValue } from '../../../core/measurements.ts'
import { ageText, BP_NAMES, bpColor, weightIn, weightText, weightUnit } from '../lib/describe.ts'
import { AddSheet } from './Add.tsx'
import { DeviceButtons } from './Devices.tsx'
import { isNative } from '../lib/native.ts'
import { typedIn } from '../lib/devices.ts'
import { useBand } from '../lib/bands.ts'
import { UpdateCard } from '../components/AppUpdate.tsx'
import { ActivityToday } from './Activity.tsx'
import { BandToday } from './Sleep.tsx'
import { DIRECTION_ARROWS, DIRECTION_NAMES, direction, useChartNumbers } from '../lib/chartNumbers.ts'

const DAY = 86400_000

export function Fab({ onClick }: { onClick: () => void }) {
  return <button className="fab" onClick={onClick} aria-label={t('New reading')}><Icon.plus /></button>
}

export function Today() {
  const { user, imperial } = useSession()
  const summary = useData(() => api.summary())
  const [adding, setAdding] = useState(false)
  const s = summary.data
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
  const { news } = useBand()
  const band = useData(() => api.vitals(), [news])
  const banded = !!band.data && (band.data.night !== null || band.data.metrics.length > 0)
  const nothing = s && !s.weight && !s.bp && !s.restingHr && !s.spo2 && !banded

  const w = s?.weight
  const b = s?.bp
  const wv = w?.latest.value as WeightValue | undefined
  const bv = b?.latest.value as BpValue | undefined
  const since = Date.now() - 30 * DAY
  const recent = w?.days.filter(d => new Date(d.day + 'T12:00:00Z').getTime() >= since) ?? []
  // Without numbers (lib/chartNumbers.ts): the weight's way, not its figures; steady within 0.1 kg a week
  const [numbers] = useChartNumbers()
  const way = direction(w?.weeklyRate ?? 0, 0.1)

  return (
    <Screen title={user.displayName ? t('Hello, {name}', { name: user.displayName }) : t('Hello')} subtitle={today.charAt(0).toUpperCase() + today.slice(1)}>
      {!s && !summary.error && <Spinner />}
      {summary.error && <Card><div className="error">{t('Could not load. Try again.')}</div></Card>}
      {isNative && <UpdateCard />}
      {isNative && <DeviceButtons onSaved={summary.reload} />}
      <BandToday vitals={band.data} />
      {nothing && (
        <Empty icon={<Icon.health />} title={t('Nothing here yet')} text={isNative ? t('Step on the scale or read the monitor with the buttons above, or type a reading in with +.') : t('Weigh yourself or take your blood pressure, and type it in with +.')}
          action={<button className="btn small" onClick={() => setAdding(true)}><Icon.plus />{t('New reading')}</button>} />
      )}
      {w && wv && (
        <Card className="appear lit" style={lit('var(--d-weight)')} onClick={() => navigate('/weight')}>
          <div className="card-head">
            <span className="kicker" style={{ color: 'var(--d-weight)' }}>{t('Weight')}</span>
            <span className="small muted">{ageText(w.latest.at)}</span>
          </div>
          {numbers ? (
            <>
            <div className="reading"><span className="big">{num(weightIn(wv.kg, imperial), 1)}</span><span className="unit">{weightUnit(imperial)}</span></div>
            <div className="small muted" style={{ marginTop: 2 }}>
              {t('Trend {w}', { w: weightText(w.trend, imperial) })}
              {w.weeklyRate !== null && ` · ${w.weeklyRate > 0 ? '+' : ''}${weightText(w.weeklyRate, imperial, 2)} ${t('a week')}`}
            </div>
            </>
          ) : (
            <div className="reading"><span className="big">{DIRECTION_ARROWS[way]} {t(DIRECTION_NAMES[way])}</span><span className="unit">{t('trend')}</span></div>
          )}
          {recent.length > 1 && (
            <div style={{ marginTop: 10 }}>
              <TrendChart still height={110} unit={weightUnit(imperial)} from={since} to={Date.now()} series={[
                { name: t('Weigh-ins'), color: 'var(--d-weight)', dots: true, digits: 1, points: recent.map(d => ({ x: new Date(d.day + 'T12:00:00Z').getTime(), y: weightIn(d.kg, imperial) })) },
                { name: t('Trend'), color: 'var(--d-trend)', line: true, dots: false, digits: 1, points: recent.map(d => ({ x: new Date(d.day + 'T12:00:00Z').getTime(), y: weightIn(d.trend, imperial) })) },
              ]} />
            </div>
          )}
          {numbers && <div className="row3" style={{ marginTop: 10 }}>
            {w.bmi !== null && <Tile label={t('BMI')} value={num(w.bmi, 1)} />}
            {w.toGoal !== null && <Tile label={t('To your goal')} value={w.toGoal === 0 ? t('There') : weightText(Math.abs(w.toGoal), imperial)} note={w.toGoal < 0 ? t('below it') : undefined} />}
            {wv.fatPct !== undefined && <Tile label={t('Body fat')} value={num(wv.fatPct, 1)} unit="%" />}
          </div>}
        </Card>
      )}
      {b && bv && (
        <Card className="appear lit" style={lit('var(--d-sys)')} onClick={() => navigate('/pressure')}>
          <div className="card-head">
            <span className="kicker" style={{ color: 'var(--d-sys)' }}>{t('Blood pressure')}</span>
            <span className="small muted">{ageText(b.latest.at)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div className="reading"><span className="big">{bv.sys}/{bv.dia}</span><span className="unit">mmHg{bv.pulse ? ` · ${bv.pulse} ${t('bpm')}` : ''}</span></div>
            <span className="pill" style={{ background: bpColor(b.category) }}>{t(BP_NAMES[b.category])}</span>
          </div>
          <div className="bp-scale" aria-hidden="true">
            {BP_CATEGORIES.map((c, i) => <span key={c} className={c === b.category ? 'on' : ''} style={{ background: `var(--bp-${i})` }} />)}
          </div>
          {b.week && (
            <div className="small" style={{ marginTop: 10 }}>
              <span className="muted">{t('Last 7 days at home')}: </span>
              <span className="num" style={{ fontWeight: 600, color: b.week.high ? 'var(--orange)' : undefined }}>{b.week.sys}/{b.week.dia}</span>
              <span className="muted"> · {t('{n} readings', { n: b.week.n })}{b.week.high ? ` · ${t('above 135/85')}` : ''}</span>
            </div>
          )}
          {bv.irregular && <div className="small" style={{ marginTop: 6, color: 'var(--orange)' }}>{t('The monitor saw an irregular pulse.')}</div>}
        </Card>
      )}
      {(s?.restingHr || s?.spo2) && (
        <div className="row2">
          {s.restingHr && <Tile label={t('Resting heart rate')} icon={<Icon.pulse />} value={(s.restingHr.latest.value as { bpm: number }).bpm} unit={t('bpm')} note={ageText(s.restingHr.latest.at)} />}
          {s.spo2 && <Tile label={t('Oxygen saturation')} icon={<Icon.drop />} value={num((s.spo2.latest.value as { pct: number }).pct, 0)} unit="%" note={ageText(s.spo2.latest.at)} />}
        </div>
      )}
      <ActivityToday />
      {s && !nothing && <div className="note" style={{ padding: '0 4px' }}>{t('openHealth is not a medical device: talk to your doctor about what the readings mean for you.')}</div>}
      <Fab onClick={() => setAdding(true)} />
      {adding && <AddSheet onClose={() => setAdding(false)} onSaved={(m: Measurement) => { setAdding(false); summary.reload(); if (isNative) typedIn(m) }} />}
    </Screen>
  )
}
