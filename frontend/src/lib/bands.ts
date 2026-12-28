// The band this phone reads, whichever it is: found by its Bluetooth name (core/bands), read when the app opens, and
// what it gives saved piece by piece. The radio is GattPlugin.kt; what the bytes mean, the band's driver. docs/BANDS.md.

import { useSyncExternalStore } from 'react'
import { ApiError, kv, localApi, serverApi } from '../api.ts'
import { BandError, createLink, type BandLink, type Heard } from '../../../core/bands/link.ts'
import { keepClocks, type BandAlarm, type BandContext, type BandDriver } from '../../../core/bands/driver.ts'
import { recognise, speaks, type Known } from '../../../core/bands/index.ts'
import { readBand, type BandSink } from '../../../core/bands/read.ts'
import { bytesHex, hexBytes } from '../../../core/gatt.ts'
import type { CurveInput, Metric } from '../../../core/curves.ts'
import type { SleepInput } from '../../../core/sleep.ts'
import { Ble, bluetoothReady, Gatt, mode, phoneSettings, setPhoneSettings, type Connected, type Nearby, type PhoneBand } from './native.ts'

const MINUTE = 60_000
/** Opening the app reads the band when the last read is older than this. */
const FRESH = 10 * MINUTE
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone

// ---------- What the screens see ----------

export interface BandState {
  phase: 'idle' | 'connecting' | 'reading' | 'measuring'
  /** Why the last read did not work (lib/deviceText.ts BAND_PROBLEMS); null when it did. */
  problem: string | null
  /** Goes up when something new has been saved: the screens load again. */
  news: number
  /** The server has no room for what a band measures (it is older than the app): that waits on the phone. */
  oldServer: boolean
  /** What is being measured there and then, or was the last time: its last value (null, none came), and whether it is over. */
  now: { metric: Metric; value: number | null; over: boolean } | null
}
let state: BandState = { phase: 'idle', problem: null, news: 0, oldServer: false, now: null }
const listeners = new Set<() => void>()
const set = (p: Partial<BandState>) => { state = { ...state, ...p }; listeners.forEach(f => f()) }
export const useBand = () => useSyncExternalStore(f => { listeners.add(f); return () => { listeners.delete(f) } }, () => state)

/** The band's settings, changed on top of what they are now; nothing when it was forgotten meanwhile. */
function patch(address: string, p: Partial<PhoneBand>) {
  const band = phoneSettings().band
  if (band?.address === address) { setPhoneSettings({ band: { ...band, ...p } }); set({}) }
}

/** The model of a band and its driver: the one it answered to or, before that, the first it may be. */
export const modelOf = (band: { name: string; driver?: string }): Known | null => recognise(band.name, band.driver)[0] ?? null

// ---------- Saving: the phone itself, or the server (kept until it takes it) ----------

type Piece = { curve: CurveInput } | { sleeps: SleepInput[] }
let pieces = 0
const keep = (p: Piece) => kv.put('bandOutbox', `${String(Date.now()).padStart(14, '0')}-${String(pieces++).padStart(6, '0')}`, p)

let flushing: Promise<void> | null = null
/** What the band gave, to where the app keeps things. Without a connection, or with a server too old for it, it waits here. */
export const flushBand = () => (flushing ??= flush().finally(() => { flushing = null }))

async function flush() {
  const api = mode() === 'local' ? localApi : serverApi
  const keys = (await kv.keys('bandOutbox')).sort()
  for (let i = 0; i < keys.length; i += 50) {
    const part = keys.slice(i, i + 50)
    const got = (await Promise.all(part.map(k => kv.get<Piece>('bandOutbox', k)))).filter(x => x !== undefined)
    const curves = got.flatMap(x => ('curve' in x ? [x.curve] : []))
    const sleeps = got.flatMap(x => ('sleeps' in x ? x.sleeps : []))
    try {
      if (curves.length) await api.saveCurves(curves)
      if (sleeps.length) await api.addSleeps(sleeps)
    } catch (e) {
      // Refused for what it says: it would be refused forever, and hold back all that comes after it
      if (!(e instanceof ApiError && e.status === 400)) {
        if (e instanceof ApiError && e.status === 404) set({ oldServer: true })
        throw e
      }
    }
    for (const k of part) await kv.del('bandOutbox', k)
    set({ news: state.news + 1, oldServer: false })
  }
}

// ---------- Connecting ----------

/** The last conversation, for the diagnostics (views/Band.tsx): only in memory, gone when the app closes. */
let talk: Heard[] = []
/** What goes before it: which band, its channels and what was tried. */
let about: string[] = []
const MAX_TALK = 5000

const codeOf = (e: unknown) => (e as { code?: string }).code ?? (e as Error)?.message ?? 'failed'

/** Listens for what is around; [found] is called for each device, and again when its name comes later. Answers how to stop. */
export async function lookAround(found: (n: Nearby) => void, ended: (problem: string | null) => void, seconds = 15): Promise<() => void> {
  const subs = [await Gatt.addListener('found', found), await Gatt.addListener('scanned', e => { off(); ended(e.problem ?? null) })]
  const off = () => subs.splice(0).forEach(s => s.remove())
  try { await Gatt.scan({ seconds }) } catch (e) { off(); throw e }
  return () => { off(); Gatt.stopScan().catch(() => {}) }
}

/** Where the band is now: a phone that has restarted does not know it by its address until it hears it again. */
function findAgain(band: { address: string; name: string }): Promise<string | null> {
  return new Promise((resolve, reject) => {
    let stop = () => {}
    lookAround(n => { if (n.address === band.address || n.name === band.name) { stop(); resolve(n.address) } }, () => resolve(null), 10)
      .then(s => { stop = s }, reject)
  })
}

async function reach(band: { address: string; name: string }): Promise<Connected> {
  try { return await Gatt.connect({ address: band.address, seconds: 12 }) } catch (e) {
    if (['permission', 'bluetooth-off', 'cancelled', 'closed'].includes(codeOf(e))) throw e
  }
  const address = await findAgain(band)
  if (!address) throw new Error('not-found')
  return Gatt.connect({ address, seconds: 15 })
}

async function open(band: PhoneBand) {
  talk = []
  about = [band.name]
  const c = createLink({
    write: (char, bytes) => Gatt.write({ char, data: bytesHex(bytes) }),
    read: async char => hexBytes((await Gatt.read({ char })).data),
  }, { log: h => { if (talk.length < MAX_TALK) talk.push(h) } })
  const subs = [
    await Gatt.addListener('notify', e => c.heard(e.char, hexBytes(e.data))),
    await Gatt.addListener('gone', () => c.gone()),
  ]
  const close = async () => { subs.forEach(s => s.remove()); await Gatt.disconnect().catch(() => {}) }
  try {
    const r = await reach(band)
    const chars = new Set(r.services.flatMap(s => s.chars))
    about.push(`mtu ${r.mtu}`, ...r.services.map(s => `service ${s.uuid}: ${s.chars.join(' ')}`))
    const known = band.proven ? recognise(band.name, band.driver).slice(0, 1) : recognise(band.name)
    const ways = await speaks(known, chars, char => Gatt.subscribe({ char }), c.link, x => about.push(x))
    if (typeof ways === 'string') throw new Error(ways === 'silent' ? 'silent' : 'not-this-band')
    return { ways, link: c.link, address: r.address, close }
  } catch (e) { await close(); throw e }
}

// ---------- Reading it ----------

let running: Promise<void> | null = null
let wantFind = false
let lastTry = 0

/** What was asked for from the screens meanwhile, done between one question and the next. */
function extras(link: BandLink, driver: BandDriver, address: string) {
  let refused = ''
  return async () => {
    if (wantFind && driver.find) { wantFind = false; await driver.find(link) }
    const band = phoneSettings().band
    if (band?.address !== address || !band.alarmsPending || !driver.setAlarms) return
    const told = JSON.stringify(band.alarms)
    if (told === refused) return
    try { await driver.setAlarms(link, band.alarms) } catch (e) {
      // Not taken: they stay pending until the next time. The rest can still be read
      if (!(e instanceof BandError) || e.code === 'disconnected') throw e
      refused = told
      return
    }
    // Changed again while they were being sent: still pending
    if (JSON.stringify(phoneSettings().band?.alarms) === told) patch(address, { alarmsPending: false })
  }
}

async function session(start: PhoneBand, isNew: boolean) {
  if (!modelOf(start)) throw new Error('not-this-band')
  set({ phase: 'connecting' })
  const c = await open(start)
  try {
    set({ phase: 'reading' })
    // One may answer and hand over nothing: then the next is tried, and none is settled on yet
    let kept = isNew
    for (const way of c.ways) {
      const got = await readAs(way, c.link, c.address, start, kept)
      kept = false
      about.push(`${way.driver.app}: ${got.points} values and ${got.sleeps} nights`)
      if (start.proven || got.points || got.sleeps) break
    }
    patch(c.address, { lastRead: Date.now() })
    if (phoneSettings().band?.alarmsPending) throw new Error('alarms-not-taken')
  } finally {
    await c.close()
    await flushBand().catch(() => {})
  }
}

/** The band read whole in one of the ways it answers to. */
async function readAs({ driver, model }: Known, link: BandLink, address: string, start: PhoneBand, isNew: boolean) {
  const now = Date.now()
  const ctx: BandContext = { now, tz: tz(), model, clocks: start.clocks, since: w => start.until[w] ?? 0 }
  const info = await driver.setup(link, ctx)
  // A new band is kept from here on: it has answered as one of its kind
  if (isNew) setPhoneSettings({ band: { ...start, address } })
  else if (address !== start.address && phoneSettings().band?.address === start.address) setPhoneSettings({ band: { ...phoneSettings().band!, address } })
  if (!start.proven) patch(address, { driver: driver.id })
  patch(address, { clocks: keepClocks(start.clocks, { at: now, tz: ctx.tz }), battery: info.battery, charging: info.charging, firmware: info.firmware ?? start.firmware })
  const between = extras(link, driver, address)
  await between()
  // Until it hands over something, that there is nothing says nothing: it is asked for whole again
  let proven = !!start.proven
  const marks: PhoneBand['until'] = {}
  const something = () => {
    if (proven) return
    proven = true
    // The alarms went to whichever was tried before
    patch(address, { proven, ...(start.driver && start.driver !== driver.id && phoneSettings().band?.alarms.length ? { alarmsPending: true } : {}) })
  }
  const save: BandSink = {
    curve: async x => { await keep({ curve: x }); something(); await between() },
    sleeps: async x => { await keep({ sleeps: x }); something(); flushBand().catch(() => {}); await between() },
    read: async (what, upTo) => {
      marks[what] = upTo
      if (proven) patch(address, { until: { ...phoneSettings().band?.until, ...marks } })
      await between()
    },
  }
  const got = await readBand(driver, link, start.name, ctx, save)
  await between()
  return got
}

const current = () => { const band = phoneSettings().band; return band && { band, isNew: false } }

/** One read at a time: asked for again during it, what came too late for it is done after. [work]: the read, or a measurement. */
function run(start: () => { band: PhoneBand; isNew: boolean } | null, quiet = false, work = session): Promise<void> {
  if (running) return running.then(() => (!state.problem && (wantFind || phoneSettings().band?.alarmsPending) ? run(current) : undefined))
  const s = start()
  if (!s) return Promise.resolve()
  lastTry = Date.now()
  set({ problem: null })
  running = work(s.band, s.isNew).catch(e => {
    wantFind = false
    const code = codeOf(e)
    // Not near, or another device needed the radio: nothing to say unless someone asked for it
    if (code !== 'cancelled' && code !== 'closed' && !(quiet && ['not-found', 'timeout', 'disconnected'].includes(code))) set({ problem: code })
  }).finally(() => { running = null; set({ phase: 'idle' }) })
  return running
}

/** Now, because someone asked: what is missing (permission, Bluetooth off) is said. */
export async function readNow(): Promise<void> {
  const missing = await bluetoothReady().catch(() => 'none' as const)
  if (missing) { set({ problem: missing }); return }
  await run(current)
}

/** On opening the app: only when it can be done without asking for anything, and quietly when the band is not near. */
export async function readOnOpening() {
  const band = phoneSettings().band
  if (!band || running) return
  flushBand().catch(() => {})
  if (Date.now() - band.lastRead < FRESH && !band.alarmsPending) return
  if (Date.now() - lastTry < MINUTE) return
  const [p, s] = await Promise.all([Ble.checkPermissions(), Ble.status()]).catch(() => [null, null])
  if (p?.bluetooth !== 'granted' || s?.bluetooth !== 'on') return
  await run(current, true)
}

// ---------- Measuring there and then ----------

/** Without a value for this long, none is coming: the band is loose, moving, or on a table. Variability takes the longest. */
const NOTHING = 120_000
/** How long it goes on from the first value: they settle as it finds the pulse, and the last one is the good one. */
const SETTLE = 20_000

let enough: AbortController | null = null
/** That will do: the last value is saved. */
export function stopMeasuring() {
  enough?.abort()
  if (state.now && !state.now.over && state.phase === 'connecting') Gatt.disconnect().catch(() => {})
}

/** The band measures [metric] now; its values are in the state as they come, and the last one goes to that day's curve. */
export async function measureNow(metric: Metric): Promise<void> {
  const stop = (enough = new AbortController())
  set({ now: { metric, value: null, over: false }, problem: null })
  try {
    const missing = await bluetoothReady().catch(() => 'none' as const)
    if (missing) { if (enough === stop) set({ problem: missing }); return }
    // The band does one thing at a time: a read that is going on comes first
    while (running) await running
    if (stop.signal.aborted) return
    await run(current, false, band => measure(band, metric, stop))
  } finally { if (enough === stop && state.now) set({ now: { ...state.now, over: true } }) }
}

async function measure(band: PhoneBand, metric: Metric, stop: AbortController) {
  set({ phase: 'connecting' })
  const c = await open(band)
  const last: { value: number | null } = { value: null }
  let timer = setTimeout(() => stop.abort(), NOTHING)
  try {
    const way = c.ways.find(w => w.model.measures?.includes(metric))
    if (!way?.driver.measure) throw new Error('not-this-band')
    if (stop.signal.aborted) return
    set({ phase: 'measuring' })
    await way.driver.measure(c.link, metric, value => {
      if (last.value === null) { clearTimeout(timer); timer = setTimeout(() => stop.abort(), SETTLE) }
      last.value = value
      set({ now: { metric, value, over: false } })
    }, stop.signal)
  } finally {
    clearTimeout(timer)
    await c.close()
    if (last.value !== null) {
      await keep({ curve: { device: band.name, metric, tz: tz(), points: [[Math.floor(Date.now() / MINUTE), last.value]] } })
      await flushBand().catch(() => {})
    }
  }
}

/** The band gives way: another device (the ECG, the blood-pressure monitor) is about to be used. */
export const yieldBand = () => { if (running) Gatt.disconnect().catch(() => {}) }

/** A band just found: connected to, set up and read whole. It becomes this phone's band once it answers. */
export async function addBand(n: { address: string; name: string }): Promise<boolean> {
  await run(() => ({
    isNew: true,
    band: { address: n.address, name: n.name, clocks: [], until: {}, battery: null, charging: false, firmware: null, lastRead: 0, alarms: [], alarmsPending: false },
  }))
  return phoneSettings().band?.name === n.name
}

export function findBand() { wantFind = true; return readNow() }

export function saveAlarms(alarms: BandAlarm[]) {
  const band = phoneSettings().band
  if (!band) return
  patch(band.address, { alarms, alarmsPending: true })
  return readNow()
}

/** Forgets it here. With [data], what it measured is deleted too, wherever the app keeps it. */
export async function forgetBand(data: boolean) {
  const band = phoneSettings().band
  if (!band) return
  yieldBand()
  await running?.catch(() => {})
  if (data) {
    await kv.clear('bandOutbox')
    // A server without room for bands has nothing of it to delete
    await (mode() === 'local' ? localApi : serverApi).deleteBandData(band.name).catch(e => { if (!(e instanceof ApiError && e.status === 404)) throw e })
  }
  setPhoneSettings({ band: null })
  set({ problem: null, news: state.news + 1 })
}

// ---------- Diagnostics: what a band nobody has tried needs (docs/BANDS.md) ----------

/** How many packets went by in the last conversation; null when there has been none. */
export const talkSize = () => (about.length ? talk.length : null)

/** The last conversation as text: one line per packet, "09:41:07.120 > 6e400002… 0300…". It holds what the band measured. */
export function talkText(): string {
  const head = [`openHealth · ${phoneSettings().band?.firmware ?? '?'}${state.problem ? ` · ${state.problem}` : ''}`, ...about]
  return [...head, ...talk.map(h => `${new Date(h.at).toISOString().slice(11, 23)} ${h.way === 'out' ? '>' : '<'} ${h.char.slice(0, 8)} ${bytesHex(h.bytes)}`)].join('\n')
}

/** The services of any device, without speaking to it. */
export async function servicesOf(address: string): Promise<Connected['services']> {
  try { return (await Gatt.connect({ address, seconds: 15 })).services } finally { await Gatt.disconnect().catch(() => {}) }
}
