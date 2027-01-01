// The signed-in app: four tabs (a bar at the bottom of a phone, at the side of a computer) and the screens behind them.
// Signed out: the sign-in screen. An account that is already on the device opens with the server or without it.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api, askServer, fromServer, knownUser, rememberUser, replica, serverApi, type MeasurementType, type Profile, type User } from './api.ts'
import { SessionContext, useSession } from './context.ts'
import { currentPath, goBack, linkTo, matchPath, navigate, useRoute } from './router.ts'
import { t, tn } from './i18n.ts'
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
import { moveToServer, Pair, Welcome } from './views/Pair.tsx'
import { apart, forgetToken, isNative, mode } from './lib/native.ts'
import { flushQueue, healthSync } from './lib/devices.ts'
import { bandBusy, readOnOpening } from './lib/bands.ts'
import type { CopyProgress } from './lib/sync.ts'
import { VITALS, type VitalMetric } from './lib/bandText.ts'
import { PullRead } from './components/PullRead.tsx'
import { SyncBar } from './components/SyncBar.tsx'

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

/** Standalone mode → a server, or one that no longer accepts the phone: what is here joins the account (views/Pair.tsx). */
function Connect() {
  const { restart } = useSession()
  return <Pair onUser={u => { rememberUser(u); navigate('/', { replace: true }); restart() }} onBack={() => goBack('/you/server')} />
}

/** On opening the phone app: what was queued is saved, the account is brought up to date, and Health Connect is read. */
async function phoneStart() {
  await flushQueue().catch(() => {})
  await replica.sync().catch(() => {})
  await healthSync().catch(() => {})
}

/** Something is being measured, read or written, which must not lose its place: a screen of its own, a sheet or a field. */
const inTheMiddle = (path: string) => /^\/(ecg\/record|cards|you\/connect|you\/band\/nearby)$/.test(path) || bandBusy()
  || !!document.querySelector('.sheet-back') || !!document.activeElement?.matches('input:not([type=checkbox]), textarea, select')

/** How often a phone left on its own looks for its server. */
const LOOK_MS = 30_000
/** After a join that stopped half way: the screens are not taken away every time. */
const LATER_MS = 5 * 60_000

/** A sign-out in a browser that did not reach the server: its cookie is still good, so it is said again on opening. */
const OWED = 'oh.signout'

function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to])
  return null
}

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [profile, setProfile] = useState<Profile | null>(null)
  const { path } = useRoute()
  const version = useSyncExternalStore(replica.onData, replica.version)

  /** With a server: its account, whose copy is opened. */
  const signedIn = (u: User) => {
    localStorage.removeItem(OWED)
    rememberUser(u)
    replica.open(u.id)
    setUser(was => (JSON.stringify(was) === JSON.stringify(u) ? was : u))
  }
  const signedOut = () => { replica.close(); rememberUser(null); forgetKept(); setProfile(null); setUser(null) }

  // Who is using it: the account of the server, or (the phone on its own) the phone itself. The phone app's first launch
  // asks which (views/Pair.tsx). An account already here opens at once, whatever becomes of the server: only its own word
  // ends a browser's session, and a phone it no longer accepts keeps everything and says so (components/SyncBar.tsx).
  const boot = async () => {
    if (isNative && mode() !== 'server') {
      setUser(mode() ? (await api.me()).user : null)
      return
    }
    if (localStorage.getItem(OWED)) {
      try { await api.logout(); localStorage.removeItem(OWED) } catch { setUser(null); return }
    }
    const known = knownUser()
    if (known) signedIn(known)
    try { signedIn((await serverApi.me()).user) } catch (e) {
      const ended = fromServer(e) && e.status === 401
      if (known && !(ended && !isNative)) return
      if (ended && isNative) forgetToken()
      signedOut()
    }
  }
  useEffect(() => { boot() }, [])
  const started = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => { if (user && isNative) started.current = phoneStart() }, [user])

  // Left on its own by a server that did not answer (lib/native.ts): when it does, what was done meanwhile joins what was
  // there. Not in the middle of something, and no screen is open while it does, so nothing is written where it would stay
  // behind; what a band or Health Connect gives meanwhile waits (api.ts whileMoving)
  const [joining, setJoining] = useState<CopyProgress | null>(null)
  const notBefore = useRef(0)
  useEffect(() => {
    if (!user || !isNative || !apart()) return
    let over = false, busy = false
    const free = () => !over && document.visibilityState === 'visible' && apart() && !inTheMiddle(currentPath())
    const look = async () => {
      if (busy || Date.now() < notBefore.current || !free()) return
      busy = true
      try {
        await started.current
        const theirs = (await askServer()).user
        if (!free()) return
        over = true
        setUser(undefined)
        try {
          await moveToServer(theirs, setJoining)
          forgetKept(); setProfile(null)
          signedIn(theirs)
        } catch { notBefore.current = Date.now() + LATER_MS; setUser(user) } finally { setJoining(null) }
      } catch (e) {
        // It doesn't know this phone any more: connecting again by hand joins everything the same way
        if (fromServer(e) && e.status === 401) forgetToken()
      } finally { busy = false }
    }
    look()
    const id = setInterval(look, LOOK_MS)
    document.addEventListener('visibilitychange', look)
    window.addEventListener('online', look)
    return () => { over = true; clearInterval(id); document.removeEventListener('visibilitychange', look); window.removeEventListener('online', look) }
  }, [user])
  // The band, each time the app comes to the front: Android keeps it open for days
  useEffect(() => {
    if (!user || !isNative) return
    const read = () => { if (document.visibilityState === 'visible') readOnOpening().catch(() => {}) }
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [user])
  useEffect(() => {
    if (!user) return
    let live = true
    api.profile().then(p => { if (live) setProfile(p) }, () => {})
    return () => { live = false }
  }, [user, version])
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
    signOut: async (everywhere = false) => {
      // What the server doesn't have yet goes first; if it can't, it stays in this browser for when the account is back
      const { waiting } = replica.status().waiting ? await replica.retry() : replica.status()
      if (waiting && !confirm(tn(waiting, '{n} change has not reached the server. Sign out anyway? It is kept in this browser until you sign in again.',
        '{n} changes have not reached the server. Sign out anyway? They are kept in this browser until you sign in again.'))) return
      try { await (everywhere ? api.logoutAll() : api.logout()) } catch {
        if (everywhere) { alert(t('The server cannot be reached')); return }
        localStorage.setItem(OWED, '1')
      }
      if (!waiting) await replica.forget().catch(() => {})
      signedOut()
      navigate('/', { replace: true })
    },
    restart: () => { replica.close(); forgetKept(); setProfile(null); setUser(undefined); boot() },
  } : null, [user, profile])

  if (user === undefined) {
    return joining ? <div className="signin"><Spinner /><p className="muted" role="status">{t('Your server is back. Joining what is on this phone with it: {done} of {total}…', { done: joining.done, total: joining.total })}</p></div> : <Spinner />
  }
  if (!user || !session) return isNative ? <Welcome onLocal={boot} onUser={signedIn} /> : <SignIn onUser={signedIn} />
  return (
    <SessionContext.Provider value={session}>
      <NewReading>
        {!/^\/(ecg\/record|you\/connect)$/.test(path) && <SyncBar onSignIn={() => { if (isNative) navigate('/you/connect'); else signedOut() }} />}
        <Routes />
        {isNative && <PullRead path={path} />}
        {path !== '/you/connect' && <TabBar path={path} />}
      </NewReading>
    </SessionContext.Provider>
  )
}
