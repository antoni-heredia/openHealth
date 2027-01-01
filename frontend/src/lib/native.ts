// The phone app: Capacitor's bridge, the server it is paired with, and the native plugins (Bluetooth and Health
// Connect, frontend/android/app/src/main/java/com/toniheredia/openhealth). In a browser none of it is used.

import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { MeasurementInput } from '../../../core/measurements.ts'
import type { BandAlarm, BandClock, BandWarnings, What } from '../../../core/bands/driver.ts'
import type { Metric } from '../../../core/curves.ts'
import type { HcOut, Out } from '../../../core/healthOut.ts'

export const isNative = Capacitor.isNativePlatform()

// ---------- The server and the session ----------

const SERVER = 'oh.server'
const TOKEN = 'oh.token'

export const server = () => localStorage.getItem(SERVER)
export const token = () => localStorage.getItem(TOKEN)
export function setPairing(url: string, t: string) {
  if (url) localStorage.setItem(SERVER, url); else localStorage.removeItem(SERVER)
  if (t) localStorage.setItem(TOKEN, t); else localStorage.removeItem(TOKEN)
}
export const setToken = (t: string) => localStorage.setItem(TOKEN, t)
export const forgetToken = () => localStorage.removeItem(TOKEN)

// On this phone only (standalone, lib/local.ts) or with a server. Neither: the first launch, which asks.
const MODE = 'oh.mode'
export type Mode = 'local' | 'server'
export const mode = (): Mode | null => (localStorage.getItem(MODE) as Mode | null) ?? (token() ? 'server' : null)
export const setMode = (m: Mode) => localStorage.setItem(MODE, m)
/**
 * On its own, but still paired: it was left so by a server that did not answer, or by a move to one that stopped half
 * way. When the server answers, both become one again (App.tsx). Disconnecting takes the pairing away.
 */
export const apart = () => mode() === 'local' && !!server() && !!token()

/** "health.example.org" → "https://health.example.org", without the trailing slash. */
export function normaliseServer(s: string): string {
  const v = s.trim().replace(/\/+$/, '')
  return /^https?:\/\//i.test(v) ? v : `https://${v}`
}

// ---------- Bluetooth: the scale and the blood-pressure monitor ----------

type PermissionState = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale'

export interface ScaleEvent { address?: string; name?: string; rssi?: number; data?: string; at?: number; stopped?: boolean; error?: string }
export interface MonitorEvent { phase: 'searching' | 'connecting' | 'connected' | 'pairing' | 'reading' | 'record' | 'done' | 'failed'; data?: string }

interface BlePlugin {
  status(): Promise<{ bluetooth: 'on' | 'off' | 'none' }>
  checkPermissions(): Promise<{ bluetooth: PermissionState }>
  requestPermissions(): Promise<{ bluetooth: PermissionState }>
  startScale(o?: { seconds?: number }): Promise<void>
  stopScale(): Promise<void>
  /** time: a Current Time value (core/gatt.ts currentTimeBytes) as hex. */
  readMonitor(o: { address?: string; time?: string; seconds?: number }): Promise<{ address: string; name: string; records: string[] }>
  cancelMonitor(): Promise<void>
  addListener(e: 'scale', f: (e: ScaleEvent) => void): Promise<PluginListenerHandle>
  addListener(e: 'monitor', f: (e: MonitorEvent) => void): Promise<PluginListenerHandle>
  /** The ECG device (docs/ECG_BLE.md): info and status as hex of their characteristics, read by core/ecgBle.ts. */
  connectEcg(o: { address?: string; seconds?: number }): Promise<{ address: string; name: string; info: string; status: string }>
  /** data: a command (core/ecgBle.ts ecgCommands) as hex. */
  ecgCommand(o: { data: string }): Promise<void>
  disconnectEcg(): Promise<void>
  addListener(e: 'ecg', f: (e: EcgEvent) => void): Promise<PluginListenerHandle>
}

export interface EcgEvent { kind: 'searching' | 'connecting' | 'connected' | 'status' | 'data' | 'hr' | 'disconnected'; data?: string }

export const Ble = registerPlugin<BlePlugin>('Ble')

/** Bluetooth ready to use: permission asked for when needed. Answers what is missing, or null. */
export async function bluetoothReady(): Promise<'permission' | 'off' | 'none' | null> {
  let p = await Ble.checkPermissions()
  if (p.bluetooth !== 'granted') p = await Ble.requestPermissions()
  if (p.bluetooth !== 'granted') return 'permission'
  const s = await Ble.status()
  return s.bluetooth === 'on' ? null : s.bluetooth
}

// ---------- Bluetooth: a plain radio for the bands (lib/bands.ts) ----------

export interface Nearby { address: string; name: string; rssi: number; services: string[] }
export interface Connected { address: string; name: string; mtu: number; services: { uuid: string; chars: string[] }[] }

/** One connection at a time; characteristics by their whole UUID, bytes as hex. Rejects with a code (lib/deviceText.ts). */
interface GattPlugin {
  scan(o?: { seconds?: number }): Promise<void>
  stopScan(): Promise<void>
  connect(o: { address: string; mtu?: number; seconds?: number }): Promise<Connected>
  disconnect(): Promise<void>
  subscribe(o: { char: string }): Promise<void>
  read(o: { char: string }): Promise<{ data: string }>
  write(o: { char: string; data: string }): Promise<void>
  addListener(e: 'found', f: (e: Nearby) => void): Promise<PluginListenerHandle>
  addListener(e: 'scanned', f: (e: { problem?: string }) => void): Promise<PluginListenerHandle>
  addListener(e: 'notify', f: (e: { char: string; data: string }) => void): Promise<PluginListenerHandle>
  addListener(e: 'gone', f: (e: { status: number }) => void): Promise<PluginListenerHandle>
}

export const Gatt = registerPlugin<GattPlugin>('Gatt')

// ---------- Health Connect ----------

export interface HcRecord { id: string; at: number; origin: string; device: string | null }
export interface HcRead {
  weight: (HcRecord & { kg: number })[]
  fat: (HcRecord & { pct: number })[]
  bp: (HcRecord & { sys: number; dia: number })[]
  restingHr: (HcRecord & { bpm: number })[]
  spo2: (HcRecord & { pct: number })[]
  /** Missing without the permission (an empty list would mean none are left). */
  sessions?: HcSession[]
}

/** A training session in Health Connect, with what it adds up over its time from every app. */
export interface HcSession {
  id: string; start: number; end: number; type: number; sport: string; title: string; origin: string; clientRecordId: string | null
  offsetS: number | null; kcal?: number; totalKcal?: number; distanceM?: number; elevGainM?: number; hrAvg?: number; hrMax?: number
}

interface HealthPlugin {
  /** activity: sessions, steps and active energy may be read (optional permissions). */
  status(): Promise<{ available: 'yes' | 'update' | 'no'; granted: boolean; history: boolean; activity?: boolean; /** the kinds it may write */ writes: string[] }>
  requestAccess(): Promise<{ granted: boolean; history?: boolean; activity?: boolean }>
  /** Each day's steps and active energy, YYYY-MM-DD here. */
  daily(o: { from: string; to: string }): Promise<{ days: { day: string; steps: number | null; activeKcal: number | null; totalKcal: number | null }[] }>
  /** The steps every so many minutes, those with some, three months at most: [minute since the epoch, steps]. */
  stepCurve(o: { from: string; to: string; minutes: number }): Promise<{ points: [number, number][] }>
  read(o: { since: number }): Promise<HcRead>
  /** Each laid over the one of its name. */
  write(o: { records: HcOut[] }): Promise<{ saved: number }>
  /** Asks to write those kinds; answers all the ones it may write by then. */
  requestWrite(o: { kinds: Out[] }): Promise<{ writes: string[] }>
  removeNights(o: { ids: string[] }): Promise<void>
  /** Everything this app wrote of those kinds. */
  wipe(o: { kinds: Out[] }): Promise<void>
  openSettings(): Promise<void>
}

export const Health = registerPlugin<HealthPlugin>('Health')

// ---------- Sharing an image (a chart's card, lib/shareCard.ts) ----------

interface SharePlugin {
  image(o: { png: string; name: string; text?: string }): Promise<void>
  /** Into the gallery (Pictures/openHealth). */
  save(o: { png: string; name: string }): Promise<void>
}

export const Share = registerPlugin<SharePlugin>('Share')

// ---------- Reading a QR code (pairing with a server) ----------

interface ScanPlugin { qr(): Promise<{ text: string }> }
const ScanNative = registerPlugin<ScanPlugin>('Scan')

/** What the QR says, or null when the camera screen was closed (or this phone has no scanner). */
export const scanQr = (): Promise<string | null> => ScanNative.qr().then(r => r.text, () => null)

/** The text of a pairing QR: the server and the code. `openhealth://pair?server=…&code=…` */
export const pairingQr = (server: string, code: string) => `openhealth://pair?server=${encodeURIComponent(server)}&code=${encodeURIComponent(code)}`
export function readPairingQr(text: string): { server: string; code: string } | null {
  try {
    const u = new URL(text.trim())
    const server = u.searchParams.get('server'), code = u.searchParams.get('code')
    return u.protocol === 'openhealth:' && u.hostname === 'pair' && server && code && /^https?:\/\//i.test(server) ? { server, code } : null
  } catch { return null }
}

// ---------- Phone settings, kept on the phone ----------

const SETTINGS = 'oh.phone'
export interface PhoneSettings {
  /** Health Connect on: read from it, and write to it what healthOut says. */
  health: boolean
  /** Read Health Connect from here on (epoch ms of the last read, minus a margin). */
  healthSince: number
  /** The blood-pressure monitor this phone reads, once found. */
  monitor: { address: string; name: string; user?: number } | null
  /** Health Connect's whole history was imported once. */
  healthHistory: boolean
  /** Its steps through the day were read once, three months back. */
  healthSteps: boolean
  /** What is written to it (lib/healthOut.ts), up to when each kind went, and the last nights written with their day. */
  healthOut?: Out[]
  healthSent?: Partial<Record<Out, number>>
  healthNights?: Record<string, string>
  /** The ECG device this phone records with, once found. */
  ecg: { address: string; name: string } | null
  /** The band this phone reads (lib/bands.ts). */
  band: PhoneBand | null
}

export interface PhoneBand {
  address: string
  /** Its Bluetooth name: which band it is (core/bands/index.ts), and how what it measures is kept. */
  name: string
  /** The driver it was read with the last time: a name may be of two (core/bands/index.ts). */
  driver?: string
  /** That driver has got something out of it: the others are not tried any more. */
  proven?: boolean
  clocks: BandClock[]
  /** Up to when each thing has been read. */
  until: Partial<Record<What, number>>
  battery: number | null
  charging: boolean
  firmware: string | null
  /** The last time it was read whole; 0, never. */
  lastRead: number
  /** The phone's list is the good one: the band is told on connecting when it changed (pending). */
  alarms: BandAlarm[]
  alarmsPending: boolean
  /** What the person does not want it to measure by itself; and those just changed, which it has not been told yet. */
  off?: Metric[]
  offPending?: Metric[]
  /** What it is to warn of by vibrating; changed, and not told yet. */
  warnings?: BandWarnings
  warningsPending?: boolean
}
const DEFAULTS: PhoneSettings = { health: false, healthSince: 0, monitor: null, healthHistory: false, healthSteps: false, ecg: null, band: null }
export function phoneSettings(): PhoneSettings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS) || '{}') } } catch { return { ...DEFAULTS } }
}
export const setPhoneSettings = (p: Partial<PhoneSettings>) => localStorage.setItem(SETTINGS, JSON.stringify({ ...phoneSettings(), ...p }))

// ---------- Readings waiting for the server (read without a connection) ----------

const QUEUE = 'oh.queue'
export type Queued = MeasurementInput & { id: string }
export const queued = (): Queued[] => { try { return JSON.parse(localStorage.getItem(QUEUE) || '[]') } catch { return [] } }
export function enqueue(list: Queued[]) {
  const ids = new Set(list.map(m => m.id))
  localStorage.setItem(QUEUE, JSON.stringify([...queued().filter(x => !ids.has(x.id)), ...list]))
}
export const dequeue = (ids: string[]) => { const s = new Set(ids); localStorage.setItem(QUEUE, JSON.stringify(queued().filter(x => !s.has(x.id)))) }
