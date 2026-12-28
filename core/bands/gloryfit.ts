// The GloryFit family: the H59 Ultra (sold as LIGE's H59, with the GloryFit app). Ported from Gadgetbridge (Copyright (C)
// 2025-2026 José Rebelo and others, AGPL-3.0-or-later: service/devices/gloryfit) and its pull request #7666, the H59
// Ultra's, by MPJ31.
//
// A question and its answers begin with the same byte. Most goes on 33f1/33f2; the stages of a night come on 34f2. What
// the band kept comes whole, a notification for each stretch, until one that says it is over: there is no asking for a
// day. Dates are year (two bytes, the high one first), month and day. Tried with an H59 Ultra (firmware RB396L73AV001150).
//
// Heart rate variability, stress, blood pressure, measuring there and then, and the list of what each band can do are not in Gadgetbridge:
// which bytes those are was found by looking at what its maker's app sends and expects (NOTICE.md).

import type { Metric, Point } from '../curves.ts'
import type { Stage, StageSpan } from '../sleep.ts'
import { bandClock, type BandAlarm, type BandData, type BandDriver, type BandInfo, type BandWarnings } from './driver.ts'
import { BandError, type BandLink, type Question } from './link.ts'

const uuid = (short: string) => `0000${short}-0000-1000-8000-00805f9b34fb`
export const GLORY = { write: uuid('33f1'), notify: uuid('33f2'), dataWrite: uuid('34f1'), dataNotify: uuid('34f2') }

export const SAY = { version: 0xa1, battery: 0xa2, time: 0xa3, steps: 0xb2, heartRate: 0xf7, spo2: 0x34, sleep: 0x31, stages: 0x32, vibrate: 0xab, person: 0xa9, pulse: 0xe5, stress: 0x44, hrv: 0x5c, pressure: 0xc7, pressures: 0xc8, still: 0xd3 }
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

/**
 * Steps: b2, the date, the hour and how many in it. Then what was run and what was walked, five bytes each: the minute of the
 * hour it began and the one it ended, how many minutes in all, and its steps.
 */
export function parseHours(packets: Uint8Array[], clock: Clock): { steps: Point[]; run: Point[]; walk: Point[] } {
  const out = { steps: [] as Point[], run: [] as Point[], walk: [] as Point[] }
  for (const b of packets) {
    const day = b.length >= 8 ? dateAt(b, 1) : null
    if (!day || b[5] > 23) continue
    const minute = Math.floor(clock.at(day, b[5] * 60) / 60_000)
    const put = (to: Point[], n: number) => { if (n) to.push([minute, n]) }
    put(out.steps, u16(b, 6))
    if (b.length < 18) continue
    if (b[10] <= 60) put(out.run, b[10])
    if (b[15] <= 60) put(out.walk, b[15])
  }
  return out
}

type Slotted = 'hr' | 'spo2' | 'stress' | 'hrv'
/**
 * What it kept of each, in stretches of an hour or two: how it is asked for, where the date begins in the answer (the hour
 * follows it) and the values, how many bytes each takes, which of them it is, and how many come before the one of that hour.
 * Stress comes between the mood (0 to 2) and the tiredness, which are not kept.
 */
const SLOTS: Record<Slotted, { ask: number[]; date: number; from: number; size: number; value: (b: Uint8Array, i: number) => number; before: number }> = {
  hr: { ask: [SAY.heartRate, FETCH], date: 1, from: 6, size: 1, value: (b, i) => b[i], before: 11 },
  spo2: { ask: [SAY.spo2, FETCH], date: 2, from: 8, size: 1, value: (b, i) => b[i], before: 11 },
  stress: { ask: [SAY.stress, FETCH], date: 2, from: 8, size: 3, value: (b, i) => b[i + 1], before: 11 },
  hrv: { ask: [SAY.hrv, 0xea], date: 2, from: 8, size: 2, value: u16, before: 5 },
}

/**
 * The values of [metric], one every [step] minutes up to the hour of its packet; midnight's are the evening before. All
 * ones, or 0, not measured: the stretch in course comes too, with what is still to be as ff.
 */
export function parseSlots(metric: Slotted, packets: Uint8Array[], clock: Clock, step = 10): Point[] {
  const { date, from, size, value, before } = SLOTS[metric]
  const none = size === 2 ? 0xffff : 0xff
  const out: Point[] = []
  for (const b of packets) {
    const day = b.length > from ? dateAt(b, date) : null
    const hour = b[date + 4]
    if (!day || hour > 24) continue
    for (let i = 0; from + (i + 1) * size <= b.length; i++) {
      const v = value(b, from + i * size)
      if (v && v !== none) out.push([Math.floor(clock.at(day, hour * 60 - step * (before - i)) / 60_000), v])
    }
  }
  return out
}

/** A blood pressure somebody could have; the band says 0, or ff, when it has none. */
const isPressure = (sys: number, dia: number) => sys >= 60 && sys <= 250 && dia >= 30 && dia <= 160 && dia < sys

/** Blood pressures: c8, the date, the hour, the minute and the two numbers. */
export function parsePressures(packets: Uint8Array[], clock: Clock): { sys: Point[]; dia: Point[] } {
  const out = { sys: [] as Point[], dia: [] as Point[] }
  for (const b of packets) {
    const day = b.length >= 9 ? dateAt(b, 1) : null
    if (!day || b[5] > 23 || b[6] > 59 || !isPressure(b[7], b[8])) continue
    const minute = Math.floor(clock.at(day, b[5] * 60 + b[6]) / 60_000)
    out.sys.push([minute, b[7]]); out.dia.push([minute, b[8]])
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

/**
 * Who wears it: its maker's app says it on every connection, before turning the heart rate on, and so does Gadgetbridge. It is
 * nobody in particular (170 cm, 70 kg, 40 years old): nothing worked out from it is read. The rest, off: lighting up on
 * raising the wrist, and warning of a high (ff) or low (0) heart rate, unless the person wants it (saying).
 */
export const NOBODY = Uint8Array.of(SAY.person, 0, 170, 0, 70, 5, 0, 0, 8000 >> 8, 8000 & 0xff, 0, 0xff, 0, 40, 1, 0, 2, 1, 0)

/** Nobody, with the heart rates to warn of. */
export function saying(w?: BandWarnings): Uint8Array {
  const b = Uint8Array.from(NOBODY)
  if (w?.high.on) b[11] = w.high.bpm
  if (w?.low.on) b[18] = w.low.bpm
  return b
}

/** Not having moved: whether, every how many minutes, how it vibrates, and from and until what time. The last, not at midday: no. */
export const stillBytes = ({ on, every, from, to }: BandWarnings['still']): Uint8Array =>
  Uint8Array.of(SAY.still, on ? 1 : 0, every, 2, 3, 1, 0, Math.floor(from / 60), from % 60, Math.floor(to / 60), to % 60, 0)

type Asked = Slotted | 'bp_sys'
/**
 * How each is measured there and then: what starts it, what stops it and the seconds it takes (blood pressure, those its
 * maker's app gives it). An H59 Ultra says nothing until it is over, by itself (variability, when stopped); stopped too early,
 * that it has none.
 */
const NOW: Record<Asked, { start: number[]; stop: number[]; seconds: number }> = {
  hr: { start: [SAY.pulse, 0x11], stop: [SAY.pulse, 0], seconds: 65 },
  spo2: { start: [SAY.spo2, 0x11], stop: [SAY.spo2, 0], seconds: 60 },
  hrv: { start: [SAY.hrv, 0x10], stop: [SAY.hrv, 0x11], seconds: 65 },
  stress: { start: [SAY.stress, 0x11, 1], stop: [SAY.stress, 0, 0xff, 0xff, 0xff, 0xf1], seconds: 60 },
  bp_sys: { start: [SAY.pressure, 0x11], stop: [SAY.pressure, 0], seconds: 120 },
}
const LIMITS: Record<Slotted, [least: number, most: number]> = { hr: [30, 220], spo2: [70, 100], hrv: [1, 300], stress: [1, 100] }

/**
 * What it says while it measures [metric]: the value, when there is a good one, and whether it is over; null, that is
 * something else. After what it was asked with, the second byte is the one that started it or the one that stops it; then 0
 * when it is a good one, and the value (variability's in two bytes; stress between the mood and the tiredness, and the 0 last;
 * blood pressure's two numbers).
 */
export function parseNow(metric: Asked, b: Uint8Array): { value: number | null; dia?: number; over: boolean } | null {
  if (metric === 'bp_sys') {
    if (b[0] !== SAY.pressure || ![0x11, 0, END, 0xff].includes(b[1])) return null
    // fd and ff: it ended, with nothing to say
    const good = b[1] <= 0x11 && b.length >= 5 && b[2] === 0 && isPressure(b[3], b[4])
    return { value: good ? b[3] : null, ...(good ? { dia: b[4] } : {}), over: b[1] !== 0x11 }
  }
  const { start, stop } = NOW[metric]
  if (b[0] !== start[0] || (b[1] !== start[1] && b[1] !== stop[1])) return null
  const over = b[1] === stop[1]
  // Stress gives up with f2 to f5: too long, not on the wrist, moving
  if (metric === 'stress' && !over) return { value: null, over: b[2] >= 0xf2 && b[2] <= 0xf5 }
  const good = metric === 'stress' ? b.length >= 6 && b[5] === 0 : b.length >= (metric === 'hrv' ? 5 : 4) && b[2] === 0
  const value = metric === 'hrv' ? u16(b, 3) : b[3]
  const [least, most] = LIMITS[metric]
  return { value: good && value >= least && value <= most ? value : null, over }
}

/** What a band says it can do: thirteen lists of 24 bits, the first seven read from 33f1 and the rest from 34f1, each backwards. */
export function abilities(low: Uint8Array, high: Uint8Array) {
  const has = (list: number, bit: number) => {
    const [b, end] = list < 8 ? [low, 20 - 3 * (list - 1)] : [high, 20 - 3 * (list - 8)]
    if (b.length < 20) return false
    return (((b[end - 3] ?? 0) << 16 | b[end - 2] << 8 | b[end - 1]) & bit) !== 0
  }
  return {
    stress: has(6, 0x20), hrv: has(11, 0x20), pressure: has(1, 0x100000),
    /** Heart rate, oxygen and variability every five minutes instead of ten. */
    fives: has(8, 0x200),
    /** Its heart rate through the day is told how often. */
    pulseEvery: has(11, 0x800000),
  }
}
type Abilities = ReturnType<typeof abilities>
/** Of a band that does not hand its lists over, what an H59 Ultra does. */
const UNKNOWN: Abilities = { stress: true, hrv: true, pressure: true, fives: false, pulseEvery: false }
const known = new WeakMap<BandLink, Abilities>()

// ---------- The conversation ----------

/** What is long may come on either. */
const anyOf = (c: string) => c === GLORY.notify || c === GLORY.dataNotify
const say = (link: BandLink, bytes: number[], q: Partial<Question> = {}) => link.ask(GLORY.write, Uint8Array.from(bytes), {
  match: (b, c) => c === GLORY.notify && b[0] === bytes[0], ms: 3000, ...q,
})

/** Read once in each connection. */
async function can(link: BandLink): Promise<Abilities> {
  let a = known.get(link)
  if (!a) {
    try { a = abilities(await link.read(GLORY.write), await link.read(GLORY.dataWrite)) } catch (e) {
      if (e instanceof BandError) throw e
      a = UNKNOWN
    }
    known.set(link, a)
  }
  return a
}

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
  models: [{
    name: /^H59 Ultra/i, label: 'H59 Ultra', reads: ['sleep', 'hr', 'spo2', 'hrv', 'stress', 'steps', 'walk_min', 'run_min', 'bp_sys', 'bp_dia'], alarms: 3, finds: true,
    measures: { hr: NOW.hr.seconds, spo2: NOW.spo2.seconds, hrv: NOW.hrv.seconds, stress: NOW.stress.seconds, bp_sys: NOW.bp_sys.seconds },
    byItself: ['hr', 'spo2', 'hrv', 'stress'], warns: ['still', 'high', 'low'],
  }],
  notify: [GLORY.notify, GLORY.dataNotify],
  // It gives two hours at a time, maybe once they are over, and a night when it thinks it has ended
  late: 24 * 3600_000,

  async answers(link) {
    for (let i = 0; i < 2; i++) {
      await link.pause(700)
      if (await tryStep(() => say(link, [SAY.battery], { match: (_, c) => anyOf(c) }))) return true
    }
    return false
  },

  async setup(link, ctx): Promise<BandInfo> {
    const version = await tryStep(() => say(link, [SAY.version]))
    const b = await tryStep(() => say(link, [SAY.battery], { match: (b, c) => c === GLORY.notify && b[0] === SAY.battery && b.length > 1 }))
    const t = new Date(bandClock(ctx).wall(ctx.now))
    const y = t.getUTCFullYear()
    await tryStep(() => say(link, [SAY.time, y >> 8, y & 0xff, t.getUTCMonth() + 1, t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds()]))
    await tryStep(() => say(link, [...saying(ctx.warnings)], { ms: 1500 }))
    await this.automatic!(link, ctx)
    return {
      battery: b ? Math.min(100, b[1]) : null, charging: b?.[2] === 1,
      firmware: version ? new TextDecoder().decode(version.subarray(1)).replace(/\0+$/, '').trim() || null : null,
    }
  },

  /** Heart rate, and the rest every ten minutes, all day (the 0 of each second order: not only between those hours). */
  async automatic(link, { off }) {
    const unsaid = new Set<Metric>()
    const set = async (metric: Metric, ...bytes: number[]) => {
      if (!(await tryStep(() => say(link, bytes, { match: (b, c) => anyOf(c) && b[0] === bytes[0] && b[1] === bytes[1], ms: 1500 })))) unsaid.add(metric)
    }
    const does = await can(link)
    const on = (m: Metric) => (off.includes(m) ? 0 : 1)
    await set('hr', SAY.heartRate, on('hr') ? 0x01 : 0x02)
    if (does.pulseEvery) { await set('hr', SAY.heartRate, 0x09, on('hr'), 0, 10); await set('hr', SAY.heartRate, 0x0f, 0, 6, 0, 22, 0) }
    await set('spo2', SAY.spo2, 0x03, on('spo2'), 0, 10)
    await set('spo2', SAY.spo2, 0x04, 0, 6, 0, 22, 0)
    if (does.stress) { await set('stress', SAY.stress, 0x03, on('stress'), 0, 10); await set('stress', SAY.stress, 0x04, 0, 6, 0, 22, 0) }
    if (does.hrv) { await set('hrv', SAY.hrv, 0x13, on('hrv'), 0, 10); await set('hrv', SAY.hrv, 0x14, 0, 6, 0, 22, 0) }
    return [...unsaid]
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

    const does = await can(link)
    // Where the date would be: the high byte of the year, or the end
    const all = async (ask: number[], date: number) => fetch(link, ask, {
      match: (b, c) => anyOf(c) && ask.slice(0, date).every((x, i) => b[i] === x) && (b[date] === 0x07 || b[date] === END),
      done: g => last(g)[date] === END,
    })
    const inOrder = (points: Point[]) => points.sort((a, b) => a[0] - b[0])
    for (const metric of ['hr', 'spo2', 'hrv', 'stress'] as const) {
      if ((metric === 'hrv' && !does.hrv) || (metric === 'stress' && !does.stress)) continue
      const r = await all(SLOTS[metric].ask, SLOTS[metric].date)
      yield { kind: 'curve', metric, points: inOrder(parseSlots(metric, r.got, clock, does.fives && metric !== 'stress' ? 5 : 10)) }
      if (r.error) throw r.error
      if (r.whole) yield { kind: 'read', what: metric }
    }
    const s = await all([SAY.steps, FETCH], 1)
    const { steps, walk, run } = parseHours(s.got, clock)
    const hours = [['steps', steps], ['walk_min', walk], ['run_min', run]] as const
    for (const [metric, points] of hours) yield { kind: 'curve', metric, points: inOrder(points) }
    if (s.error) throw s.error
    if (s.whole) for (const [what] of hours) yield { kind: 'read', what }
    if (!does.pressure) return
    const r = await all([SAY.pressures, FETCH], 1)
    const { sys, dia } = parsePressures(r.got, clock)
    yield { kind: 'curve', metric: 'bp_sys', points: sys }
    yield { kind: 'curve', metric: 'bp_dia', points: dia }
    if (r.error) throw r.error
    if (r.whole) { yield { kind: 'read', what: 'bp_sys' }; yield { kind: 'read', what: 'bp_dia' } }
  },

  /** Its three, one by one: those not used, off. It does not say whether it took them. */
  async setAlarms(link, alarms) {
    const list = alarms.filter(a => a.days.length)
    for (let i = 0; i < 3; i++) {
      await link.write(GLORY.write, alarmBytes(i + 1, list[i]))
      await link.pause(200)
    }
  },

  async setWarnings(link, warnings) {
    await say(link, [...saying(warnings)])
    await say(link, [...stillBytes(warnings.still)])
  },

  /** Three buzzes. */
  async find(link) { await link.write(GLORY.write, Uint8Array.of(SAY.vibrate, 0, 0, 0, 1, 3, 7, 1)) },

  async measure(link, metric, heard, stop, off = []) {
    if (!(metric in NOW)) return
    const how = NOW[metric as Asked]
    // Blood pressure is never taken by itself: what is said of it is of this one
    let begun = metric === 'bp_sys', over = false
    const answer = (b: Uint8Array, c: string) => {
      const now = anyOf(c) ? parseNow(metric as Asked, b) : null
      if (!now) return false
      // One it was taking by itself ends when this one is asked for
      if (!now.over) begun = true; else if (!begun) return false
      over = now.over
      if (now.value !== null) heard(now.value, now.dia)
      return true
    }
    // While it measures the heart rate of the whole day, it does not listen to this
    if (metric === 'hr') await tryStep(() => say(link, [SAY.heartRate, 2], { ms: 1500 }))
    if (!stop.aborted) {
      try { await say(link, how.start, { match: answer, done: () => over, ms: how.seconds * 1000, stop }) } catch (e) {
        if (!(e instanceof BandError) || e.code === 'disconnected') throw e
      }
      // What it had by then comes in the answer to this
      if (!over) await tryStep(() => say(link, how.stop, { match: answer, done: () => over, ms: 4000 }))
    }
    if (metric === 'hr' && !off.includes('hr')) await tryStep(() => say(link, [SAY.heartRate, 1], { ms: 1500 }))
  },
}
