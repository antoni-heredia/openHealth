// An H59 made of code, for the tests and for trying the screens without a band (docs/BANDS.md): it answers the bytes a
// real one would, with its bad habits (it talks without being asked, does not clean the slots still to come, some
// firmwares never answer some questions). Its people are made up. Not part of the app.

import { BIG, CHARS, CMD, crc16, packet } from './yawell.ts'
import type { Radio } from './link.ts'

const DAY = 86400_000

/** A day of the band's memory, by its own clock. */
export interface FakeDay {
  /** 288: every 5 minutes, 0 when not measured. */
  hr: number[]
  /** 48 each: every half an hour. */
  stress: number[]
  hrv: number[]
  /** 24: lowest and highest of the hour. */
  spo2: [number, number][]
  /** 96: every quarter of an hour. */
  steps: number[]
  /** 48, °C. */
  temp: number[]
  /** The night that ends this day: minutes after midnight (start may be before: 1380 = 23:00) and stages as the band numbers them. */
  sleep?: { start: number; end: number; stages: [stage: number, minutes: number][] }[]
}

/** A day like many: asleep from 23:25 to 7:10, a walk at noon, a run in the evening. [seed] changes the numbers. */
export function sampleDay(seed = 0): FakeDay {
  const wave = (i: number, every: number, by: number) => Math.round(Math.sin((i + seed * 7) / every) * by)
  const hours = (n: number, per: number) => Array.from({ length: n }, (_, i) => i / per)
  const asleep = (h: number) => h < 7.17 || h > 23.4
  const run = (h: number) => h >= 19 && h < 19.75
  return {
    hr: hours(288, 12).map((h, i) => run(h) ? 142 + wave(i, 2, 8) : asleep(h) ? 52 + wave(i, 9, 4) : 71 + wave(i, 5, 9)),
    stress: hours(48, 2).map((h, i) => asleep(h) ? 14 + wave(i, 2, 5) : 38 + wave(i, 3, 14)),
    hrv: hours(48, 2).map((h, i) => asleep(h) ? 58 + wave(i, 2, 8) : 39 + wave(i, 3, 9)),
    spo2: hours(24, 1).map((h, i): [number, number] => asleep(h) ? [93 + (i + seed) % 2, 98] : [95 + (i + seed) % 3, 99]),
    steps: hours(96, 4).map((h, i) => run(h) ? 2350 : h >= 13 && h < 13.5 ? 1450 : asleep(h) ? 0 : i % 3 ? 0 : 110 + ((i * 37 + seed * 53) % 140)),
    temp: hours(48, 2).map((h, i) => (asleep(h) ? 34.6 : 33.1) + wave(i, 4, 3) / 10),
    sleep: [{ start: 1405 - (seed % 4) * 10, end: 430 + (seed % 3) * 5, stages: nightStages(seed) }],
  }
}

function nightStages(seed: number): [number, number][] {
  const out: [number, number][] = [[2, 12]]
  for (let c = 0; c < 4; c++) out.push([3, 34 - c * 7], [2, 38 + ((c + seed) % 3) * 5], [4, 10 + c * 7], ...(c === 2 ? [[5, 6] as [number, number]] : []))
  const total = 1440 - (1405 - (seed % 4) * 10) + 430 + (seed % 3) * 5
  out.push([2, total - out.reduce((n, s) => n + s[1], 0)])
  return out
}

export interface FakeOptions {
  now: () => number
  /** Its memory by its own day, YYYY-MM-DD. Left out: eight sample days up to today, UTC. */
  days?: Record<string, FakeDay>
  battery?: number
  /** Questions it never answers (an old firmware). */
  silent?: number[]
  /** Questions it says it does not know. */
  unknown?: number[]
  /** The size of each notification of a long answer. */
  piece?: number
}

export class FakeH59 implements Radio {
  readonly name = 'H59_1A2B'
  readonly channels = [{ uuid: CHARS.write.replace('0002', '0001'), chars: [CHARS.write, CHARS.notify] }, { uuid: 'de5bf728-d711-4e47-af26-65e3012a5dc7', chars: [CHARS.bigWrite, CHARS.bigNotify] }]
  readonly prefs = new Map<number, boolean>([[CMD.autoHeartRate, false], [CMD.autoSpo2, false], [CMD.autoStress, false], [CMD.autoHrv, false], [CMD.autoTemp, false]])
  /** Its alarms, as it was told: [flags, minute of the day]. */
  alarms: [number, number][] = []
  buzzes = 0
  hrEvery = 30
  /** What was asked of it, by command. */
  asked: number[] = []
  /** Its clock less the real time. Out of the box it is off. */
  private ahead = -400 * DAY
  private o: FakeOptions
  private tell: (char: string, bytes: Uint8Array) => void = () => {}

  constructor(o: FakeOptions) { this.o = o }

  /** The phone listens: the real one sends some steps right away, without being asked. */
  listen(f: (char: string, bytes: Uint8Array) => void) {
    this.tell = f
    f(CHARS.notify, packet(CMD.activity, 0xf0, 1))
    f(CHARS.notify, packet(CMD.activity, 0x20, 0x01, 0x01, 40, 0, 1, 0, 0, 77, 0))
  }

  /** Its wall clock, as if it were UTC. */
  wall = () => this.o.now() + this.ahead

  private day(n: number): [string, FakeDay | undefined] {
    const d = new Date(this.wall() - n * DAY).toISOString().slice(0, 10)
    if (this.o.days) return [d, this.o.days[d]]
    return [d, n < 8 ? sampleDay(Math.floor(Date.parse(d) / DAY) % 97) : undefined]
  }

  async read(char: string): Promise<Uint8Array> {
    if (char !== CHARS.firmware) throw new Error('no such characteristic')
    return new TextEncoder().encode('H59_1.00.08_260412')
  }

  async write(char: string, b: Uint8Array): Promise<void> {
    if (char === CHARS.bigWrite) return this.long(b)
    if (char !== CHARS.write || b.length !== 16) throw new Error('not for this band')
    const cmd = b[0]
    this.asked.push(cmd)
    if (this.o.silent?.includes(cmd)) return
    if (this.o.unknown?.includes(cmd)) return this.tell(CHARS.notify, packet(cmd | 0x80, 0xee))
    for (const p of this.short(cmd, b)) this.tell(CHARS.notify, p)
  }

  private short(cmd: number, b: Uint8Array): Uint8Array[] {
    const un = (x: number) => (x >> 4) * 10 + (x & 15)
    const minute = Math.floor((this.wall() % DAY) / 60_000)
    // As the real one: today's slots still to come are not empty, they hold what was there before
    const half = (v: number[]) => [packet(cmd, 0, 5, 30), ...[0, 1, 2, 3].map(k => k
      ? packet(cmd, k + 1, ...Array.from({ length: 13 }, (_, i) => v[12 + (k - 1) * 13 + i] ?? 0))
      : packet(cmd, 1, 0, ...v.slice(0, 12)))]
    switch (cmd) {
      case CMD.time:
        this.ahead = Date.UTC(2000 + un(b[1]), un(b[2]) - 1, un(b[3]), un(b[4]), un(b[5]), un(b[6])) - this.o.now()
        return [packet(cmd, 1)]
      case CMD.battery: return [packet(cmd, this.o.battery ?? 82, 0)]
      case CMD.autoHeartRate:
        if (b[1] === 2) { this.prefs.set(cmd, b[2] === 1); this.hrEvery = b[3] }
        return [packet(cmd, b[1], this.prefs.get(cmd) ? 1 : 2, this.hrEvery)]
      case CMD.autoSpo2: case CMD.autoStress: case CMD.autoHrv:
        if (b[1] === 2) this.prefs.set(cmd, b[2] === 1)
        return [packet(cmd, b[1], this.prefs.get(cmd) ? 1 : 0)]
      case CMD.autoTemp:
        if (b[2] === 2) this.prefs.set(cmd, b[3] === 1)
        return [packet(cmd, 3, b[2], this.prefs.get(cmd) ? 1 : 0)]
      case CMD.heartRate: {
        const at = new DataView(b.buffer, b.byteOffset).getUint32(1, true) * 1000
        const d = this.day(Math.floor(this.wall() / DAY) - Math.floor(at / DAY))[1]
        if (!d) return [packet(cmd, 0xff)]
        const total = 24
        const out = [packet(cmd, 0, total, 5), packet(cmd, 1, ...b.slice(1, 5), ...d.hr.slice(0, 9))]
        for (let n = 2; n < total; n++) out.push(packet(cmd, n, ...Array.from({ length: 13 }, (_, i) => d.hr[9 + (n - 2) * 13 + i] ?? 0)))
        return out
      }
      case CMD.stress: { const d = this.day(0)[1]; return d ? half(d.stress) : [packet(cmd, 0xff)] }
      case CMD.hrv: { const d = this.day(b[1])[1]; return d ? half(d.hrv) : [packet(cmd, 0xff)] }
      case CMD.activity: {
        const [day, d] = this.day(b[1])
        const quarters = (d?.steps ?? []).map((n, q) => [q, n]).filter(([q, n]) => n && (b[1] || q * 15 <= minute))
        if (!quarters.length) return [packet(cmd, 0xff)]
        const bcd = (n: number) => (Math.floor(n / 10) << 4) | (n % 10)
        const [y, m, dd] = day.split('-').map(Number)
        return [packet(cmd, 0xf0, quarters.length), ...quarters.map(([q, n], i) =>
          packet(cmd, bcd(y % 100), bcd(m), bcd(dd), q, i, quarters.length, 0, 0, n & 0xff, n >> 8, 0, 0))]
      }
      case CMD.message: this.buzzes++; return [packet(cmd, 1)]
      case CMD.find: return []
      default: return [packet(cmd | 0x80, 0xee)]
    }
  }

  private async long(b: Uint8Array) {
    if (b[0] !== 0xbc) throw new Error('not a long question')
    const type = b[1]
    this.asked.push(type)
    if (this.o.silent?.includes(type)) return
    let payload: number[] = []
    const hour = Math.floor((this.wall() % DAY) / 3600_000)
    const memory = Array.from({ length: 8 }, (_, n) => [n, this.day(n)[1]] as const).reverse()
    if (type === BIG.sleep) {
      const nights = memory.flatMap(([n, d]) => (d?.sleep ?? []).filter(s => n || s.end <= (this.wall() % DAY) / 60_000).map(s => [n, s] as const))
      payload = [nights.length, ...nights.flatMap(([n, s]) => [n, 4 + s.stages.length * 2, s.start & 0xff, s.start >> 8, s.end & 0xff, s.end >> 8, ...s.stages.flat()])]
    } else if (type === BIG.spo2) {
      payload = memory.flatMap(([n, d]) => d ? [n, ...d.spo2.flatMap(([lo, hi], h) => n || h <= hour ? [lo, hi] : [0, 0])] : [])
    } else if (type === BIG.temp) {
      payload = memory.flatMap(([n, d]) => d ? [n, 0x1e, ...d.temp.map((v, s) => n || s <= hour * 2 ? Math.round((v - 20) * 10) : 0)] : [])
    } else if (type === BIG.alarms) {
      const p = b.subarray(6)
      if (crc16(p) !== (b[4] | (b[5] << 8))) return
      if (p[0] === 2) {
        this.alarms = []
        for (let i = 2, k = 0; k < p[1]; k++, i += p[i]) this.alarms.push([p[i + 1], p[i + 2] | (p[i + 3] << 8)])
        payload = [2]
      } else payload = [1, this.alarms.length, ...this.alarms.flatMap(([f, m]) => [4, f, m & 0xff, m >> 8])]
    }
    const crc = crc16(Uint8Array.from(payload))
    const all = Uint8Array.from([0xbc, type, payload.length & 0xff, payload.length >> 8, crc & 0xff, crc >> 8, ...payload])
    const piece = this.o.piece ?? 244
    for (let i = 0; i < all.length; i += piece) this.tell(CHARS.bigNotify, all.slice(i, i + piece))
  }
}
