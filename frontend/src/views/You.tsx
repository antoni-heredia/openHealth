// You: the way to every setting, each with how it stands. The screens behind are in Settings.tsx, and the band's in Band.tsx.

import type { ReactNode } from 'react'
import { api } from '../api.ts'
import { useSession } from '../context.ts'
import { chosenLang, LANG_NAMES, t } from '../i18n.ts'
import { linkTo } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { Group, Row, Screen, useData } from '../components/ui.tsx'
import { cardHere } from '../components/TodayCards.tsx'
import { METHOD_NAMES } from '../lib/compositionText.ts'
import { modelOf } from '../lib/bands.ts'
import { weightText, whenText } from '../lib/describe.ts'
import { useTodayCards } from '../lib/todayCards.ts'
import { isNative, mode, phoneSettings, server } from '../lib/native.ts'
import { SETTINGS, type Setting } from '../lib/settingText.ts'
import { isSetting } from './Settings.tsx'

export function You() {
  const { user, profile, signOut, imperial } = useSession()
  const [cards] = useTodayCards()
  const admin = user.role === 'admin'
  const phone = phoneSettings()
  const linked = isSetting('apps', admin)
  const links = useData(() => (linked ? api.links() : Promise.resolve({ links: [] })), [], 'links')
  const here = cards.filter(c => cardHere(c.id))

  const about = profile && [
    profile.age !== null && t('{n} years', { n: profile.age }),
    profile.heightCm !== null && `${Math.round(profile.heightCm)} cm`,
    profile.goalWeightKg !== null && t('goal {w}', { w: weightText(profile.goalWeightKg, imperial) }),
  ].filter(Boolean).join(' · ')
  const missing = !!profile && (!profile.birthDate || !profile.heightCm || !profile.sex)

  const setting = (screen: Setting, icon: ReactNode, sub?: ReactNode) =>
    isSetting(screen, admin) && <Row icon={icon} title={t(SETTINGS[screen])} sub={sub || undefined} href={linkTo('/you/' + screen)} />

  return (
    <Screen title={user.displayName || t('You')} subtitle={user.handle ? '@' + user.handle : undefined}>
      <Group>
        {setting('profile', <Icon.user />, missing ? t('Age, height and sex: body composition needs them') : about)}
        <Row icon={<Icon.sliders />} title={t('Cards on Today')} sub={t('{n} of {total}', { n: here.filter(c => c.on).length, total: here.length })} href={linkTo('/cards')} />
        {setting('look', <Icon.eye />, [LANG_NAMES[chosenLang() ?? ''] ?? t('Automatic'), imperial ? t('Pounds') : t('Kilograms')].join(' · '))}
        {setting('method', <Icon.gauge />, profile ? t(METHOD_NAMES[profile.compositionMethod]) : undefined)}
      </Group>
      {isNative && (
        <Group title={t('Devices')}>
          {phone.band
            ? <Row icon={<Icon.band />} title={modelOf(phone.band)?.model.label ?? phone.band.name} href={linkTo('/you/band')}
              sub={phone.band.lastRead ? t('Read {date}', { date: whenText(phone.band.lastRead) }) : t('Not read yet')} value={phone.band.battery !== null ? `${phone.band.battery} %` : undefined} />
            : <Row icon={<Icon.band />} title={t('Add a band')} sub={t('Sleep, heart rate, oxygen and steps, on their own')} href={linkTo('/you/band')} />}
          {setting('devices', <Icon.scale />, phone.monitor?.name)}
        </Group>
      )}
      {(isNative || linked) && (
        <Group title={t('Where the data comes from')}>
          {setting('health-connect', <Icon.health />, phone.health ? t('In use') : t('Not in use'))}
          {setting('apps', <Icon.link />, links.data?.links.length ? 'openGym' : t('openGym, Zepp Life'))}
        </Group>
      )}
      {isNative ? (
        <Group title={t('This app')}>
          {setting('server', <Icon.server />, mode() === 'local' ? t('On this phone only') : server()?.replace(/^https?:\/\//, ''))}
          {setting('about', <Icon.phone />, t('Version and betas'))}
        </Group>
      ) : (
        <Group title={t('Account')}>
          {setting('phone', <Icon.phone />, t('Install it and connect it'))}
          {setting('account', <Icon.key />, t('Passkeys and password'))}
          {setting('admin', <Icon.people />, t('Accounts, codes and the activity log'))}
        </Group>
      )}
      {/* The phone app leaves a server with Disconnect, which keeps everything on the phone */}
      {!isNative && (
        <Group>
          <Row icon={<Icon.logout />} title={t('Sign out')} onClick={signOut} chevron={false} />
          <Row icon={<Icon.logout />} color="var(--red)" title={t('Sign out everywhere')} chevron={false}
            onClick={async () => { if (confirm(t('Sign out on every device?'))) { await api.logoutAll(); signOut() } }} />
        </Group>
      )}
    </Screen>
  )
}
