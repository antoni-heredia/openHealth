// The signed-in app: four tabs (a bar at the bottom of a phone, at the side of a computer) and the screens behind them.
// Signed out: the sign-in screen.

import { useEffect, useMemo, useState } from 'react'
import { api, type MeasurementType, type Profile, type User } from './api.ts'
import { SessionContext, useSession } from './context.ts'
import { goBack, linkTo, matchPath, navigate, useRoute } from './router.ts'
import { t } from './i18n.ts'
import { Icon } from './components/icons.tsx'
import { forgetKept, Spinner } from './components/ui.tsx'
import { SignIn } from './views/SignIn.tsx'
import { Today } from './views/Today.tsx'
import { TodayEdit } from './views/TodayEdit.tsx'
import { NewReading, useNewReading } from './views/Add.tsx'
import { Pressure, Readings, Weight } from './views/History.tsx'
import { You } from './views/You.tsx'
import { isSetting, Settings } from './views/Settings.tsx'
import { Activity } from './views/Activity.tsx'
import { Health } from './views/Health.tsx'
import { LabMarker, LabReportView, Labs } from './views/Labs.tsx'
import { EcgList, EcgView } from './views/Ecg.tsx'
import { EcgRecord } from './views/EcgRecord.tsx'
import { Sleep } from './views/Sleep.tsx'
import { Vital } from './views/Vital.tsx'
import { Band, BandNearby } from './views/Band.tsx'
import { Pair, Welcome } from './views/Pair.tsx'
import { forgetToken, isNative, mode } from './lib/native.ts'
import { flushQueue, healthSync } from './lib/devices.ts'
import { readOnOpening } from './lib/bands.ts'
import { VITALS, type VitalMetric } from './lib/bandText.ts'
import { PullRead } from './components/PullRead.tsx'

// Health holds the body's measures: weight, blood pressure, lab tests, the ECG and what a band gives
const TABS = [
  { path: '/', label: 'Today', icon: Icon.today, also: ['/cards'] },
  { path: '/health', label: 'Health', icon: Icon.health, also: ['/weight', '/pressure', '/labs', '/ecg', '/sleep', '/vitals', '/readings'] },
  { path: '/activity', label: 'Activity', icon: Icon.walk, also: [] as string[] },
  { path: '/you', label: 'You', icon: Icon.user, also: [] as string[] },
]

/** The screens of one measure: the button to add goes straight to it. */
const TYPED: Record<string, MeasurementType> = { '/weight': 'weight', '/pressure': 'bp', '/readings/resting_hr': 'resting_hr', '/readings/spo2': 'spo2' }

function TabBar({ path }: { path: string }) {
  const start = useNewReading()
  const under = (p: string) => path === p || (p !== '/' && path.startsWith(p + '/'))
  const active = TABS.find(tab => [tab.path, ...tab.also].some(under))?.path
  return (
    <div className="tabs">
      <div className="brand"><img src="icon.svg" alt="" />openHealth</div>
      <nav>
        {TABS.map(tab => (
          <a key={tab.path} {...linkTo(tab.path)} className={active === tab.path ? 'on' : ''} aria-current={active === tab.path ? 'page' : undefined}>
            <span><tab.icon /></span>{t(tab.label)}
          </a>
        ))}
      </nav>
      <button className="btn" onClick={() => start(TYPED[path] ? { is: 'type', type: TYPED[path] } : { is: 'menu' })}><Icon.plus />{t('New reading')}</button>
    </div>
  )
}

function Routes() {
  const { path } = useRoute()
  const { user } = useSession()
  if (path === '/') return <Today />
  if (path === '/cards') return <TodayEdit />
  if (path === '/weight') return <Weight />
  if (path === '/pressure') return <Pressure />
  if (path === '/activity') return <Activity />
  if (path === '/health') return <Health />
  if (path === '/labs') return <Labs />
  const lab = matchPath('/labs/:id', path)
  const marker = matchPath('/labs/marker/:key', path)
  if (marker) return <LabMarker marker={marker.key} />
  if (lab) return <LabReportView id={lab.id} />
  if (path === '/ecg') return <EcgList />
  if (path === '/ecg/record') return <EcgRecord />
  const strip = matchPath('/ecg/:id', path)
  if (strip) return <EcgView id={strip.id} />
  if (path === '/sleep') return <Sleep />
  const vital = matchPath('/vitals/:metric', path)
  if (vital && VITALS.includes(vital.metric as VitalMetric)) return <Vital key={vital.metric} metric={vital.metric as VitalMetric} />
  if (path === '/readings/resting_hr' || path === '/readings/spo2') return <Readings key={path} type={path === '/readings/spo2' ? 'spo2' : 'resting_hr'} />
  if (path === '/you') return <You />
  if (isNative && path === '/you/band') return <Band />
  if (isNative && path === '/you/band/nearby') return <BandNearby />
  if (path === '/you/connect') return <Connect />
  const setting = matchPath('/you/:screen', path)
  if (setting && isSetting(setting.screen, user.role === 'admin')) return <Settings key={setting.screen} screen={setting.screen} />
  return <Redirect to="/" />
}

/** Standalone mode → a server: everything on the phone goes there first (views/Pair.tsx). */
function Connect() {
  const { restart } = useSession()
  return <Pair onUser={() => { navigate('/', { replace: true }); restart() }} onBack={() => goBack('/you/server')} />
}

/** On opening the phone app: what was read without a connection goes up, and Health Connect is read. */
function phoneStart() {
  flushQueue().catch(() => {}).finally(() => healthSync().catch(() => {}))
}

function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to])
  return null
}

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [profile, setProfile] = useState<Profile | null>(null)
  const { path } = useRoute()

  // Who is using it: the server's session, or (the phone on its own) the phone itself. The phone app's first launch
  // asks which (views/Pair.tsx)
  const boot = () => {
    if (isNative && !mode()) { setUser(null); return }
    api.me().then(r => setUser(r.user), e => { if (isNative && e?.status === 401) forgetToken(); setUser(null) })
  }
  useEffect(boot, [])
  useEffect(() => { if (user && isNative) phoneStart() }, [user])
  // The band, each time the app comes to the front: Android keeps it open for days
  useEffect(() => {
    if (!user || !isNative) return
    const read = () => { if (document.visibilityState === 'visible') readOnOpening().catch(() => {}) }
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [user])
  useEffect(() => { if (user) api.profile().then(setProfile, () => {}) }, [user])
  // openGym's weigh-ins, read again when the last read is older than 6 hours (not on a phone on its own)
  useEffect(() => {
    if (!user || (isNative && mode() === 'local')) return
    api.links().then(r => {
      const og = r.links.find(l => l.app === 'opengym')
      if (og && !og.lastError && Date.now() - (og.lastSyncAt ?? 0) > 6 * 3600_000) api.syncOpenGym(Intl.DateTimeFormat().resolvedOptions().timeZone).catch(() => {})
    }, () => {})
  }, [user])

  const session = useMemo(() => user ? {
    user,
    profile,
    imperial: profile?.units === 'imperial',
    setProfile,
    signOut: () => { api.logout().finally(() => { if (isNative) forgetToken(); forgetKept(); setUser(null); setProfile(null); navigate('/', { replace: true }) }) },
    restart: () => { forgetKept(); setProfile(null); setUser(undefined); boot() },
  } : null, [user, profile])

  if (user === undefined) return <Spinner />
  if (!user || !session) return isNative ? <Welcome onLocal={boot} onUser={setUser} /> : <SignIn onUser={setUser} />
  return (
    <SessionContext.Provider value={session}>
      <NewReading>
        <Routes />
        {isNative && <PullRead path={path} />}
        {path !== '/you/connect' && <TabBar path={path} />}
      </NewReading>
    </SessionContext.Provider>
  )
}
