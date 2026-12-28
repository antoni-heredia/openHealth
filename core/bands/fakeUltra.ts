// An H59 Ultra made of code (GloryFit's way of talking), for the tests and for trying the screens: core/bands/fake.ts is
// the other one, and its days are used here too. Not part of the app.

import { sampleDay, type FakeDay, type FakeOptions } from './fake.ts'
import { GLORY, SAY } from './gloryfit.ts'
import type { Radio } from './link.ts'

const DAY = 86400_000
const hi = (n: number) => (n >> 8) & 0xff

interface UltraOptions extends Pick<FakeOptions, 'now' | 'silent' | 'battery' | 'days'> {
  /** How long it takes to measure something there and then, in ms; stopped before half of it, it has nothing. */
  takes?: number
  /** Left on the table: it measures nothing. */
  off?: boolean
}

export class FakeUltra implements Radio {
  readonly name = 'H59 Ultra(ID-8D3F)'
  readonly channels = [{ uuid: '000055ff-0000-1000-8000-00805f9b34fb', chars: [GLORY.write, GLORY.notify] }, { uuid: '000056ff-0000-1000-8000-00805f9b34fb', chars: [GLORY.dataWrite, GLORY.dataNotify] }]
  /** Its three alarms, as it was told: nine bytes each, by slot. */
  alarms: number[][] = []
  buzzes = 0
  heartRate = false
  /** Minutes between two of oxygen, stress and variability, by what they are asked with; 0, off. */
  every = new Map<number, number>()
  /** What it was told to warn of: the heart rates (255 and 0, none) and not having moved, as it came. */
  warns = { high: 255, low: 0, still: [] as number[] }
  asked: number[] = []
  /** What it is measuring there and then. */
  measuring = 0
  private end: (good?: boolean) => void = () => {}
  private ahead = -400 * DAY
  private o: UltraOptions
  private tell: (char: string, bytes: Uint8Array) => void = () => {}

  /** [days]: any, one just out of its box, with nothing kept. */
  constructor(o: UltraOptions) { this.o = o }

  listen(f: (char: string, bytes: Uint8Array) => void) { this.tell = f }
  wall = () => this.o.now() + this.ahead
  /** Something it says without being asked. */
  push = (bytes: Uint8Array) => this.tell(GLORY.notify, bytes)

  /** What it can do, a bit for each thing: blood pressure and stress among the first ones; variability among the others, after the size of its packets. */
  async read(char: string): Promise<Uint8Array> {
    if (char !== GLORY.write && char !== GLORY.dataWrite) throw new Error('no such characteristic')
    const bits = new Uint8Array(20)
    if (char === GLORY.write) { bits[4] = 0x20; bits[17] = 0x10 } else { bits[1] = 0xf4; bits[10] = 0x20 }
    return bits
  }

  /** It says nothing until it ends, by itself or told to, with what it says then; variability only when told to. */
  private measureNow(cmd: number, over: (good: boolean) => number[], alone = true) {
    const [from, takes] = [Date.now(), this.o.takes ?? 4]
    const mine = this.end = (good = Date.now() - from >= takes / 2) => {
      if (this.end !== mine) return
      this.measuring = 0; this.end = () => {}
      this.tell(GLORY.notify, Uint8Array.of(cmd, ...over(good && !this.o.off)))
    }
    this.measuring = cmd
    if (alone) setTimeout(() => mine(true), takes)
  }

  async write(char: string, b: Uint8Array): Promise<void> {
    if (char !== GLORY.write) throw new Error('not for this band')
    this.asked.push(b[0])
    if (this.o.silent?.includes(b[0])) return
    const say = (...bytes: number[]) => this.tell(GLORY.notify, Uint8Array.from(bytes))
    const fetch = b[1] === 0xfa
    switch (b[0]) {
      case SAY.version: return say(SAY.version, ...new TextEncoder().encode('RB396L73AV001150'))
      case SAY.battery: return say(SAY.battery, this.o.battery ?? 82, 0)
      case SAY.time:
        this.ahead = Date.UTC((b[1] << 8) | b[2], b[3] - 1, b[4], b[5], b[6], b[7]) - this.o.now()
        return say(...b)
      case SAY.heartRate:
        if (!fetch) { this.heartRate = b[1] === 1; return say(SAY.heartRate, b[1]) }
        // In the middle of it, one just measured: not part of the answer
        say(SAY.heartRate, 0x11, 64)
        for (const [date, h, value] of this.pairs((d, m) => d.hr[m / 5])) say(SAY.heartRate, ...date, h, ...value(0))
        return say(SAY.heartRate, 0xfd, 0x3c)
      case SAY.person: this.warns.high = b[11]; this.warns.low = b[18]; return say(SAY.person)
      case SAY.still: this.warns.still = [...b]; return say(SAY.still, b[1])
      case SAY.hrv:
        if (b[1] === 0x10) { say(SAY.hrv, 0x10, 0); return this.measureNow(SAY.hrv, good => (good ? [0x11, 0, 0, 58] : [0x11, 0xff, 0xff, 0xff]), false) }
        if (b[1] === 0x11) return this.end()
        if (b[1] !== 0xea) { if (b[1] === 0x13) this.every.set(SAY.hrv, b[2] ? b[4] : 0); return say(SAY.hrv, b[1]) }
        // An hour each, in two bytes
        for (const [date, h, value] of this.pairs((d, m) => d.hrv[Math.floor(m / 30)], 1)) say(SAY.hrv, 0xea, ...date, h, 0, ...value(0xffff).flatMap(v => [v >> 8, v & 0xff]))
        return say(SAY.hrv, 0xea, 0xfd, 0x11)
      case SAY.stress:
        if (b[1] === 0x11) { say(SAY.stress, 0x11); return this.measureNow(SAY.stress, good => (good ? [0, 1, 34, 0, 0] : [0x11, 0xf3])) }
        if (b[1] === 0) return this.end()
        if (!fetch) { if (b[1] === 3) this.every.set(SAY.stress, b[2] ? b[4] : 0); return say(SAY.stress, b[1], b[2]) }
        // Between the mood and the tiredness, and on the other channel: it is long
        for (const [date, h, value] of this.pairs((d, m) => d.stress[Math.floor(m / 30)])) this.tell(GLORY.dataNotify, Uint8Array.of(SAY.stress, 0xfa, ...date, h, 0, ...value(0xff).flatMap(v => (v === 0xff ? [v, v, v] : [1, v, 0]))))
        return this.tell(GLORY.dataNotify, Uint8Array.of(SAY.stress, 0xfa, 0xfd, 0x4d))
      case SAY.pulse: case SAY.spo2:
        // It does not listen while it measures the heart rate of the whole day
        if (b[0] === SAY.pulse && this.heartRate) return
        if (b[1] === 0x11) { say(b[0], 0x11); return this.measureNow(b[0], good => (good ? [0, 0, b[0] === SAY.pulse ? 66 : 97] : [0, 0xff, 0])) }
        if (b[1] === 0) return this.end()
        if (!fetch) { if (b[1] === 3) this.every.set(SAY.spo2, b[2] ? b[4] : 0); return say(SAY.spo2, b[1]) }
        say(SAY.spo2, 0x11)
        for (const [date, h, value] of this.pairs((d, m) => d.spo2[Math.floor(m / 60)][1])) say(SAY.spo2, 0xfa, ...date, h, 0, ...value(0xff))
        return say(SAY.spo2, 0xfa, 0xfd, 0x11)
      case SAY.pressure:
        if (b[1] !== 0x11) return this.end()
        say(SAY.pressure, 0x11)
        return this.measureNow(SAY.pressure, good => (good ? [0, 0, 118, 76] : [0, 0xff, 0, 0]))
      case SAY.pressures:
        // Two a day
        for (const [n, date] of this.days()) for (const [h, m] of [[8, 5], [21, 40]]) {
          if (n || h * 60 + m <= this.minute()) say(SAY.pressures, ...date, h, m, 112 + (n * 5 + h) % 13, 70 + (n * 3 + h) % 9)
        }
        return say(SAY.pressures, 0xfd, 0x11)
      case SAY.steps:
        for (const [n, date, d] of this.days()) for (let h = 0; h < 24 && (n || h <= this.minute() / 60); h++) {
          const steps = d.steps.slice(h * 4, h * 4 + 4).reduce((a, x) => a + x, 0)
          // At seven in the evening it runs; the rest, walked
          const of = (n: number, pace: number) => (n ? [2, 55, Math.round(n / pace), hi(n), n & 0xff] : [0, 0, 0, 0, 0])
          if (steps) say(SAY.steps, ...date, h, hi(steps), steps & 0xff, ...of(h === 19 ? steps : 0, 160), ...of(h === 19 ? 0 : steps, 100))
        }
        return say(SAY.steps, 0xfd, 0x20)
      case SAY.sleep: {
        // With nothing kept, a night of nothing on the day its firmware was made
        if (this.o.days) say(SAY.sleep, 1, 7, 0xea, 3, 15, 0)
        const number = { 3: 1, 2: 2, 5: 3, 4: 4 } as Record<number, number>
        for (const [n, date, d] of this.days()) for (const s of d.sleep ?? []) {
          if (!n && s.end > this.minute()) continue
          say(SAY.sleep, 1, ...date, s.stages.length)
          let at = s.start
          const all = s.stages.map(([stage, minutes]) => { const t = at % 1440; at += minutes; return [Math.floor(t / 60), t % 60, number[stage], 1, hi(minutes), minutes & 0xff] })
          // As many as fit in a notification
          for (let i = 0; i < all.length; i += 10) this.tell(GLORY.dataNotify, Uint8Array.from([SAY.stages, ...all.slice(i, i + 10).flat()]))
        }
        return say(SAY.sleep, 2)
      }
      case SAY.vibrate:
        if (b.length === 9) this.alarms[b[8] - 1] = [...b]; else this.buzzes += b[5]
        return
    }
  }

  private minute = () => Math.floor((this.wall() % DAY) / 60_000)

  /** The days it keeps, the oldest first. */
  private days(): [n: number, date: number[], day: FakeDay][] {
    if (this.o.days) return []
    return [7, 6, 5, 4, 3, 2, 1, 0].map(n => {
      const at = new Date(this.wall() - n * DAY)
      return [n, [hi(at.getUTCFullYear()), at.getUTCFullYear() & 0xff, at.getUTCMonth() + 1, at.getUTCDate()], sampleDay(Math.floor(at.getTime() / DAY) % 97)]
    })
  }

  /** Two hours each (or [long]), by the date and hour they end at, with those in course. Midnight's are the evening before. */
  private pairs(at: (day: FakeDay, minute: number) => number, long = 2) {
    const days = this.days()
    const hours = Array.from({ length: 24 / long }, (_, i) => i * long)
    return days.flatMap(([n, date, day], k) => hours.filter(h => n || (h - long) * 60 < this.minute()).map(h =>
      [date, h, (none: number) => Array.from({ length: 6 * long }, (_, i) => {
        const minute = h * 60 - 10 * (6 * long - 1 - i)
        const d = minute < 0 ? days[k - 1]?.[2] : day
        return (d && (n || minute <= this.minute()) && at(d, (minute + 1440) % 1440)) || none
      })] as const))
  }
}
