// Today: how one is at a glance. The cards the person chose, in their order (lib/todayCards.ts), each with its last value;
// a card with nothing to say yet is not there. Everything about each measure is one tap behind it.

import { useSession } from '../context.ts'
import { lang, t } from '../i18n.ts'
import { linkTo } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Group, Row, Screen } from '../components/ui.tsx'
import { UpdateCard } from '../components/AppUpdate.tsx'
import { cardHere, hasCard, TodayCardOf, WIDE } from '../components/TodayCards.tsx'
import { useLatest } from '../lib/latest.ts'
import { useTodayCards } from '../lib/todayCards.ts'
import { isNative, phoneSettings } from '../lib/native.ts'
import { Fab, useNewReading } from './Add.tsx'

/** Good morning until noon, and so on: the phone is looked at on waking up and before going to bed. */
function greeting(name: string) {
  const h = new Date().getHours()
  if (h >= 5 && h < 13) return name ? t('Good morning, {name}', { name }) : t('Good morning')
  if (h >= 13 && h < 21) return name ? t('Good afternoon, {name}', { name }) : t('Good afternoon')
  return name ? t('Good evening, {name}', { name }) : t('Good evening')
}

/** With nothing yet: what can be done, the shortest first. */
function FirstSteps() {
  const start = useNewReading()
  const { profile } = useSession()
  const about = !!profile && (!profile.birthDate || !profile.heightCm || !profile.sex)
  return (
    <>
      <Card className="appear">
        <h3>{t('Your health, in one place')}</h3>
        <div className="note">{t('Your first readings will show here. Start with whatever you have at hand:')}</div>
      </Card>
      <Group>
        {isNative && <Row icon={<Icon.scale />} color="var(--d-weight)" title={t('Weigh in')} sub={t('With the scale, barefoot')} onClick={() => start({ is: 'scale' })} />}
        {isNative && <Row icon={<Icon.pressure />} color="var(--d-sys)" title={t('Read the blood-pressure monitor')} sub={t('The last one on the monitor')} onClick={() => start({ is: 'monitor' })} />}
        <Row icon={<Icon.edit />} title={t('Type a reading in')} sub={t('Weight, blood pressure, pulse or oxygen')} onClick={() => start({ is: 'menu' })} />
        {isNative && !phoneSettings().band && <Row icon={<Icon.band />} title={t('Add a band')} sub={t('Sleep, heart rate, oxygen and steps, on their own')} href={linkTo('/you/band')} />}
        {isNative && !phoneSettings().health && <Row icon={<Icon.health />} title={t('Use Health Connect')} sub={t('What other apps on this phone already know')} href={linkTo('/you/health-connect')} />}
        {!isNative && <Row icon={<Icon.phone />} title={t('Get the phone app')} sub={t('It reads the scale, the monitor and a band')} href={linkTo('/you/phone')} />}
        {about && <Row icon={<Icon.user />} title={t('Tell it about you')} sub={t('Age, height and sex: body composition needs them')} href={linkTo('/you/profile')} />}
      </Group>
    </>
  )
}

/** The place of the cards while they come, so nothing jumps. */
const Waiting = () => (
  <div className="today-grid" role="status" aria-label={t('Loading')}>
    {[true, true, false, false, true].map((wide, i) => <span key={i} className={'tcard ghost' + (wide ? ' wide' : '')} />)}
  </div>
)

export function Today() {
  const { user } = useSession()
  const all = useLatest()
  const [cards] = useTodayCards()
  const date = new Date().toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' })
  const here = cards.filter(c => c.on && cardHere(c.id) && hasCard(c.id, all)).map(c => c.id)
  // Of the small ones, two to a row: an odd one out takes the whole of its own
  const small = here.filter(id => !WIDE.has(id))
  const lone = small.length % 2 ? small[small.length - 1] : null
  const nothing = all.ready && !all.error && Object.keys(all.of).length === 0

  return (
    <Screen title={greeting(user.displayName)} subtitle={date.charAt(0).toUpperCase() + date.slice(1)}
      actions={nothing ? undefined : <a className="icon-btn" aria-label={t('Edit the cards')} title={t('Edit the cards')} {...linkTo('/cards')}><Icon.sliders /></a>}>
      {isNative && <UpdateCard />}
      {all.error && !all.summary && <Card className="wide"><div className="error">{t('Could not load. Try again.')}</div></Card>}
      {!all.ready ? <Waiting /> : nothing ? <FirstSteps /> : (
        <>
          <div className="today-grid">{here.map(id => <TodayCardOf key={id} id={id} all={all} lone={id === lone} />)}</div>
          {!here.length && <Card className="wide"><div className="note center">{t('Every card is hidden. Choose the ones you want to see.')}</div></Card>}
          <a className="btn small quiet" {...linkTo('/cards')}><Icon.sliders />{t('Edit the cards')}</a>
          <div className="note center">{t('openHealth is not a medical device: talk to your doctor about what the readings mean for you.')}</div>
        </>
      )}
      <Fab />
    </Screen>
  )
}
