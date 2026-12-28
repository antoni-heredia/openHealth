// The signed-in app: four tabs and the screens behind them. Signed out: the sign-in screen.

import { useEffect, useMemo, useState } from 'react'
import { api, type Profile, type User } from './api.ts'
import { SessionContext, useSession } from './context.ts'
import { linkTo, matchPath, navigate, useRoute } from './router.ts'
import { t } from './i18n.ts'
import { Icon } from './components/icons.tsx'
import { Spinner } from './components/ui.tsx'
import { SignIn } from './views/SignIn.tsx'
import { Today } from './views/Today.tsx'
import { Pressure, Weight } from './views/History.tsx'
import { You } from './views/You.tsx'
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
  { path: '/', label: 'Today', icon: Icon.health, also: [] as string[] },
  { path: '/health', label: 'Health', icon: Icon.pulse, also: ['/weight', '/pressure', '/labs', '/ecg', '/sleep', '/vitals'] },
  { path: '/activity', label: 'Activity', icon: Icon.activity, also: [] },
  { path: '/you', label: 'You', icon: Icon.user, also: [] },
]

function TabBar({ path }: { path: string }) {
  const active = TABS.find(tab => (tab.path === '/' ? path === '/' : [tab.path, ...tab.also].some(p => path === p || path.startsWith(p + '/'))))?.path
  return (
    <div className="tabs">
      <nav>
        {TABS.map(tab => (
          <a key={tab.path} {...linkTo(tab.path)} className={active === tab.path ? 'on' : ''} aria-current={active === tab.path ? 'page' : undefined}>
            <tab.icon />{t(tab.label)}
          </a>
        ))}
      </nav>
    </div>
  )
}

function Routes() {
  const { path } = useRoute()
  if (path === '/') return <Today />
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
  if (path === '/you') return <You />
  if (isNative && path === '/you/band') return <Band />
  if (isNative && path === '/you/band/nearby') return <BandNearby />
  if (path === '/you/connect') return <Connect />
  return <Redirect to="/" />
}

/** Standalone mode → a server: everything on the phone goes there first (views/Pair.tsx). */
function Connect() {
  const { restart } = useSession()
  return <Pair onUser={() => { navigate('/', { replace: true }); restart() }} onBack={() => history.back()} />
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
    signOut: () => { api.logout().finally(() => { if (isNative) forgetToken(); setUser(null); setProfile(null); navigate('/', { replace: true }) }) },
    restart: () => { setProfile(null); setUser(undefined); boot() },
  } : null, [user, profile])

  if (user === undefined) return <Spinner />
  if (!user || !session) return isNative ? <Welcome onLocal={boot} onUser={setUser} /> : <SignIn onUser={setUser} />
  return (
    <SessionContext.Provider value={session}>
      <Routes />
      {isNative && <PullRead path={path} />}
      {path !== '/you/connect' && <TabBar path={path} />}
    </SessionContext.Provider>
  )
}
