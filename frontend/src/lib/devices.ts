// The phone's devices, from the radio's bytes to saved readings: the Xiaomi scale (advertisements, core/xiaomi.ts), the
// blood-pressure monitor (core/gatt.ts), Health Connect both ways, and the queue for readings taken without a
// connection. Every reading gets an id where it is taken and a source id, so nothing is saved twice.

import type { PluginListenerHandle } from '@capacitor/core'
import { ApiError, localApi, serverApi, type Profile } from '../api.ts'
import { checkMeasurement, dayOf, type BpValue, type WeightValue } from '../../../core/measurements.ts'
import { MAX_POINTS, STEP_MINUTES, type CurveInput } from '../../../core/curves.ts'
import { appRefOf, checkDaily, checkSession, isSport, type SessionInput } from '../../../core/sessions.ts'
import { currentTimeBytes, deviceTimeToMs, hexBytes, bytesHex, parseBloodPressure, type BpReading } from '../../../core/gatt.ts'
import { MI_NAMES, MiWeighInTracker, miSourceRef, parseMiAdvert, type MiWeighIn } from '../../../core/xiaomi.ts'
import { withComposition } from '../../../core/composition.ts'
import { yieldBand } from './bands.ts'
import { Ble, dequeue, enqueue, Health, mode, phoneSettings, queued, setPhoneSettings, type HcSession, type MonitorEvent, type Queued } from './native.ts'

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone

// ---------- Saving: the phone itself, or the server (queued when it can't be reached) ----------

/** Saves readings where the app keeps them; those read by Bluetooth or typed in go to Health Connect too when it is on. */
export async function saveReadings(list: Queued[]): Promise<{ queued: boolean }> {
  if (!list.length) return { queued: false }
  let waiting = false
  if (mode() === 'local') await localApi.addMeasurements(list)
  else {
    try { await serverApi.addMeasurements(list) } catch (e) {
      if (e instanceof ApiError) throw e
      enqueue(list)
      waiting = true
    }
  }
  const out = list.filter(m => m.source === 'ble' || m.source === 'manual')
  if (phoneSettings().health && out.length) {
    await Health.write({ measurements: out.map(m => ({ id: m.id, type: m.type, at: m.at, value: m.value, manual: m.source === 'manual', device: m.device })) }).catch(() => {})
  }
  return { queued: waiting }
}

/** What was read without a connection, to the server now. */
export async function flushQueue() {
  if (mode() !== 'server') return
  const q = queued()
  for (let i = 0; i < q.length; i += 500) {
    const part = q.slice(i, i + 500)
    await serverApi.addMeasurements(part)
    dequeue(part.map(m => m.id))
  }
}

// ---------- The scale ----------

export interface WeighIn extends MiWeighIn { address: string; name: string; at: number }

/**
 * Listens for the scale until a weigh-in is complete. onLive gets the weight as it settles (null before); the promise
 * answers the weigh-in, or null when the scan ends without one.
 */
export function watchScale(onLive: (kg: number | null, stable: boolean) => void, seconds = 90): { done: Promise<WeighIn | null>; stop: () => void } {
  const trackers = new Map<string, MiWeighInTracker>()
  let handle: PluginListenerHandle | null = null
  let settle: (w: WeighIn | null) => void = () => {}
  const done = new Promise<WeighIn | null>(r => { settle = r })
  const finish = (w: WeighIn | null) => { handle?.remove(); Ble.stopScale().catch(() => {}); settle(w) }
  Ble.addListener('scale', e => {
    if (e.stopped || e.error) return finish(null)
    if (!e.data || !e.address) return
    const a = parseMiAdvert(hexBytes(e.data))
    if (!a) return
    let t = trackers.get(e.address)
    if (!t) trackers.set(e.address, (t = new MiWeighInTracker()))
    onLive(a.removed ? (t.current?.kg ?? null) : a.kg, a.stable)
    const w = t.feed(a)
    if (w) finish({ ...w, address: e.address, name: e.name ?? '', at: e.at ?? Date.now() })
  }).then(h => { handle = h; return Ble.startScale({ seconds }) }).catch(() => finish(null))
  return { done, stop: () => finish(null) }
}

/** The reading for a weigh-in: the composition worked out when the profile has what the formulas need. */
export function weighInReading(w: WeighIn, profile: Profile | null): Queued {
  const at = Math.min(w.at, Date.now())
  // The composition by the method chosen in You (core/composition.ts); the impedance is kept to work it out again
  const value: WeightValue = w.impedance === null ? { kg: w.kg } : withComposition({ kg: w.kg, impedance: w.impedance }, profile, at)
  return {
    id: crypto.randomUUID(), type: 'weight', at, tz: tz(), value, source: 'ble',
    sourceRef: miSourceRef(w.address, w.time), device: MI_NAMES[w.name] ?? (w.name || 'Xiaomi scale'),
  }
}

// ---------- The blood-pressure monitor ----------

export interface MonitorResult { readings: (Queued & { userId: number | null })[]; name: string; users: number[] }

/** Connects to the monitor (the remembered one, or the first that shows up) and reads what it sends. */
export async function readMonitor(onPhase: (p: MonitorEvent) => void): Promise<MonitorResult> {
  yieldBand()
  const remembered = phoneSettings().monitor
  const h = await Ble.addListener('monitor', onPhase)
  try {
    const now = Date.now()
    const r = await Ble.readMonitor({ address: remembered?.address, time: bytesHex(currentTimeBytes(now, tz())), seconds: remembered ? 90 : 60 })
    setPhoneSettings({ monitor: { address: r.address, name: r.name || remembered?.name || 'Blood-pressure monitor' } })
    const parsed = r.records.map(hex => [hex, parseBloodPressure(hexBytes(hex))] as const).filter((x): x is readonly [string, BpReading] => !!x[1])
    const readings = parsed.map(([hex, p], i) => bpReading(p, hex, r.address, r.name, now, parsed.length - 1 - i))
    return { readings, name: r.name, users: [...new Set(parsed.map(([, p]) => p.userId).filter((u): u is number => u !== null))].sort() }
  } finally { h.remove() }
}

function bpReading(p: BpReading, hex: string, address: string, name: string, now: number, fromEnd: number): Queued & { userId: number | null } {
  let at = p.time ? deviceTimeToMs(p.time, tz()) : NaN
  // No clock, or a clock far off: the readings came now, the last one most recent, a minute apart
  const timed = Number.isFinite(at) && at <= now + 10 * 60_000 && at > Date.UTC(2015, 0, 1)
  if (!timed) at = now - fromEnd * 60_000
  const value: BpValue = { sys: p.sys, dia: p.dia }
  if (p.pulse) value.pulse = p.pulse
  if (p.irregular) value.irregular = true
  if (p.movement) value.movement = true
  const addr = address.replace(/:/g, '').toLowerCase()
  const day = new Date(now).toISOString().slice(0, 10).replace(/-/g, '')
  return {
    id: crypto.randomUUID(), type: 'bp', at: Math.min(at, now), tz: tz(), value, source: 'ble',
    // With the monitor's clock the time names it; without, its bytes on the day they came
    sourceRef: timed ? `bp-${addr}-${at}` : `bp-${addr}-${hex}-${day}`,
    device: name || 'Blood-pressure monitor', userId: p.userId,
  }
}

// ---------- Health Connect ----------

const DAY = 86400_000

/**
 * What other apps saved in Health Connect since the last time, into openHealth; with [full], everything it holds (the
 * first time, and on asking). Answers how many were new.
 */
export async function healthSync({ full = false } = {}): Promise<number> {
  const s = phoneSettings()
  if (!s.health) return 0
  const since = full || !s.healthHistory ? 0 : s.healthSince || Date.now() - 30 * DAY
  const raw = await Health.read({ since })
  // openGym writes its weigh-ins to Health Connect (each of its builds on the phone, too): they come from openGym's own
  // link (You → Connected apps and import), once, instead of once per copy
  const fromOpenGym = (x: { origin: string }) => x.origin.startsWith('ch.duartesantos.opengym')
  const r = {
    weight: raw.weight.filter(x => !fromOpenGym(x)), fat: raw.fat.filter(x => !fromOpenGym(x)), bp: raw.bp.filter(x => !fromOpenGym(x)),
    restingHr: raw.restingHr.filter(x => !fromOpenGym(x)), spo2: raw.spo2.filter(x => !fromOpenGym(x)),
  }
  const device = (x: { device: string | null; origin: string }) => x.device ?? x.origin
  const list: Queued[] = []
  const add = (m: Omit<Queued, 'id' | 'source' | 'tz'>) => {
    const q = { ...m, id: crypto.randomUUID(), source: 'healthconnect' as const, tz: tz() }
    if (checkMeasurement(q).ok) list.push(q)
  }
  for (const w of r.weight) {
    // Body fat is its own record: the one from the same app within a minute belongs to this weigh-in
    const fat = r.fat.find(f => f.origin === w.origin && Math.abs(f.at - w.at) < 60_000)
    add({ type: 'weight', at: w.at, value: { kg: Number(w.kg.toFixed(2)), ...(fat ? { fatPct: Number(fat.pct.toFixed(1)) } : {}) }, sourceRef: w.id, device: device(w) })
  }
  for (const b of r.bp) add({ type: 'bp', at: b.at, value: { sys: Math.round(b.sys), dia: Math.round(b.dia) }, sourceRef: b.id, device: device(b) })
  for (const h of r.restingHr) add({ type: 'resting_hr', at: h.at, value: { bpm: h.bpm }, sourceRef: h.id, device: device(h) })
  for (const o of r.spo2) add({ type: 'spo2', at: o.at, value: { pct: Number(o.pct.toFixed(1)) }, sourceRef: o.id, device: device(o) })
  let created = 0
  for (let i = 0; i < list.length; i += 500) {
    const part = list.slice(i, i + 500)
    if (mode() === 'local') created += (await localApi.addMeasurements(part)).created
    else created += (await serverApi.addMeasurements(part)).created
  }
  created += await healthActivity(raw.sessions, since)
  // A day of margin: records saved late by their app are read again (and skipped if already here)
  setPhoneSettings({ healthSince: Date.now() - DAY, healthHistory: true })
  return created
}

const apiHere = () => (mode() === 'local' ? localApi : serverApi)

/**
 * Health Connect's training sessions (any app's: openGym, openRunning, a watch) and each day's steps and active
 * energy. Sessions that were there from [since] on and are not any more were deleted there: they go here too. Answers
 * how many sessions were new.
 */
async function healthActivity(raw: HcSession[] | undefined, since: number): Promise<number> {
  let created = 0
  const now = Date.now()
  if (raw) {
    const list: SessionInput[] = []
    for (const x of raw) {
      const s: SessionInput = {
        sport: isSport(x.sport) ? x.sport : 'other', start: x.start, end: x.end, tz: tz(), title: (x.title || '').slice(0, 120),
        kcal: x.kcal ?? null, totalKcal: x.totalKcal ?? null, distanceM: x.distanceM || null, elevGainM: x.elevGainM || null, hrAvg: x.hrAvg ?? null, hrMax: x.hrMax ?? null,
        source: 'healthconnect', sourceRef: x.id, origin: x.origin, appRef: appRefOf(x.origin, x.clientRecordId),
      }
      if (checkSession(s, now).ok) list.push(s)
    }
    list.sort((a, b) => a.start - b.start)
    // In batches, each with its own stretch of time, so what one batch lacks is not taken for deleted in another
    let from = since
    for (let i = 0; i === 0 || i < list.length; i += 500) {
      const part = list.slice(i, i + 500)
      const last = i + 500 >= list.length
      const to = last ? now : part[part.length - 1].start
      created += (await apiHere().addSessions(part, { source: 'healthconnect', from, to })).created
      from = to + 1
    }
  }
  // The days: the stretch read, or the whole history the first time
  const read = await Health.daily({ from: dayOf(since || Date.UTC(2010, 0, 1), tz()), to: dayOf(now, tz()) }).catch(() => null)
  const days = (read?.days ?? []).map(d => checkDaily(d)).flatMap(r => (r.ok ? [r.d] : []))
  for (let i = 0; i < days.length; i += 2000) await apiHere().saveDaily(days.slice(i, i + 2000))
  await stepCurve(since, now)
  return created
}

/** The steps through each day, to go with the band's (core/curves.ts stepsTogether): the first time, three months. */
async function stepCurve(since: number, now: number) {
  const from = phoneSettings().healthSteps && since ? since : now - 90 * DAY
  const read = await Health.stepCurve({ from: dayOf(from, tz()), to: dayOf(now, tz()), minutes: STEP_MINUTES }).catch(() => null)
  if (!read?.points.length) return
  const curves: CurveInput[] = []
  for (let i = 0; i < read.points.length; i += MAX_POINTS) curves.push({ device: 'Health Connect', metric: 'steps_hc', tz: tz(), points: read.points.slice(i, i + MAX_POINTS) })
  try { await apiHere().saveCurves(curves) } catch (e) {
    // A server from before the bands has no room for them, and does without
    if (e instanceof ApiError && e.status === 404) return
    throw e
  }
  setPhoneSettings({ healthSteps: true })
}

/** Readings typed in on the phone go to Health Connect as well (the web cannot reach it). */
export async function typedIn(m: { id: string; type: string; at: number; value: unknown }) {
  if (!phoneSettings().health || (m.type !== 'weight' && m.type !== 'bp')) return
  await Health.write({ measurements: [{ ...m, manual: true }] }).catch(() => {})
}

