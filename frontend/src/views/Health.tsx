// Health: every measure of the body with its last value, by what it is about; each opens its own screen. What there is
// nothing of goes last, with where it would come from.

import type { ReactNode } from 'react'
import { t } from '../i18n.ts'
import { linkTo } from '../router.ts'
import { Card, Group, Row, Screen, Spinner } from '../components/ui.tsx'
import { CARD_ICONS, cardPath } from '../components/TodayCards.tsx'
import { CARD_COLORS, CARD_NAMES } from '../lib/cardText.ts'
import { BP_NAMES } from '../lib/describe.ts'
import { useLatest, type Everything } from '../lib/latest.ts'
import type { CardId } from '../../../core/today.ts'
import { Fab } from './Add.tsx'

type Part = Exclude<CardId, 'measure' | 'activity'>
const HEART: Part[] = ['bp', 'hr', 'resting_hr', 'hrv', 'ecg', 'bp_sys']
const REST: Part[] = ['sleep', 'spo2', 'stress', 'temp']
const BODY: Part[] = ['weight', 'labs']

/** Where each one comes from, for when there is none. */
function comesFrom(id: Part): string {
  if (id === 'weight') return t('From the scale, or typed in')
  if (id === 'bp') return t('From the monitor, or typed in')
  if (id === 'labs') return t('From the lab’s PDF, or typed in')
  if (id === 'ecg') return t('From an ECG recorder, with the phone app')
  if (id === 'resting_hr') return t('Typed in, or from Health Connect')
  if (id === 'spo2') return t('From a band, or typed in')
  return t('From a band, with the phone app')
}

function MeasureRow({ id, all }: { id: Part; all: Everything }) {
  const I = CARD_ICONS[id], last = all.of[id]
  const more: ReactNode = id === 'bp' && all.summary?.bp ? `${t(BP_NAMES[all.summary.bp.category])} · ` : ''
  return (
    <Row icon={<I />} color={CARD_COLORS[id]} title={t(CARD_NAMES[id])} href={linkTo(cardPath(id, all))} sub={last ? <>{more}{last.when}</> : comesFrom(id)}
      value={last && <span className="last">{last.value}{last.unit && <small>{last.unit}</small>}</span>} />
  )
}

export function Health() {
  const all = useLatest()
  // Nobody looks for a band's estimate of the blood pressure: it is there when a band gives it
  const some = (ids: Part[]) => ids.filter(id => all.of[id])
  const none = [...HEART, ...REST, ...BODY].filter(id => !all.of[id] && id !== 'bp_sys')
  const part = (title: string, ids: Part[]) => some(ids).length > 0 && <Group title={title}>{some(ids).map(id => <MeasureRow key={id} id={id} all={all} />)}</Group>
  return (
    <Screen title={t('Health')}>
      {!all.ready ? <Spinner /> : (
        <>
          {all.error && !all.summary && <Card className="wide"><div className="error">{t('Could not load. Try again.')}</div></Card>}
          {part(t('Heart'), HEART)}
          {part(t('Rest and breathing'), REST)}
          {part(t('Body'), BODY)}
          {none.length > 0 && <Group title={t('Nothing yet')}>{none.map(id => <MeasureRow key={id} id={id} all={all} />)}</Group>}
        </>
      )}
      <Fab />
    </Screen>
  )
}
