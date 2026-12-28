// Standard Bluetooth health devices, as the Bluetooth SIG specifies them: the Blood Pressure Measurement (0x2A35, Blood
// Pressure service 0x1810) and the Weight Measurement (0x2A9D, Weight Scale service 0x181D). The phone hands over the
// raw bytes of each indication; reading them here keeps the rules in one place, tested, for the server and the phone.

export const UUIDS = {
  bloodPressureService: '1810', bloodPressureMeasurement: '2a35',
  weightScaleService: '181d', weightMeasurement: '2a9d',
  currentTimeService: '1805', currentTime: '2a2b',
}

/** "8a 00 01" or "8a0001" → bytes. */
export function hexBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-f]/gi, '')
  if (clean.length % 2) throw new Error('odd hex')
  return Uint8Array.from(clean.match(/../g) ?? [], h => parseInt(h, 16))
}

export const bytesHex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, '0')).join('')

/**
 * IEEE 11073 16-bit SFLOAT: a 4-bit signed exponent over a 12-bit signed mantissa. The special values (NaN, NRes,
 * ±infinity, reserved) are null.
 */
export function sfloat(lo: number, hi: number): number | null {
  const raw = lo | (hi << 8)
  let mantissa = raw & 0x0fff
  let exponent = raw >> 12
  if (mantissa >= 0x07fe && mantissa <= 0x0802) return null
  if (mantissa >= 0x0800) mantissa -= 0x1000
  if (exponent >= 0x8) exponent -= 0x10
  return Number((mantissa * 10 ** exponent).toFixed(Math.max(0, -exponent)))
}

export interface DeviceTime { year: number; month: number; day: number; hour: number; minute: number; second: number }

function dateTime(b: Uint8Array, i: number): DeviceTime | null {
  const t = { year: b[i] | (b[i + 1] << 8), month: b[i + 2], day: b[i + 3], hour: b[i + 4], minute: b[i + 5], second: b[i + 6] }
  // Year, month or day 0: "not known" in the specification
  if (!t.year || !t.month || !t.day || t.month > 12 || t.day > 31 || t.hour > 23 || t.minute > 59 || t.second > 59) return null
  return t
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>()

/** How far [tz] is from UTC at that moment, in ms. */
export function zoneOffset(ms: number, tz: string): number {
  let f = zoneFormats.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    zoneFormats.set(tz, f)
  }
  const p = Object.fromEntries(f.formatToParts(ms).map(x => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000
}

/** The device's clock as epoch milliseconds, reading it as local time in [tz] (devices keep no zone). */
export function deviceTimeToMs(t: DeviceTime, tz: string): number {
  const asUtc = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second)
  // The zone's offset at that moment (two passes settle the change of hour)
  return asUtc - zoneOffset(asUtc - zoneOffset(asUtc, tz), tz)
}

export interface BpReading {
  sys: number
  dia: number
  /** Mean arterial pressure, as the monitor gives it. */
  map: number | null
  pulse: number | null
  time: DeviceTime | null
  userId: number | null
  movement: boolean
  irregular: boolean
  /** The cuff was too loose (the monitor says so in the status). */
  looseCuff: boolean
}

const KPA = 7.50061683

/** A Blood Pressure Measurement (0x2A35), in mmHg whatever unit the monitor used. Null when it cannot be read. */
export function parseBloodPressure(b: Uint8Array): BpReading | null {
  if (b.length < 7) return null
  const flags = b[0]
  const kpa = !!(flags & 0x01)
  const conv = (v: number | null) => (v === null ? null : Math.round(kpa ? v * KPA : v))
  const sys = conv(sfloat(b[1], b[2]))
  const dia = conv(sfloat(b[3], b[4]))
  const map = conv(sfloat(b[5], b[6]))
  let i = 7
  let time: DeviceTime | null = null
  if (flags & 0x02) {
    if (b.length < i + 7) return null
    time = dateTime(b, i)
    i += 7
  }
  let pulse: number | null = null
  if (flags & 0x04) {
    if (b.length < i + 2) return null
    const p = sfloat(b[i], b[i + 1])
    pulse = p === null ? null : Math.round(p)
    i += 2
  }
  let userId: number | null = null
  if (flags & 0x08) {
    if (b.length < i + 1) return null
    userId = b[i] === 0xff ? null : b[i]
    i += 1
  }
  let status = 0
  if (flags & 0x10 && b.length >= i + 2) status = b[i] | (b[i + 1] << 8)
  if (sys === null || dia === null) return null
  return {
    sys, dia, map, pulse, time, userId,
    movement: !!(status & 0x0001), looseCuff: !!(status & 0x0002), irregular: !!(status & 0x0004),
  }
}

export interface WeightReading { kg: number; time: DeviceTime | null; userId: number | null; heightCm: number | null }

/** A Weight Measurement (0x2A9D): kilograms (resolution 5 g) or pounds (10 g), always answered in kg. */
export function parseWeight(b: Uint8Array): WeightReading | null {
  if (b.length < 3) return null
  const flags = b[0]
  const imperial = !!(flags & 0x01)
  const raw = b[1] | (b[2] << 8)
  if (raw === 0xffff) return null // "measurement unsuccessful"
  const kg = imperial ? raw * 0.01 * 0.45359237 : raw * 0.005
  let i = 3
  let time: DeviceTime | null = null
  if (flags & 0x02) { time = b.length >= i + 7 ? dateTime(b, i) : null; i += 7 }
  let userId: number | null = null
  if (flags & 0x04) { userId = b[i] === 0xff ? null : (b[i] ?? null); i += 1 }
  let heightCm: number | null = null
  if (flags & 0x08 && b.length >= i + 4) {
    const h = b[i + 2] | (b[i + 3] << 8)
    heightCm = imperial ? h * 0.1 * 2.54 : h * 0.001 * 100
  }
  return { kg: Number(kg.toFixed(2)), time, userId, heightCm: heightCm === null ? null : Number(heightCm.toFixed(1)) }
}

/** The Current Time characteristic (0x2A2B) for [ms] in [tz]: what a monitor's clock is set with. */
export function currentTimeBytes(ms: number, tz: string): Uint8Array {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(ms).map(x => [x.type, x.value]))
  const year = +p.year
  const weekday = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[p.weekday as string] ?? 0
  // Fractions256 0, adjust reason 1 (manual time update)
  return Uint8Array.from([year & 0xff, year >> 8, +p.month, +p.day, +p.hour, +p.minute, +p.second, weekday, 0, 1])
}
