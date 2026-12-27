// Health: the body's measures in one place: weight, blood pressure, lab tests and the ECG. Each opens its own screen.

import { api } from '../api.ts'
import { useSession } from '../context.ts'
import { lang, t, tn } from '../i18n.ts'
import { linkTo } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { Group, Row, Screen, useData } from '../components/ui.tsx'
import { BP_NAMES, weightText } from '../lib/describe.ts'
import { flagOf } from '../../../core/labs.ts'
import { useChartNumbers } from '../lib/chartNumbers.ts'

const dayText = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })

export function Health() {
  const { imperial } = useSession()
  const [numbers] = useChartNumbers()
  const summary = useData(() => api.summary())
  const labs = useData(() => api.labs())
  const ecg = useData(() => api.ecgStrips())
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
    </Screen>
  )
}
