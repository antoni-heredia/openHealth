// The GloryFit family: the H59 Ultra (sold as LIGE's H59, with the GloryFit app). Ported from Gadgetbridge (Copyright (C)
// 2025-2026 José Rebelo and others, AGPL-3.0-or-later: service/devices/gloryfit) and its pull request #7666, the H59
// Ultra's, by MPJ31.
//
// A question and its answers begin with the same byte. Most goes on 33f1/33f2; the stages of a night come on 34f2. What
// the band kept comes whole, a notification for each stretch, until one that says it is over: there is no asking for a
// day. Dates are year (two bytes, the high one first), month and day. Tried with an H59 Ultra (firmware RB396L73AV001150).

import type { Point } from '../curves.ts'
import type { Stage, StageSpan } from '../sleep.ts'
import { bandClock, type BandAlarm, type BandData, type BandDriver, type BandInfo } from './driver.ts'
import { BandError, type BandLink, type Question } from './link.ts'

const uuid = (short: string) => `0000${short}-0000-1000-8000-00805f9b34fb`
export const GLORY = { write: uuid('33f1'), notify: uuid('33f2'), dataWrite: uuid('34f1'), dataNotify: uuid('34f2') }

export const SAY = { version: 0xa1, battery: 0xa2, time: 0xa3, steps: 0xb2, heartRate: 0xf7, spo2: 0x34, sleep: 0x31, stages: 0x32, vibrate: 0xab }
const FETCH = 0xfa, END = 0xfd

type Clock = ReturnType<typeof bandClock>
const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1]

/** The date in [b] from [i], YYYY-MM-DD; null when it is none. */
function dateAt(b: Uint8Array, i: number): string | null {
  const [y, m, d] = [u16(b, i), b[i + 2], b[i + 3]]
  if (y < 2020 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

// ---------- What it kept, from its packets ----------

/** Steps: b2, the date, the hour and how many in it; then what was run and walked, which is not kept. */
export function parseHours(packets: Uint8Array[], clock: Clock): Point[] {
  const out: Point[] = []
  for (const b of packets) {
    const day = b.length >= 8 ? dateAt(b, 1) : null
    if (!day || b[5] > 23) continue
    const steps = u16(b, 6)
    if (steps) out.push([Math.floor(clock.at(day, b[5] * 60) / 60_000), steps])
  }
  return out
}

/**
 * Heart rate (f7, date, hour) and oxygen (34 fa, date, hour, minute): the values of two hours, one every ten minutes, and
 * the last one is that hour's. 0 and ff, not measured: the two hours in course come too, with what is still to be as ff. [at]: where the date begins; [minutes]: whether a minute follows.
 */
export function parseTens(packets: Uint8Array[], at: number, minutes: boolean, clock: Clock): Point[] {
  const out: Point[] = []
  for (const b of packets) {
    const first = at + (minutes ? 6 : 5)
    const day = b.length > first ? dateAt(b, at) : null
    if (!day || b[at + 4] > 24) continue
    const last = b[at + 4] * 60 + (minutes ? b[at + 5] : 0)
    for (let i = first; i < b.length; i++) {
      if (b[i] && b[i] !== 0xff) out.push([Math.floor(clock.at(day, last - 10 * (b.length - 1 - i)) / 60_000), b[i]])
    }
  }
  return out
}

const STAGE: Record<number, Stage> = { 1: 'deep', 2: 'light', 3: 'awake', 4: 'rem' }
/** Further apart than this, two stretches are two sleeps: a night and a nap. */
const APART = 60

/**
 * Nights: 31 01, the date the person woke up and how many stages; then 32 and six bytes for each: the hour and minute it
 * began, which one, a byte nobody knows and its minutes. An hour later than the one that follows is the evening before.
 */
export function parseNights(packets: Uint8Array[], clock: Clock): { start: number; end: number; stages: StageSpan[] }[] {
  const nights: { day: string; stages: [at: number, stage: Stage, minutes: number][] }[] = []
  let night: (typeof nights)[number] | null = null
  for (const b of packets) {
    if (b[0] === SAY.sleep && b[1] === 1 && b.length >= 6) {
      const day = dateAt(b, 2)
      night = day ? { day, stages: [] } : null
      if (night) nights.push(night)
    } else if (b[0] === SAY.stages && night) {
      for (let i = 1; i + 6 <= b.length; i += 6) {
        const minutes = u16(b, i + 4)
        if (b[i] < 24 && b[i + 1] < 60 && minutes) night.stages.push([b[i] * 60 + b[i + 1], STAGE[b[i + 2]] ?? 'asleep', minutes])
      }
    }
  }
  const out: { start: number; end: number; stages: StageSpan[] }[] = []
  for (const { day, stages } of nights) {
    if (!stages.length) continue
    // One after the other; past midnight, the clock begins again
    let days = 0
    const all = stages.map(([at, stage, minutes], i) => {
      if (i && at < stages[i - 1][0]) days++
      return { from: at + days * 1440, stage, minutes }
    })
    const last = all[all.length - 1]
    // It ends on its date: what passes midnight began the day before
    const before = Math.floor((last.from + last.minutes - 1) / 1440) * 1440
    let sleep: { from: number; to: number; stages: StageSpan[] } | null = null
    const done = () => { if (sleep) out.push({ start: clock.at(day, sleep.from - before), end: clock.at(day, sleep.to - before), stages: sleep.stages }) }
    all.forEach((s, i) => {
      const next = all[i + 1]
      const minutes = next ? Math.min(s.minutes, next.from - s.from) : s.minutes
      if (!minutes) return
      if (sleep && s.from - sleep.to > APART) { done(); sleep = null }
      sleep ??= { from: s.from, to: s.from, stages: [] }
      if (s.from > sleep.to) sleep.stages.push([s.from - sleep.to, 'awake'])
      sleep.stages.push([minutes, s.stage])
      sleep.to = s.from + minutes
    })
    done()
  }
  return out
}

/** One of its three alarms ([slot] from 1): the days (bit 0 Sunday … 6 Saturday), the hour and how it vibrates; off, zeros. */
export function alarmBytes(slot: number, a: BandAlarm | undefined): Uint8Array {
  if (!a) return Uint8Array.of(SAY.vibrate, 0, 0, 0, 0, 0, 0, 0, slot)
  const days = a.days.reduce((m, d) => m | (1 << ((d + 1) % 7)), 0)
  return Uint8Array.of(SAY.vibrate, days, a.hour, a.minute, ...(a.on ? [2, 10, 2] : [0, 0, 0]), 0, slot)
}

// ---------- The conversation ----------

const say = (link: BandLink, bytes: number[], q: Partial<Question> = {}) => link.ask(GLORY.write, Uint8Array.from(bytes), {
  match: (b, c) => c === GLORY.notify && b[0] === bytes[0], ms: 3000, ...q,
})

/** One step that a band may not answer without spoiling the rest; one that is gone does. */
async function tryStep(f: () => Promise<Uint8Array[]>): Promise<Uint8Array | null> {
  try { return (await f())[0] } catch (e) {
    if (e instanceof BandError && e.code !== 'disconnected') return null
    throw e
  }
}

/** All it kept of something. What came before it went silent, or away, is given too: it might not say it twice. */
async function fetch(link: BandLink, bytes: number[], q: Pick<Question, 'match' | 'done'>): Promise<{ got: Uint8Array[]; whole: boolean; error: BandError | null }> {
  try { return { got: await say(link, bytes, { ...q, ms: 8000 }), whole: true, error: null } } catch (e) {
    if (!(e instanceof BandError)) throw e
    return { got: e.got, whole: false, error: e.code === 'disconnected' ? e : null }
  }
}
const last = (g: Uint8Array[]) => g[g.length - 1]

export const gloryfit: BandDriver = {
  id: 'gloryfit',
  app: 'GloryFit',
  models: [{ name: /^H59 Ultra/i, label: 'H59 Ultra', reads: ['sleep', 'hr', 'spo2', 'steps'], alarms: 3, finds: true }],
  notify: [GLORY.notify, GLORY.dataNotify],
  // It gives two hours at a time, maybe once they are over, and a night when it thinks it has ended
  late: 24 * 3600_000,

  async answers(link) {
    for (let i = 0; i < 2; i++) {
      await link.pause(700)
      if (await tryStep(() => say(link, [SAY.battery], { match: (_, c) => c === GLORY.notify || c === GLORY.dataNotify }))) return true
    }
    return false
  },

  async setup(link, ctx): Promise<BandInfo> {
    const version = await tryStep(() => say(link, [SAY.version]))
    const b = await tryStep(() => say(link, [SAY.battery], { match: (b, c) => c === GLORY.notify && b[0] === SAY.battery && b.length > 1 }))
    const t = new Date(bandClock(ctx).wall(ctx.now))
    const y = t.getUTCFullYear()
    await tryStep(() => say(link, [SAY.time, y >> 8, y & 0xff, t.getUTCMonth() + 1, t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds()]))
    // What it measures by itself: heart rate, and oxygen every ten minutes, all day
    const set = (bytes: number[]) => tryStep(() => say(link, bytes, { match: (b, c) => c === GLORY.notify && b[0] === bytes[0] && b[1] === bytes[1], ms: 1500 }))
    await set([SAY.heartRate, 0x01])
    await set([SAY.spo2, 0x03, 0x01, 0, 10])
    await set([SAY.spo2, 0x04, 0x00, 6, 0, 22, 0])
    return {
      battery: b ? Math.min(100, b[1]) : null, charging: b?.[2] === 1,
      firmware: version ? new TextDecoder().decode(version.subarray(1)).replace(/\0+$/, '').trim() || null : null,
    }
  },

  async *sync(link, ctx): AsyncGenerator<BandData> {
    const clock = bandClock(ctx)
    const nights = await fetch(link, [SAY.sleep, 0x01], {
      match: (b, c) => (c === GLORY.notify && b[0] === SAY.sleep) || (c === GLORY.dataNotify && b[0] === SAY.stages),
      done: g => last(g)[0] === SAY.sleep && last(g)[1] === 0x02,
    })
    yield { kind: 'sleep', sleeps: parseNights(nights.got, clock) }
    if (nights.error) throw nights.error
    if (nights.whole) yield { kind: 'read', what: 'sleep' }

    // The third byte of oxygen's is the second of the others': the high one of the year, or the end
    for (const [metric, cmd, at] of [['hr', SAY.heartRate, 1], ['spo2', SAY.spo2, 2], ['steps', SAY.steps, 1]] as const) {
      const r = await fetch(link, [cmd, FETCH], {
        match: (b, c) => c === GLORY.notify && b[0] === cmd && (at === 1 || b[1] === FETCH) && (b[at] === 0x07 || b[at] === END),
        done: g => last(g)[at] === END,
      })
      const points = metric === 'steps' ? parseHours(r.got, clock) : parseTens(r.got, at, metric === 'spo2', clock)
      yield { kind: 'curve', metric, points: points.sort((a, b) => a[0] - b[0]) }
      if (r.error) throw r.error
      if (r.whole) yield { kind: 'read', what: metric }
    }
  },

  /** Its three, one by one: those not used, off. It does not say whether it took them. */
  async setAlarms(link, alarms) {
    const list = alarms.filter(a => a.days.length)
    for (let i = 0; i < 3; i++) {
      await link.write(GLORY.write, alarmBytes(i + 1, list[i]))
      await link.pause(200)
    }
  },

  /** Three buzzes. */
  async find(link) { await link.write(GLORY.write, Uint8Array.of(SAY.vibrate, 0, 0, 0, 1, 3, 7, 1)) },
}
