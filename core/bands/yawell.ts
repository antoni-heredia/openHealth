// The Yawell family: the H59 band (sold as LIGE and others, with the QWatch Pro app) and the Colmi and Yawell rings, which
// speak the same. Ported from Gadgetbridge (Copyright (C) 2024-2026 Arjan Schrijver, Thomas Kuehne, José Rebelo and others,
// AGPL-3.0-or-later: devices/yawell/ring and service/devices/yawell/ring).
//
// Two ways of talking. Short: 16-byte packets, the command first and their sum last, on 6e40…; the answer carries the
// same command, or it plus 0x80 when the band does not know it. Long ("big data"): bc, type, length and CRC-16/MODBUS of
// what follows, little-endian, on de5b…; the answer comes in pieces to be joined.

import type { Metric, Point } from '../curves.ts'
import type { Stage, StageSpan } from '../sleep.ts'
import { bandClock, daysToRead, type BandAlarm, type BandData, type BandDriver, type BandInfo, type What } from './driver.ts'
import { BandError, type BandLink } from './link.ts'

export const CHARS = {
  write: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  notify: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
  bigWrite: 'de5bf72a-d711-4e47-af26-65e3012a5dc7',
  bigNotify: 'de5bf729-d711-4e47-af26-65e3012a5dc7',
  firmware: '00002a26-0000-1000-8000-00805f9b34fb',
}

export const CMD = {
  time: 0x01, battery: 0x03, heartRate: 0x15, autoHeartRate: 0x16, autoSpo2: 0x2c, autoStress: 0x36, stress: 0x37, autoHrv: 0x38, hrv: 0x39,
  autoTemp: 0x3a, activity: 0x43, find: 0x50, message: 0x72,
}
export const BIG = { temp: 0x25, sleep: 0x27, spo2: 0x2a, alarms: 0x2c }

const sum = (b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < b.length; i++) s += b[i]; return s & 0xff }

/** A short packet: 15 bytes at most, padded, and their sum. */
export function packet(...bytes: number[]): Uint8Array {
  const b = new Uint8Array(16)
  b.set(bytes)
  b[15] = sum(bytes)
  return b
}

export function crc16(b: Uint8Array): number {
  let crc = 0xffff
  for (const x of b) {
    crc ^= x
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1
  }
  return crc
}

/** A long packet: its header and what it carries. */
export function bigPacket(type: number, payload: Uint8Array): Uint8Array {
  const crc = crc16(payload)
  return Uint8Array.from([0xbc, type, payload.length & 0xff, payload.length >> 8, crc & 0xff, crc >> 8, ...payload])
}

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8)
const bcd = (n: number) => ((Math.floor(n / 10) % 10) << 4) | (n % 10)
const unbcd = (b: number) => (b >> 4) * 10 + (b & 0x0f)

type Clock = ReturnType<typeof bandClock>
const point = (clock: Clock, day: string, minuteOfDay: number, value: number): Point => [Math.floor(clock.at(day, minuteOfDay) / 60_000), value]

// ---------- What it kept, from its packets ----------

/**
 * A day of heart rate: packet 0 says how many come; 1 has the day asked for in bytes 2–5 and nine values; the rest,
 * thirteen. One every 5 minutes from midnight; 0, not measured. A slot still to come may hold another day's (the band does
 * not clean them): readBand drops what is in the future.
 */
export function parseHeartRate(packets: Uint8Array[], day: string, clock: Clock): Point[] {
  const out: Point[] = []
  for (const p of packets) {
    const n = p[1]
    if (n === 0 || n === 0xff) continue
    const first = n === 1 ? 6 : 2
    const before = n === 1 ? 0 : 9 + (n - 2) * 13
    for (let i = first; i < 15; i++) {
      const slot = before + i - first
      if (p[i] && slot < 288) out.push(point(clock, day, slot * 5, p[i]))
    }
  }
  return out
}

/** A day of stress or HRV: a value every half an hour, 12 in packet 1 (from byte 3) and 13 in the next. */
export function parseHalfHours(packets: Uint8Array[], day: string, clock: Clock): Point[] {
  const out: Point[] = []
  for (const p of packets) {
    const n = p[1]
    if (n === 0 || n === 0xff) continue
    const first = n === 1 ? 3 : 2
    const before = n === 1 ? 0 : 12 + (n - 2) * 13
    for (let i = first; i < 15; i++) {
      const slot = before + i - first
      if (p[i] && slot < 48) out.push(point(clock, day, slot * 30, p[i]))
    }
  }
  return out
}

/** Steps: a packet per quarter of an hour with any, its date in digits (0x26 0x12 0x31) and which quarter of the day. */
export function parseSteps(packets: Uint8Array[], clock: Clock): Point[] {
  const out: Point[] = []
  for (const p of packets) {
    if (p[1] === 0xff || p[1] === 0xf0) continue
    const [y, m, d] = [2000 + unbcd(p[1]), unbcd(p[2]), unbcd(p[3])]
    const steps = u16(p, 9)
    if (m < 1 || m > 12 || d < 1 || d > 31 || p[4] > 95 || !steps) continue
    out.push(point(clock, `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, p[4] * 15, steps))
  }
  return out
}

/** Oxygen: for each day, how many days ago and the lowest and highest of each of its 24 hours. */
export function parseSpo2(payload: Uint8Array, clock: Clock): { mean: Point[]; low: Point[] } {
  const mean: Point[] = []
  const low: Point[] = []
  for (let i = 0; i < payload.length; i += 49) {
    const day = clock.daysAgo(payload[i])
    for (let h = 0; h < 24 && i + 2 + h * 2 < payload.length; h++) {
      const [a, b] = [payload[i + 1 + h * 2], payload[i + 2 + h * 2]]
      if (!a || !b) continue
      mean.push(point(clock, day, h * 60, (a + b) / 2))
      low.push(point(clock, day, h * 60, Math.min(a, b)))
    }
  }
  return { mean, low }
}

/** Skin temperature: for each day, how many days ago, a byte nobody knows and 48 half hours, in tenths over 20 °C. */
export function parseTemp(payload: Uint8Array, clock: Clock): Point[] {
  const out: Point[] = []
  for (let i = 0; i < payload.length; i += 50) {
    const day = clock.daysAgo(payload[i])
    for (let s = 0; s < 48 && i + 2 + s < payload.length; s++) {
      const v = payload[i + 2 + s]
      if (v) out.push(point(clock, day, s * 30, Number((v / 10 + 20).toFixed(1))))
    }
  }
  return out
}

const STAGE: Record<number, Stage> = { 2: 'light', 3: 'deep', 4: 'rem', 5: 'awake' }

/**
 * Nights: how many, and for each how many days ago the person woke up, how many bytes follow, the minute of the day it
 * began and the one it ended, and its stages with their minutes. One that begins later than it ends began the evening
 * before.
 */
export function parseSleep(payload: Uint8Array, clock: Clock): { start: number; end: number; stages: StageSpan[] }[] {
  const out: { start: number; end: number; stages: StageSpan[] }[] = []
  let i = 1
  for (let k = 0; k < payload[0] && i + 6 <= payload.length; k++) {
    const day = clock.daysAgo(payload[i])
    const next = i + 2 + payload[i + 1]
    const [from, to] = [u16(payload, i + 2), u16(payload, i + 4)]
    const stages: StageSpan[] = []
    for (let j = i + 6; j + 1 < Math.min(next, payload.length); j += 2) {
      if (payload[j + 1]) stages.push([payload[j + 1], STAGE[payload[j]] ?? 'asleep'])
    }
    if (from !== to) out.push({ start: clock.at(day, from > to ? from - 1440 : from), end: clock.at(day, to), stages })
    i = next
  }
  return out
}

/**
 * Alarms: the whole list every time (one left out is one deleted). Each: its length, the days (bit 0 Sunday … 6 Saturday)
 * with 0x80 when it is on, and the minute of the day. A name would follow, which a band without a screen never shows.
 */
export function alarmsPayload(alarms: BandAlarm[]): Uint8Array {
  const out = [0x02, alarms.length]
  for (const a of alarms) {
    const minute = a.hour * 60 + a.minute
    out.push(4, a.days.reduce((m, d) => m | (1 << ((d + 1) % 7)), a.on ? 0x80 : 0), minute & 0xff, minute >> 8)
  }
  return Uint8Array.from(out)
}

// ---------- The conversation ----------

const last = (g: Uint8Array[]) => g[g.length - 1]

function short(link: BandLink, bytes: number[], done?: (got: Uint8Array[]) => boolean, ms?: number): Promise<Uint8Array[]> {
  return link.ask(CHARS.write, packet(...bytes), {
    match: (b, c) => c === CHARS.notify && b[0] === bytes[0] && b.length === 16,
    refused: (b, c) => c === CHARS.notify && b[0] === (bytes[0] | 0x80) && !(bytes[0] & 0x80),
    done, ms,
  })
}

/** A long question; its answer joined, without the header. */
async function big(link: BandLink, type: number, bytes: Uint8Array): Promise<Uint8Array> {
  const size = (g: Uint8Array[]) => g.reduce((n, b) => n + b.length, 0)
  let started = false
  const got = await link.ask(CHARS.bigWrite, bytes, {
    // The first piece carries the header; the rest are whatever comes after it
    match: (b, c) => { if (c !== CHARS.bigNotify) return false; if (!started) started = b[0] === 0xbc && b[1] === type && b.length >= 6; return started },
    done: g => size(g) >= 6 + u16(g[0], 2),
    ms: 15_000,
  })
  const all = new Uint8Array(size(got))
  got.reduce((at, b) => { all.set(b, at); return at + b.length }, 0)
  return all.subarray(6, 6 + u16(all, 2))
}

/** One step that a band may not answer without spoiling the rest; one that is gone does. */
async function tryStep<T>(f: () => Promise<T>): Promise<T | null> {
  try { return await f() } catch (e) {
    if (e instanceof BandError && e.code !== 'disconnected') return null
    throw e
  }
}

const everything = (type: number) => Uint8Array.from([0xbc, type, 0x01, 0x00, 0xff, 0x00, 0xff])
const ON = 0x01, OFF = 0x00, READ = 0x01, WRITE = 0x02
/** The heart rate's own way of saying it. */
const HR_OFF = 0x02
const HR_EVERY = 5

/** The history by packets that say how many they are: until the last, or 0xff (nothing that day). */
const untilLast = (total: (g: Uint8Array[]) => number) => (g: Uint8Array[]) => last(g)[1] === 0xff || last(g)[1] === total(g) - 1

const BAND: What[] = ['sleep', 'hr', 'spo2', 'steps', 'stress', 'hrv']
const ALONE: Metric[] = ['hr', 'spo2', 'hrv', 'stress']

export const yawell: BandDriver = {
  id: 'yawell',
  app: 'QWatch Pro / QRing',
  models: [
    { name: /^H59(MAX)?_/, label: 'H59', reads: BAND, alarms: 10, finds: true, byItself: ALONE },
    // Sold as the same band. Those tried so far speak GloryFit's (gloryfit.ts): this one only if it has its channels and answers
    { name: /^H59 Ultra/i, label: 'H59 Ultra', reads: BAND, alarms: 10, finds: true, byItself: ALONE },
    // The rings: the same protocol; nobody has tried them with openHealth
    { name: /^(R09_|R05_[0-9A-F]{4}$|R10_[0-9A-F]{4}$)/, label: 'Colmi / Yawell', reads: [...BAND, 'temp'], alarms: 0, finds: true, byItself: [...ALONE, 'temp'] },
    { name: /^(R0[236]_|COLMI R(07|10|12)_|R11C?_[0-9A-F]{4}$|Y27_[0-9A-F]{4}$)/, label: 'Colmi / Yawell', reads: BAND, alarms: 0, finds: true, byItself: ALONE },
  ],
  notify: [CHARS.notify, CHARS.bigNotify],

  async answers(link) {
    for (let i = 0; i < 2; i++) {
      // It needs a moment after connecting, and says a few things on its own meanwhile
      await link.pause(1500)
      if (await tryStep(() => link.ask(CHARS.write, packet(CMD.battery), { match: (_, c) => c === CHARS.notify, ms: 3000 }))) return true
    }
    return false
  },

  async setup(link, ctx): Promise<BandInfo> {
    const t = new Date(bandClock(ctx).wall(ctx.now))
    await tryStep(() => short(link, [CMD.time, bcd(t.getUTCFullYear() % 100), bcd(t.getUTCMonth() + 1), bcd(t.getUTCDate()), bcd(t.getUTCHours()), bcd(t.getUTCMinutes()), bcd(t.getUTCSeconds())], undefined, 3000))
    await this.automatic!(link, ctx)
    const b = await tryStep(() => short(link, [CMD.battery], undefined, 3000))
    const fw = await link.read(CHARS.firmware).then(x => new TextDecoder().decode(x).replace(/\0+$/, '').trim() || null, () => null)
    return { battery: b ? Math.min(100, b[0][1]) : null, charging: b ? b[0][2] === 1 : false, firmware: fw }
  },

  /** Asked first, and told only when it is not so. */
  async automatic(link, { model, off }) {
    const unsaid: Metric[] = []
    const ask = (...bytes: number[]) => tryStep(() => short(link, bytes, undefined, 3000))
    const beat = off.includes('hr') ? HR_OFF : ON
    const hr = await ask(CMD.autoHeartRate, READ)
    if (!hr || hr[0][2] !== beat || (beat === ON && hr[0][3] !== HR_EVERY)) {
      if (!(await ask(CMD.autoHeartRate, WRITE, beat, beat === ON ? HR_EVERY : 0))) unsaid.push('hr')
    }
    // The thermometer's come after a 3
    for (const [what, ...cmd] of [['spo2', CMD.autoSpo2], ['stress', CMD.autoStress], ['hrv', CMD.autoHrv], ['temp', CMD.autoTemp, 0x03]] as [Metric, ...number[]][]) {
      if (!model.reads.includes(what)) continue
      const on = off.includes(what) ? OFF : ON
      const p = await ask(...cmd, READ)
      if ((!p || p[0][cmd.length + 1] !== on) && !(await ask(...cmd, WRITE, on))) unsaid.push(what)
    }
    return unsaid
  },

  async *sync(link, ctx): AsyncGenerator<BandData> {
    const clock = bandClock(ctx)
    const reads = (w: What) => ctx.model.reads.includes(w)
    const curve = (metric: Metric, points: Point[]): BandData => ({ kind: 'curve', metric, points })

    if (reads('sleep')) {
      const p = await tryStep(() => big(link, BIG.sleep, everything(BIG.sleep)))
      if (p) {
        yield { kind: 'sleep', sleeps: p.length < 2 ? [] : parseSleep(p, clock) }
        yield { kind: 'read', what: 'sleep' }
      }
    }
    if (reads('hr')) {
      let ok = true
      for (const n of daysToRead(ctx.since('hr'), ctx, 7)) {
        const day = clock.daysAgo(n)
        // The day it is asked for goes as if its local time were UTC: midnight, or this moment for today
        const at = Math.floor((n ? Date.parse(day + 'T00:00:00Z') : clock.wall(ctx.now)) / 1000)
        const total = (g: Uint8Array[]) => (g.find(b => b[1] === 0)?.[2] ?? 0)
        const p = await tryStep(() => short(link, [CMD.heartRate, at & 0xff, (at >>> 8) & 0xff, (at >>> 16) & 0xff, (at >>> 24) & 0xff], untilLast(total)))
        if (!p) { ok = false; break }
        yield curve('hr', parseHeartRate(p, day, clock))
      }
      if (ok) yield { kind: 'read', what: 'hr' }
    }
    if (reads('spo2')) {
      const p = await tryStep(() => big(link, BIG.spo2, everything(BIG.spo2)))
      if (p) {
        const { mean, low } = parseSpo2(p, clock)
        yield curve('spo2', mean)
        yield curve('spo2_low', low)
        yield { kind: 'read', what: 'spo2' }
        yield { kind: 'read', what: 'spo2_low' }
      }
    }
    if (reads('steps')) {
      let ok = true
      for (const n of daysToRead(ctx.since('steps'), ctx, 7)) {
        const p = await tryStep(() => short(link, [CMD.activity, n, 0x0f, 0x00, 0x5f, 0x01], g => last(g)[1] === 0xff || (last(g)[1] !== 0xf0 && last(g)[5] === last(g)[6] - 1)))
        if (!p) { ok = false; break }
        yield curve('steps', parseSteps(p, clock))
      }
      if (ok) yield { kind: 'read', what: 'steps' }
    }
    // Half an hour each, 48 a day: packets 1 to 4
    const halfHours = (g: Uint8Array[]) => last(g)[1] === 0xff || last(g)[1] === 4
    if (reads('stress')) {
      // Only today's: it has no way to ask for another day
      const p = await tryStep(() => short(link, [CMD.stress], halfHours))
      if (p) {
        yield curve('stress', parseHalfHours(p, clock.today, clock))
        yield { kind: 'read', what: 'stress' }
      }
    }
    if (reads('temp')) {
      const p = await tryStep(() => big(link, BIG.temp, Uint8Array.from([0xbc, BIG.temp, 0x01, 0x00, 0x3e, 0x81, 0x02])))
      if (p) {
        yield curve('temp', parseTemp(p, clock))
        yield { kind: 'read', what: 'temp' }
      }
    }
    // The last: an old firmware says nothing at all to it
    if (reads('hrv')) {
      let ok = true
      for (const n of daysToRead(ctx.since('hrv'), ctx, 6)) {
        const p = await tryStep(() => short(link, [CMD.hrv, n, 0, 0, 0], halfHours, 5000))
        if (!p) { ok = false; break }
        yield curve('hrv', parseHalfHours(p, clock.daysAgo(n), clock))
      }
      if (ok) yield { kind: 'read', what: 'hrv' }
    }
  },

  async setAlarms(link, alarms) {
    await big(link, BIG.alarms, bigPacket(BIG.alarms, alarmsPayload(alarms.filter(a => a.days.length).slice(0, 10))))
  },

  /** Its own "find me" (the rings light up) and three short buzzes, as a message would (the band vibrates). */
  async find(link) {
    await link.write(CHARS.write, packet(CMD.find, 0x55, 0xaa))
    for (let i = 0; i < 3; i++) {
      await link.pause(1000)
      await link.write(CHARS.write, buzz())
    }
  },
}

/** One short buzz on the H59: a message of type 1, in one piece. The firmware buzzes once for each. */
export const buzz = () => packet(CMD.message, 0x01, 1, 1, ...new TextEncoder().encode('openHealth'))
