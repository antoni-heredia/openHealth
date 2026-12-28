// Health: the body's measures in one place: weight, blood pressure, lab tests, the ECG and what a band gives. Each opens its
// own screen.

import { api } from '../api.ts'
import { useSession } from '../context.ts'
import { lang, num, t, tn } from '../i18n.ts'
import { linkTo } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { Group, Row, Screen, useData } from '../components/ui.tsx'
import { BP_NAMES, weightText } from '../lib/describe.ts'
import { flagOf } from '../../../core/labs.ts'
import { useChartNumbers } from '../lib/chartNumbers.ts'
import { VITAL_COLORS, VITAL_DIGITS, VITAL_NAMES, VITAL_UNITS, VITALS } from '../lib/bandText.ts'
import { useBand } from '../lib/bands.ts'
import { durationText } from '../lib/activityText.tsx'
import { dayText as shortDay } from '../lib/describe.ts'

const dayText = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })

const VITAL_ICONS = { hr: Icon.pulse, spo2: Icon.drop, hrv: Icon.activity, stress: Icon.gauge, temp: Icon.flame }

export function Health() {
  const { imperial } = useSession()
  const [numbers] = useChartNumbers()
  const summary = useData(() => api.summary())
  const labs = useData(() => api.labs())
  const ecg = useData(() => api.ecgStrips())
  const { news } = useBand()
  const band = useData(() => api.vitals(), [news])
  const lastEcg = ecg.data?.strips[0]
  const s = summary.data
  const last = labs.data?.reports[0]
  const out = last ? last.results.filter(r => flagOf(r) !== null).length : 0
  return (
    <Screen title={t('Health')}>
      <Group>
        <Row icon={<Icon.scale />} color="var(--d-weight)" title={t('Weight')} href={linkTo('/weight')}
          sub={s?.weight ? (numbers ? `${weightText((s.weight.latest.value as { kg: number }).kg, imperial)} · ${t('trend')} ${weightText(s.weight.trend, imperial)}` : t('Trend over time')) : t('No weigh-ins yet')} />
        <Row icon={<Icon.pressure />} color="var(--d-sys)" title={t('Blood pressure')} href={linkTo('/pressure')}
          sub={s?.bp ? `${(s.bp.latest.value as { sys: number }).sys}/${(s.bp.latest.value as { dia: number }).dia} · ${t(BP_NAMES[s.bp.category])}` : t('No readings yet')} />
        <Row icon={<Icon.drop />} color="var(--red)" title={t('Lab tests')} href={linkTo('/labs')}
          sub={last ? `${dayText(last.date)}${out ? ' · ' + tn(out, '{n} out of range', '{n} out of range') : ' · ' + t('all within range')}` : t('None yet')} />
        <Row icon={<Icon.pulse />} color="var(--pink)" title={t('ECG')} href={linkTo('/ecg')}
          sub={lastEcg ? `${new Date(lastEcg.start).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })}${lastEcg.summary.hr !== null ? ` · ${lastEcg.summary.hr} ${t('bpm')}` : ''}` : t('None yet')} />
      </Group>
      {band.data && (band.data.night || band.data.metrics.length > 0) && (
        <Group title={t('From the band')}>
          {band.data.night && <Row icon={<Icon.moon />} color="var(--sl-kicker)" title={t('Sleep')} href={linkTo('/sleep')}
            sub={`${durationText(band.data.night.total.asleep * 60_000)} · ${shortDay(band.data.night.day)}`} />}
          {VITALS.map(v => {
            const m = band.data!.metrics.find(x => x.metric === v)
            if (!m) return null
            const I = VITAL_ICONS[v]
            return <Row key={v} icon={<I />} color={VITAL_COLORS[v]} title={t(VITAL_NAMES[v])} href={linkTo(`/vitals/${v}`)}
              sub={`${num(m.min, VITAL_DIGITS[v])}–${num(m.max, VITAL_DIGITS[v])} ${v === 'hr' ? t('bpm') : VITAL_UNITS[v]} · ${shortDay(m.day)}`} />
          })}
        </Group>
      )}
    </Screen>
  )
}
