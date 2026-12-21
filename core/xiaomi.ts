// Xiaomi's body-composition scales (Mi Body Composition Scale, XMTZC02HM, "MIBCS"; and Scale 2, XMTZC05HM, "MIBFS")
// broadcast each weigh-in in their advertisements, as service data 0x181B: nothing to connect to or pair with. The
// layout is not published by Xiaomi; this follows openScale's reading of it (BluetoothMiScale2.java, GPL-3.0), which
// many projects confirm (ESPHome's xiaomi_miscale).
//
//   0      control byte 0 (bit 0: pounds)
//   1      control byte 1 (bit 1: impedance present, bit 5: stable, bit 6: catty, bit 7: load removed)
//   2–8    the scale's clock: year (LE), month, day, hour, minute, second
//   9–10   impedance in ohms (LE), when present
//   11–12  weight (LE): /200 for kg, /100 for pounds or catty

import type { DeviceTime } from './gatt.ts'

export const MI_SERVICE_DATA = '181b'
export const MI_NAMES: Record<string, string> = { MIBCS: 'Mi Body Composition Scale', MIBFS: 'Mi Body Composition Scale 2' }

export interface MiAdvert {
  kg: number
  impedance: number | null
  stable: boolean
  /** The person stepped off: what came before is final. */
  removed: boolean
  time: DeviceTime
}

/** One advertisement's service data (13 bytes), or null when it is not a weigh-in. */
export function parseMiAdvert(b: Uint8Array): MiAdvert | null {
  if (b.length !== 13) return null
  const c0 = b[0], c1 = b[1]
  const pounds = !!(c0 & 0x01)
  const catty = !!(c1 & 0x40)
  const raw = b[11] | (b[12] << 8)
  const kg = pounds ? (raw / 100) * 0.45359237 : catty ? (raw / 100) * 0.5 : raw / 200
  const imp = b[9] | (b[10] << 8)
  // The scale sends 0 or very high values while it measures or when it could not (shoes, wet feet)
  const impedance = c1 & 0x02 && imp > 0 && imp < 3000 ? imp : null
  return {
    kg: Number(kg.toFixed(2)), impedance, stable: !!(c1 & 0x20), removed: !!(c1 & 0x80),
    time: { year: b[2] | (b[3] << 8), month: b[4], day: b[5], hour: b[6], minute: b[7], second: b[8] },
  }
}

export interface MiWeighIn { kg: number; impedance: number | null; time: DeviceTime }

/**
 * Follows the advertisements of one weigh-in: the weight settles first (stable), the impedance comes a few seconds
 * later. Done when a stable reading carries the impedance, or when the person steps off after a stable weight (no
 * impedance: shoes or socks). Advertisements repeat, so the same weigh-in can be fed many times.
 */
export class MiWeighInTracker {
  private stable: MiWeighIn | null = null
  private finished: MiWeighIn | null = null

  /** Feeds one advertisement; answers the weigh-in once it is complete (once, and again on later repeats). */
  feed(a: MiAdvert): MiWeighIn | null {
    if (this.finished) return this.finished
    if (a.stable && !a.removed && a.kg > 2) {
      this.stable = { kg: a.kg, impedance: a.impedance, time: a.time }
      if (a.impedance !== null) this.finished = this.stable
    } else if (a.removed && this.stable) {
      this.finished = this.stable
    }
    return this.finished
  }

  /** The stable weight so far (for the screen while the impedance comes). */
  get current(): MiWeighIn | null { return this.stable }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** A weigh-in's own id, the same however many times the scale repeats it: the scale's address and clock. */
export const miSourceRef = (address: string, t: DeviceTime) =>
  `mi-${address.replace(/:/g, '').toLowerCase()}-${t.year}${pad(t.month)}${pad(t.day)}${pad(t.hour)}${pad(t.minute)}${pad(t.second)}`
