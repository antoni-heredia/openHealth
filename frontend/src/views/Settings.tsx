// The settings, each on its own screen behind You: about the person, how things are worked out, how it looks, the phone's
// devices and Health Connect, the apps it reads, the account, the server and the people on it.

import { useEffect, useState, type ReactNode } from 'react'
import { startRegistration } from '@simplewebauthn/browser'
import { accountApi, api, ApiError, forgetCache, fromServer, localApi, noServer, rememberUser, replica, serverApi, whileMoving, type Profile } from '../api.ts'
import { NeedsServer, needsServer, orNeedsServer, syncLine, useSyncStatus } from '../components/SyncBar.tsx'
import { getProof } from '../lib/proof.ts'
import { askPassword } from '../components/PasswordDialog.tsx'
import { useSession } from '../context.ts'
import { lang, t, tn } from '../i18n.ts'
import { Icon } from '../components/icons.tsx'
import { Group, reloadAll, Row, Screen, Segmented, Sheet, Spinner, useData, useToast } from '../components/ui.tsx'
import { LINK_ERRORS, SIGNIN_ERRORS } from '../lib/errors.ts'
import { LangPicker } from '../components/LangPicker.tsx'
import { weightFrom, weightIn, weightUnit } from '../lib/describe.ts'
import { ActivityLog, People } from './Admin.tsx'
import { Tick } from './Reading.tsx'
import { METHOD_NAMES, METHOD_NOTES } from '../lib/compositionText.ts'
import { QrCode } from '../components/QrCode.tsx'
import { clock } from '../../../core/format.ts'
import { goBack, linkTo } from '../router.ts'
import { apart, dequeue, forgetToken, Health, isNative, mode, pairingQr, phoneSettings, queued, server, setMode, setPhoneSettings } from '../lib/native.ts'
import { healthSync } from '../lib/devices.ts'
import { goingOut, healthPush, turnOff, turnOn } from '../lib/healthOut.ts'
import { OUT_COLORS, OUT_NAMES } from '../lib/cardText.ts'
import { OUT, OUT_BAND, type Out } from '../../../core/healthOut.ts'
import { flushBand } from '../lib/bands.ts'
import { useNewReading } from './Add.tsx'
import { MonitorSheet } from './Devices.tsx'
import { copyAll, type CopyProgress } from '../lib/sync.ts'
import { AndroidAppGroup, AppVersionGroup } from '../components/AppUpdate.tsx'
import { DAY_LEVEL_NAMES, DAY_LEVEL_NOTES } from '../lib/activityText.tsx'
import { ACTIVITY_LEVELS } from '../../../core/energy.ts'
import { useChartNumbers } from '../lib/chartNumbers.ts'
import { SETTINGS, type Setting } from '../lib/settingText.ts'

type Save = (patch: Partial<Profile>) => void

/** A number typed in a row, kept when it is in range (one decimal at most). */
function NumberRow({ label, sub, value, min, max, onSave, icon }: {
  label: string; sub?: string; value: number | null; min: number; max: number; onSave: (v: number | null) => void; icon: ReactNode
}) {
  const shown = (v: number | null) => (v === null ? '' : String(Number(v.toFixed(1))))
  const [text, setText] = useState(shown(value))
  useEffect(() => setText(shown(value)), [value])
  const commit = () => {
    const v = text.trim() === '' ? null : Number(text.replace(',', '.'))
    if (v !== null && (Number.isNaN(v) || v < min || v > max)) { setText(shown(value)); return }
    if (v !== value) onSave(v === null ? null : Number(v.toFixed(1)))
  }
  return (
    <Row icon={icon} title={label} sub={sub} chevron={false}
      right={<input className="input num" inputMode="decimal" value={text} placeholder="—" aria-label={label}
        onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />} />
  )
}

/** The date of birth: the age (and the zones) follow it on their own. */
function BirthDateRow({ value, age, onSave }: { value: string | null; age: number | null; onSave: (v: string | null) => void }) {
  const max = new Date()
  max.setFullYear(max.getFullYear() - 1)
  return (
    <Row icon={<Icon.calendar />} title={t('Date of birth')} sub={age !== null ? t('{n} years', { n: age }) : undefined} chevron={false}
      right={<input className="input num" type="date" style={{ width: 156 }} aria-label={t('Date of birth')} defaultValue={value ?? ''}
        min="1900-01-01" max={max.toISOString().slice(0, 10)} onBlur={e => { const v = e.target.value || null; if (v !== value) onSave(v) }} />} />
  )
}

function AboutYou({ profile, onSave }: { profile: Profile; onSave: Save }) {
  const { imperial } = useSession()
  return (
    <Group foot={t('For BMI, body composition and the calories you burn at rest. Nothing else uses them.')}>
      <BirthDateRow value={profile.birthDate} age={profile.age} onSave={v => onSave({ birthDate: v })} />
      <NumberRow label={t('Height')} sub="cm" value={profile.heightCm} min={40} max={250} onSave={v => onSave({ heightCm: v })} icon={<Icon.up />} />
      <NumberRow label={t('Goal weight')} sub={weightUnit(imperial)} value={profile.goalWeightKg === null ? null : weightIn(profile.goalWeightKg, imperial)}
        min={imperial ? 5 : 2} max={imperial ? 880 : 400} onSave={v => onSave({ goalWeightKg: v === null ? null : Number(weightFrom(v, imperial).toFixed(1)) })}
        icon={<Icon.flag />} />
      <div style={{ padding: '10px 12px' }}>
        <Segmented value={profile.sex ?? 'none'} onChange={v => onSave({ sex: v === 'none' ? null : v })}
          options={[{ value: 'f', label: t('Woman') }, { value: 'm', label: t('Man') }, { value: 'none', label: t('Not set') }]} />
      </div>
    </Group>
  )
}

function Look({ profile, onSave }: { profile: Profile; onSave: Save }) {
  return (
    <>
      <Group title={t('Language')}>
        <div style={{ padding: 12 }}><LangPicker /></div>
      </Group>
      <Group title={t('Units')}>
        <div style={{ padding: 12 }}>
          <Segmented value={profile.units} onChange={v => onSave({ units: v })} options={[{ value: 'metric', label: t('Kilograms') }, { value: 'imperial', label: t('Pounds') }]} />
        </div>
      </Group>
      <ChartsGroup />
    </>
  )
}

/** How body composition is worked out from the scale's impedance: Xiaomi's formulas or a published equation. */
function CompositionMethod({ profile, onSave }: { profile: Profile; onSave: (p: Partial<Profile>) => void }) {
  const methods = ['wu2015', 'xiaomi', 'sun2003'] as const
  return (
    <Group title={t('Body composition')} foot={t('Weigh-ins with an impedance (the scale’s, and Zepp Life’s worked back from its numbers) are worked out again when you change it; those from Health Connect keep their app’s numbers. Compare trends, not single days: no formula is exact for one person.')}>
      {methods.map(m => (
        <Row key={m} plain icon={<Tick on={profile.compositionMethod === m} />}
          title={<>{t(METHOD_NAMES[m])}{m === 'wu2015' && <span className="tag" style={{ marginLeft: 8 }}>{t('Recommended')}</span>}</>}
          sub={t(METHOD_NOTES[m])} onClick={() => profile.compositionMethod !== m && onSave({ compositionMethod: m })} chevron={false} />
      ))}
    </Group>
  )
}

/** A day without exercise, for the total energy when no app saves it (core/energy.ts). */
function DayLevel({ profile, onSave }: { profile: Profile; onSave: (p: Partial<Profile>) => void }) {
  return (
    <Group title={t('Your day, without exercise')} foot={t('For the total energy when no app (a watch) saves it: basal metabolism × your day, plus your sessions. The workouts are counted apart, so leave them out here.')}>
      {ACTIVITY_LEVELS.map(l => (
        <Row key={l} plain icon={<Tick on={(profile.activityLevel ?? null) === l} />} title={t(DAY_LEVEL_NAMES[l])}
          sub={t(DAY_LEVEL_NOTES[l])} onClick={() => profile.activityLevel !== l && onSave({ activityLevel: l })} chevron={false} />
      ))}
    </Group>
  )
}

/** The charts with their numbers, or only their shape (this device). */
function ChartsGroup() {
  const [numbers, setNumbers] = useChartNumbers()
  return (
    <Group title={t('Charts')} foot={t('Without numbers the charts keep their shape and dates: you see where things are going, not the figures. The eye on each chart changes it too.')}>
      <Row plain icon={<Icon.eyeOff />} title={t('Charts without numbers')} chevron={false}
        right={<label className="switch"><input type="checkbox" checked={!numbers} onChange={e => setNumbers(!e.target.checked)} /><span /></label>} />
    </Group>
  )
}

/** What other apps on the phone know, and what goes to them. */
function HealthConnect({ say }: { say: (s: string) => void }) {
  const [p, setP] = useState(phoneSettings())
  const [health, setHealth] = useState<{ available: 'yes' | 'update' | 'no'; granted: boolean; history?: boolean; activity?: boolean; writes?: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { Health.status().then(setHealth).catch(() => setHealth({ available: 'no', granted: false })) }, [])
  const set = (patch: Parameters<typeof setPhoneSettings>[0]) => { setPhoneSettings(patch); setP(phoneSettings()) }
  const sync = async (full = false) => {
    setBusy(true)
    try { const n = await healthSync({ full }); say(n ? t('{n} readings from Health Connect', { n }) : t('Health Connect is up to date')) }
    catch { say(t('Could not read Health Connect')) } finally { setBusy(false) }
  }
  // The whole history: Health Connect's past-data permission first when it is missing (it was not asked for before)
  const importHistory = async () => {
    if (health?.history === false) {
      const r = await Health.requestAccess().catch(() => null)
      if (r) setHealth(h => h && { ...h, granted: r.granted, history: r.history })
      if (r && !r.history) say(t('Without "past data", only the last 30 days come in'))
    }
    await sync(true)
  }
  const healthOn = async (v: boolean) => {
    if (!v) return set({ health: false })
    let granted = health?.granted
    let history = health?.history
    if (!granted) {
      const r = await Health.requestAccess().catch(() => ({ granted: false, history: false }))
      granted = r.granted
      history = r.history
    }
    set({ health: !!granted })
    setHealth(await Health.status().catch(() => ({ available: 'yes' as const, granted: !!granted, history })))
    if (!granted) { say(t('Health Connect did not give permission')); return }
    // The first time: everything it holds (the weight's history), then only what is new
    await sync(true)
  }
  const using = p.health && !!health?.granted
  return (
    <>
    <Group foot={t('From other apps it reads weight, body fat, blood pressure, resting heart rate and oxygen saturation, and the training sessions and steps.')}>
      {health?.available === 'no' ? <Row plain icon={<Icon.health />} title={t('Not available on this phone')} />
        : health?.available === 'update' ? <Row icon={<Icon.health />} title={t('Update Health Connect')} onClick={() => Health.openSettings()} />
        : <>
          <Row plain icon={<Icon.health />} title={t('Use Health Connect')} 
            right={<label className="switch"><input type="checkbox" aria-label={t('Use Health Connect')} checked={using} onChange={e => healthOn(e.target.checked)} /><span /></label>} />
          {p.health && health?.granted && health.activity === false && (
            <Row icon={<Icon.activity />} title={t('Allow activity')} sub={t('Sessions from openGym, openRunning, your watch and other apps, and your steps.')}
              chevron={false} onClick={async () => {
                const r = await Health.requestAccess().catch(() => null)
                if (r) setHealth(h => h && { ...h, granted: r.granted, history: r.history, activity: r.activity })
                if (r?.activity) await sync(true)
              }} />
          )}
          {p.health && <Row icon={<Icon.repeat />} title={busy ? t('Reading…') : t('Read it now')} chevron={false} onClick={busy ? undefined : () => sync()} />}
          {p.health && <Row icon={<Icon.download />} title={t('Import the whole history')}
            sub={health?.history === false ? t('Health Connect only lets in the 30 days before you gave access: allow "past data" in its settings for older ones.') : t('Every weigh-in and reading it holds, from any app. None is added twice.')}
            chevron={false} onClick={busy ? undefined : importHistory} />}
          <Row icon={<Icon.health />} title={t('Open Health Connect')} onClick={() => Health.openSettings()} />
        </>}
    </Group>
    {using && <GoingOut writes={health?.writes ?? []} onWrites={writes => setHealth(h => h && { ...h, writes })} say={say} />}
    </>
  )
}

const OUT_ICONS: Record<Out, ReactNode> = {
  weight: <Icon.scale />, fat: <Icon.drop />, composition: <Icon.user />, bp: <Icon.pressure />, hr: <Icon.beat />, resting_hr: <Icon.heart />,
  spo2: <Icon.drop />, hrv: <Icon.beats />, sleep: <Icon.moon />, steps: <Icon.walk />,
}

/** What openHealth writes to Health Connect, chosen one by one (lib/healthOut.ts). */
function GoingOut({ writes, onWrites, say }: { writes: string[]; onWrites: (w: string[]) => void; say: (s: string) => void }) {
  const [on, setOn] = useState(goingOut)
  const [asking, setAsking] = useState<Out[]>([])
  const [stopping, setStopping] = useState<Out | null>(null)
  const isOn = (k: Out) => on.includes(k) && writes.includes(k)
  // A band's only for who has one
  const kinds = OUT.filter(k => !OUT_BAND.includes(k) || phoneSettings().band || on.includes(k))
  const off = kinds.filter(k => !isOn(k))
  const start = async (wanted: Out[]) => {
    setAsking(wanted)
    try {
      const given = await turnOn(wanted)
      setOn(goingOut())
      onWrites((await Health.status()).writes)
      if (given.length < wanted.length) { say(t('Health Connect did not give permission')); if (!given.length) return }
      await healthPush()
      if (given.some(k => phoneSettings().healthSent?.[k])) say(t('Saved in Health Connect'))
    } catch { say(t('Something went wrong. Try again.')) } finally { setAsking([]) }
  }
  const stop = async (kind: Out, wipe: boolean) => {
    setStopping(null)
    try { await turnOff(kind, wipe); if (wipe) say(t('Deleted from Health Connect')) } catch { say(t('Could not delete it from Health Connect')) }
    setOn(goingOut())
  }
  return (
    <Group title={t('What goes to Health Connect')} foot={t('It has no place for stress or the ECG. The band’s estimated blood pressure stays here: there it would pass for the monitor’s.')}>
      {kinds.map(k => (
        <Row key={k} plain icon={OUT_ICONS[k]} color={OUT_COLORS[k]} title={t(OUT_NAMES[k])} sub={k === 'composition' ? t('Lean mass, water and bone') : undefined}
          right={<label className="switch"><input type="checkbox" aria-label={t(OUT_NAMES[k])} disabled={asking.length > 0} checked={isOn(k) || asking.includes(k)}
            onChange={e => (e.target.checked ? start([k]) : setStopping(k))} /><span /></label>} />
      ))}
      {off.length > 1 && !asking.length && <Row icon={<Icon.check />} title={t('Turn everything on')} chevron={false} onClick={() => start(off)} />}
      {stopping && (
        <Sheet label={t(OUT_NAMES[stopping])} onClose={() => setStopping(null)}>
          <h2 className="sheet-title">{t(OUT_NAMES[stopping])}</h2>
          <button className="btn" onClick={() => stop(stopping, false)}>{t('Stop sending it')}</button>
          <button className="btn danger" onClick={() => stop(stopping, true)}><Icon.trash />{t('Stop, and delete what was sent')}</button>
          <button className="linklike" onClick={() => setStopping(null)}>{t('Cancel')}</button>
        </Sheet>
      )}
    </Group>
  )
}

/** The scale and the monitor. A band has its own screen (Band.tsx). */
function Devices() {
  const [p, setP] = useState(phoneSettings())
  const [reading, setReading] = useState(false)
  const start = useNewReading()
  const forget = () => { setPhoneSettings({ monitor: null }); setP(phoneSettings()) }
  return (
    <>
      <Group title={t('Scale')} foot={t('The Xiaomi scale needs no pairing: step on it with the app open.')}>
        <Row icon={<Icon.scale />} color="var(--d-weight)" title={t('Weigh in')} chevron={false} onClick={() => start({ is: 'scale' })} />
      </Group>
      <Group title={t('Blood-pressure monitor')} foot={t('The monitor is remembered the first time it is read. The Pressure button saves only the latest reading.')}>
        <Row plain icon={<Icon.pressure />} color="var(--d-sys)" title={p.monitor ? p.monitor.name : t('None yet')}
          right={p.monitor ? <button className="icon-btn small plain" aria-label={t('Forget')} onClick={forget}><Icon.trash /></button> : undefined} />
        <Row icon={<Icon.download />} title={t('Read the monitor’s whole memory')} chevron={false} onClick={() => setReading(true)} />
      </Group>
      {reading && <MonitorSheet which="all" onClose={() => { setReading(false); setP(phoneSettings()) }} onSaved={reloadAll} />}
    </>
  )
}

/**
 * On this phone only, or with a server. Connecting moves what the phone kept to the server (views/Pair.tsx);
 * disconnecting brings everything from the server to the phone, which carries on alone.
 */
function ServerGroup({ say }: { say: (s: string) => void }) {
  const { restart } = useSession()
  const sync = useSyncStatus()
  const [moving, setMoving] = useState<CopyProgress | null>(null)
  const host = server()?.replace(/^https?:\/\//, '') ?? ''
  const [waits, setWaits] = useState(apart)
  if (mode() === 'local') {
    // Still paired: it joins by itself when the server answers (App.tsx), unless it is told not to
    const stay = () => { serverApi.logout().catch(() => {}); forgetToken(); setWaits(false) }
    return (
      <Group foot={waits ? t('{server} did not answer. When it does, what is on this phone joins your account there by itself.', { server: host })
        : t('With a server you also see everything on the web, and it keeps a copy. What is on the phone goes there.')}>
        <Row plain icon={<Icon.server />} title={t('On this phone only')} />
        <Row icon={<Icon.server />} title={t('Connect to a server')} href={linkTo('/you/connect')} />
        {waits && <Row icon={<Icon.logout />} title={t('Stay on this phone only')} chevron={false} onClick={stay} />}
      </Group>
    )
  }
  const disconnect = async () => {
    if (!confirm(t('Disconnect from {server}? Everything comes to this phone, and from then on it stays only here.', { server: host }))) return
    setMoving({ done: 0, total: 0 })
    // What waits goes up first; if it can't, the copy stays aside with it for when this account is connected again
    const { waiting } = await replica.retry()
    const gone = await whileMoving(async () => {
      // Straight from the account's copy: what the phone reads meanwhile waits to know where it goes
      const mine = accountApi
      try {
        await copyAll(mine, localApi, setMoving)
      } catch {
        if (!confirm(t('Not everything could come (no connection?). Disconnect anyway, with what the phone has?'))) return false
        await copyAll(mine, localApi, setMoving, true).catch(() => {})
      }
      // What was waiting to go up stays on the phone
      const q = queued()
      if (q.length) await localApi.addMeasurements(q).then(() => dequeue(q.map(m => m.id)), () => {})
      await serverApi.logout().catch(() => {})
      forgetToken()
      rememberUser(null)
      await forgetCache().catch(() => {})
      if (!waiting) await replica.forget().catch(() => {})
      setMode('local')
      return true
    })
    if (!gone) { setMoving(null); return }
    await flushBand().catch(() => {})
    say(t('On this phone only'))
    restart()
  }
  return (
    <Group>
      <Row plain icon={<Icon.server />} title={host} />
      <Row icon={<Icon.repeat />} title={t('Sync now')} chevron={false} onClick={async () => say(syncLine(await replica.retry()))}
        sub={syncLine(sync) + (sync.syncedAt ? ' · ' + t('last time {when}', { when: new Date(sync.syncedAt).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }) }) : '')} />
      <Row icon={<Icon.logout />} title={t('Disconnect')} chevron={false} onClick={moving ? undefined : disconnect}
        sub={moving ? t('Bringing everything to the phone: {done} of {total}…', { done: moving.done, total: moving.total }) : undefined} />
    </Group>
  )
}

/** The sister apps openHealth reads, on the server (not on a phone on its own). openGym first: its weigh-ins. */
function ConnectedApps({ say }: { say: (s: string) => void }) {
  const links = useData(() => api.links())
  const og = links.data?.links.find(l => l.app === 'opengym')
  const [url, setUrl] = useState(() => (isNative ? server() ?? '' : location.origin).replace(/\/\/[^.]+\./, '//opengym.'))
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  const failed = (e: unknown) => setError(orNeedsServer(e, t(e instanceof ApiError ? LINK_ERRORS[e.code] ?? 'Something went wrong. Try again.' : 'Something went wrong. Try again.')))
  const link = async () => {
    setBusy(true); setError('')
    try {
      const r = await api.linkOpenGym(url.trim(), token.trim(), tz)
      setToken(''); links.reload()
      say(r.error ? t(LINK_ERRORS[r.error] ?? 'Something went wrong. Try again.') : t('{n} weigh-ins from openGym', { n: r.created ?? 0 }))
    } catch (e) { failed(e) } finally { setBusy(false) }
  }
  const sync = async () => {
    setBusy(true); setError('')
    try { const r = await api.syncOpenGym(tz); links.reload(); say(r.created ? t('{n} weigh-ins from openGym', { n: r.created }) : t('openGym is up to date')) }
    catch (e) { links.reload(); failed(e) } finally { setBusy(false) }
  }
  const unlink = async () => {
    if (!confirm(t('Unlink openGym? The weigh-ins already here stay.'))) return
    await api.unlinkOpenGym().catch(failed); links.reload()
  }
  if (!links.data) return links.error ? <NeedsServer error={links.error} /> : null
  return (
    <Group title={t('Connected apps')} foot={og
      ? t('openHealth reads openGym with that token, never writes to it. Revoke it in openGym whenever you like.')
      : t('In openGym: Settings → Integrations → API tokens → a token with Body weight at See. Paste it here: openHealth reads every weigh-in, typed or from a scale.')}>
      {og ? (
        <>
          <Row plain icon={<Icon.scale />} title="openGym" sub={og.lastError ? t(LINK_ERRORS[og.lastError] ?? 'Something went wrong. Try again.')
            : og.lastSyncAt ? t('Read {date}', { date: new Date(og.lastSyncAt).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) : undefined}
            value={og.url.replace(/^https:\/\//, '')} />
          <Row icon={<Icon.repeat />} title={busy ? t('Reading…') : t('Read the weigh-ins now')} chevron={false} onClick={busy ? undefined : sync} />
          <Row icon={<Icon.trash />} title={t('Unlink openGym')} chevron={false} onClick={unlink} />
        </>
      ) : (
        <div className="stack" style={{ padding: 12, gap: 8 }}>
          <label className="field"><span>{t('openGym address')}</span>
            <input className="input" value={url} onChange={e => setUrl(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" placeholder="https://opengym.example.com" />
          </label>
          <label className="field"><span>{t('API token')}</span>
            <input className="input" value={token} onChange={e => setToken(e.target.value)} autoCapitalize="none" autoCorrect="off" placeholder="ogt_…" />
          </label>
          <button className="btn" disabled={busy || !token.trim().startsWith('ogt_')} onClick={link}><Icon.key />{busy ? t('Linking…') : t('Link openGym')}</button>
        </div>
      )}
      {error && <div className="error" style={{ padding: '0 16px 12px' }}>{error}</div>}
    </Group>
  )
}

/** Another app's export into openHealth: Zepp Life's BODY csv (weigh-ins with composition), nothing twice. */
function Imports({ say }: { say: (s: string) => void }) {
  const [busy, setBusy] = useState(false)
  const pick = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    try {
      const r = await api.importZepp(await f.text(), Intl.DateTimeFormat().resolvedOptions().timeZone)
      say(t('{n} new weigh-ins, {m} completed with their composition', { n: r.created, m: r.merged }))
    } catch (e) { say(orNeedsServer(e, t('That is not the BODY file of a Zepp Life export'))) } finally { setBusy(false) }
  }
  return (
    <Group title={t('Import')} foot={t('Zepp Life: Profile → Settings → Export data. In the zip (its password is its name), the file in BODY. Weigh-ins already here are completed, not repeated.')}>
      <label className="row tap" style={{ cursor: 'pointer' }}>
        <span className="icon-sq"><Icon.download /></span>
        <span className="main"><div className="title">{busy ? t('Importing…') : t('Zepp Life weigh-ins')}</div></span>
        <input type="file" accept=".csv,text/csv" style={{ display: 'none' }} disabled={busy} onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }} />
      </label>
    </Group>
  )
}

/** The passkeys of this account: one per device. Adding or removing one asks for a fresh passkey (lib/proof.ts). */
function Passkeys({ say }: { say: (s: string) => void }) {
  const list = useData(() => api.passkeys())
  const date = (at: number) => new Date(at).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })
  const failed = (e: unknown) => say(noServer(e) ? needsServer() : e instanceof ApiError ? t(SIGNIN_ERRORS[e.code] ?? 'Something went wrong. Try again.')
    // The device already holds a passkey for this account: it can't be added twice
    : e instanceof Error && e.name === 'InvalidStateError' ? t('This device already has a passkey for this account.') : t('Cancelled.'))
  const add = async () => {
    try {
      const { cid, options } = await api.addPasskeyOptions(await getProof())
      await api.addPasskeyVerify(cid, await startRegistration({ optionsJSON: options }))
      list.reload(); say(t('Passkey added'))
    } catch (e) { failed(e) }
  }
  const remove = async (id: string) => {
    if (!confirm(t('Remove this passkey? The device that has it can no longer sign in with it.'))) return
    try { await api.removePasskey(id, await getProof()); list.reload() } catch (e) { failed(e) }
  }
  const keys = list.data?.passkeys ?? []
  const pw = list.data?.password
  // A password changes every session but this one: phones have to be paired again
  const setPassword = async () => {
    try {
      const proof = await getProof()
      const next = await askPassword({ title: pw?.set ? t('New password') : t('Set a password'), hint: t('At least 10 characters: a long phrase is best.'), again: true })
      if (next === null) return
      await api.setPassword(next, proof)
      list.reload(); say(t('Password saved'))
    } catch (e) { failed(e) }
  }
  const removePassword = async () => {
    if (!confirm(t('Remove the password? You will sign in with a passkey only.'))) return
    try { await api.removePassword(await getProof()); list.reload(); say(t('Password removed')) } catch (e) { failed(e) }
  }
  if (list.error && !list.data) return <NeedsServer error={list.error} />
  return (
    <Group title={t('Passkeys')} foot={t('One for each device you sign in on. If you lose one, remove it here and sign out everywhere.')}>
      {keys.map(k => (
        <Row key={k.id} plain icon={<Icon.key />} title={t('Passkey')}
          sub={`${t('Added {date}', { date: date(k.createdAt) })}${k.lastUsedAt ? ` · ${t('Used {date}', { date: date(k.lastUsedAt) })}` : ''}`}
          right={keys.length > 1 ? <button className="icon-btn small plain" aria-label={t('Remove')} onClick={() => remove(k.id)}><Icon.trash /></button> : undefined} />
      ))}
      <Row icon={<Icon.plus />} title={t('Add a passkey')} onClick={add} chevron={false} />
      {pw?.enabled && <Row icon={<Icon.key />} title={t('Password')} value={pw.set ? t('Set') : t('Not set')} onClick={setPassword} chevron={false} />}
      {pw?.enabled && pw.set && keys.length > 0 && <Row icon={<Icon.trash />} title={t('Remove the password')} onClick={removePassword} chevron={false} />}
    </Group>
  )
}

/** A code for the phone app: valid 10 minutes, shown big with a countdown and as a QR code. */
function PhoneApp({ say }: { say: (s: string) => void }) {
  const [pair, setPair] = useState<{ code: string; expiresAt: number } | null>(null)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!pair) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [pair])
  const left = pair ? Math.max(0, Math.round((pair.expiresAt - now) / 1000)) : 0
  return (
    <Group title={t('Phone app')} foot={t('In the openHealth app on the phone, choose Scan the QR code. Or type this server’s address and the code.')}>
      {pair && left > 0 ? (
        <div style={{ padding: '18px 16px', textAlign: 'center' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}><QrCode text={pairingQr(location.origin, pair.code)} label={t('QR code to connect the phone app')} /></div>
          <div className="num" style={{ fontSize: 34, fontWeight: 700, letterSpacing: '.12em' }}>{pair.code.slice(0, 4)} {pair.code.slice(4)}</div>
          <div className="small muted" style={{ marginTop: 4 }}>{location.host} · {t('valid for {time}', { time: clock(left) })}</div>
        </div>
      ) : (
        <Row icon={<Icon.key />} title={t('Connect the phone app')} onClick={async () => { try { setPair(await api.pairCode(await getProof())); setNow(Date.now()) } catch (e) { if (noServer(e)) say(needsServer()) /* else cancelled, or refused */ } }} />
      )}
    </Group>
  )
}

function Invites() {
  const list = useData(() => api.invites())
  const [toast, say] = useToast()
  const make = async () => {
    let r
    try { r = await api.newInvite() } catch (e) { say(orNeedsServer(e, t('Something went wrong. Try again.'))); return }
    list.reload()
    try { await navigator.clipboard.writeText(r.code); say(t('Copied: {code}', { code: r.code })) } catch { say(r.code) }
  }
  const open = list.data?.invites.filter(i => !i.usedAt && (!i.expiresAt || i.expiresAt > Date.now())) ?? []
  // People, beside it, already says why
  if (list.error && !list.data) return null
  return (
    <Group title={t('Invites')} foot={t('Someone needs a code to create an account here. Each works once, for 14 days.')}>
      {open.map(i => (
        <Row key={i.code} plain title={<span className="num">{i.code}</span>} sub={i.expiresAt ? t('Until {date}', { date: new Date(i.expiresAt).toLocaleDateString() }) : undefined}
          right={<button className="icon-btn small plain" aria-label={t('Withdraw')} onClick={async () => { await api.dropInvite(i.code).catch(e => say(orNeedsServer(e, t('Something went wrong. Try again.')))); list.reload() }}><Icon.trash /></button>} />
      ))}
      <Row icon={<Icon.ticket />} title={t('New invite code')} onClick={make} />
      {toast}
    </Group>
  )
}

/** The screens there are here: some only make sense on the phone, on the web, or for an admin. */
export function isSetting(name: string, admin: boolean): name is Setting {
  if (!Object.hasOwn(SETTINGS, name)) return false
  if (['devices', 'health-connect', 'server', 'about'].includes(name)) return isNative
  if (name === 'account' || name === 'phone') return !isNative
  if (name === 'admin') return !isNative && admin
  return name !== 'apps' || !isNative || mode() === 'server'
}

export function Settings({ screen }: { screen: Setting }) {
  const { profile, setProfile } = useSession()
  const [toast, say] = useToast()
  const save = async (patch: Partial<Profile>) => {
    try {
      const r = await api.saveProfile(patch) as Profile & { recomputed?: number }
      setProfile(r)
      say(r.recomputed ? tn(r.recomputed, '{n} weigh-in worked out again', '{n} weigh-ins worked out again') : t('Saved'))
    }
    catch (e) { say(fromServer(e) ? t('That value is out of range') : t('Could not save. Try again.')) }
  }
  const ofProfile = (f: (p: Profile) => ReactNode) => (profile ? f(profile) : <Spinner />)
  return (
    <Screen title={t(SETTINGS[screen])} back={() => goBack('/you')}>
      {screen === 'profile' && ofProfile(p => <AboutYou profile={p} onSave={save} />)}
      {screen === 'method' && ofProfile(p => <><CompositionMethod profile={p} onSave={save} /><DayLevel profile={p} onSave={save} /></>)}
      {screen === 'look' && ofProfile(p => <Look profile={p} onSave={save} />)}
      {screen === 'apps' && <><ConnectedApps say={say} /><Imports say={say} /></>}
      {screen === 'devices' && <Devices />}
      {screen === 'health-connect' && <HealthConnect say={say} />}
      {screen === 'server' && <ServerGroup say={say} />}
      {screen === 'about' && <AppVersionGroup />}
      {screen === 'account' && <Passkeys say={say} />}
      {screen === 'phone' && <><AndroidAppGroup /><PhoneApp say={say} /></>}
      {screen === 'admin' && <><Invites /><People /><ActivityLog /></>}
      {toast}
    </Screen>
  )
}
