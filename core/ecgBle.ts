// The openHealth ECG device's Bluetooth protocol (docs/ECG_BLE.md; firmware/ecg/src/protocol.h is the same in C):
// what its characteristics say, the commands it takes, and a strip put together from its data packets.

export const ECG_PROTOCOL = 1

const base = (n: string) => `efef${n}-9b23-4ec0-afdc-55157cb87819`
export const ECG_UUIDS = {
  service: base('0001'),
  info: base('0002'),
  control: base('0003'),
  status: base('0004'),
  data: base('0005'),
}

/** What the samples mean, from its Info characteristic. */
export interface EcgDeviceInfo {
  protocol: number; firmware: string; board: string; hz: number; seconds: number; unitUv: number; lead: string; battery: boolean
  /** Seconds without a phone before it sleeps, 0 never; null from firmware that doesn't say. */
  sleep: number | null
}

export function parseEcgInfo(b: Uint8Array): EcgDeviceInfo | null {
  try {
    const j = JSON.parse(new TextDecoder().decode(b))
    if (typeof j?.hz !== 'number' || !(j.hz >= 100 && j.hz <= 1000) || typeof j.unitUv !== 'number' || !(j.unitUv > 0 && j.unitUv <= 100)) return null
    return {
      protocol: Number(j.protocol) || 0, firmware: String(j.firmware ?? ''), board: String(j.board ?? ''), hz: j.hz,
      seconds: Number(j.seconds) || 30, unitUv: j.unitUv, lead: typeof j.lead === 'string' && j.lead ? j.lead.slice(0, 8) : 'I',
      battery: !!j.battery, sleep: typeof j.sleep === 'number' ? j.sleep : null,
    }
  } catch { return null }
}

export type EcgResult = 'ok' | 'unknown-command' | 'bad-value' | 'busy'
const RESULTS: EcgResult[] = ['ok', 'unknown-command', 'bad-value', 'busy']

export interface EcgDeviceStatus {
  recording: boolean; leadOff: boolean; battery: number | null; result: EcgResult; hz: number; seconds: number
}

export function parseEcgStatus(b: Uint8Array): EcgDeviceStatus | null {
  if (b.length < 8) return null
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  return {
    recording: b[0] === 1, leadOff: !!(b[1] & 1), battery: b[1] & 2 && b[2] <= 100 ? b[2] : null,
    result: RESULTS[b[3]] ?? 'unknown-command', hz: v.getUint16(4, true), seconds: v.getUint16(6, true),
  }
}

export const DATA_LEAD_OFF = 1, DATA_FIRST = 2, DATA_LAST = 4, DATA_OVERFLOW = 8

export interface EcgPacket { seq: number; flags: number; samples: Int16Array }

export function parseEcgPacket(b: Uint8Array): EcgPacket | null {
  if (b.length < 4) return null
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const count = b[3]
  if (b.length < 4 + 2 * count) return null
  const samples = new Int16Array(count)
  for (let i = 0; i < count; i++) samples[i] = v.getInt16(4 + 2 * i, true)
  return { seq: v.getUint16(0, true), flags: b[2], samples }
}

/** The standard Heart Rate Measurement (0x2A37): pulse, electrode contact (null when not reported) and RR in ms. */
export interface HeartRate { bpm: number; contact: boolean | null; rrMs: number[] }

export function parseHeartRate(b: Uint8Array): HeartRate | null {
  if (b.length < 2) return null
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const flags = b[0]
  let i = 1
  const bpm = flags & 1 ? (b.length >= 3 ? v.getUint16(1, true) : NaN) : b[1]
  if (!Number.isFinite(bpm)) return null
  i += flags & 1 ? 2 : 1
  const contact = flags & 4 ? !!(flags & 2) : null
  if (flags & 8) i += 2  // energy expended
  const rrMs: number[] = []
  if (flags & 16) for (; i + 1 < b.length; i += 2) rrMs.push(Math.round(v.getUint16(i, true) * 1000 / 1024))
  return { bpm, contact, rrMs }
}

// ---------- Commands (Control) ----------

const u16 = (op: number, n: number) => new Uint8Array([op, n & 0xff, (n >> 8) & 0xff])
export const ecgCommands = {
  /** No seconds: the length set on the device; 0: until stop (at most 10 minutes). */
  start: (seconds?: number) => seconds === undefined ? new Uint8Array([0x01]) : u16(0x01, seconds),
  stop: () => new Uint8Array([0x02]),
  setHz: (hz: 250 | 500) => u16(0x10, hz),
  setSeconds: (s: number) => u16(0x11, s),
  setName: (name: string) => {
    const b = new TextEncoder().encode(name).slice(0, 20)
    return new Uint8Array([0x12, ...b])
  },
  /** Seconds without a phone before it sleeps (10 to 3600), 0 for never. */
  setSleep: (s: number) => u16(0x13, s),
  restart: () => new Uint8Array([0x20]),
}

// ---------- A strip from its packets ----------

export type StripProblem = 'lost-packets' | 'dropped-samples' | 'too-short'

/**
 * Packets in, a strip out. A strip is whole only if no packet went missing (seq one after the other from 0) and the
 * device dropped nothing: a gap would bend the time of every beat after it.
 */
export class StripAssembler {
  private chunks: Int16Array[] = []
  private next = 0
  private offSamples = 0
  length = 0
  done = false
  problem: StripProblem | null = null

  push(p: EcgPacket) {
    if (this.done) return
    if (p.seq !== (this.next & 0xffff) || (this.next === 0 && !(p.flags & DATA_FIRST))) this.problem ??= 'lost-packets'
    if (p.flags & DATA_OVERFLOW) this.problem ??= 'dropped-samples'
    this.next++
    if (p.samples.length) {
      this.chunks.push(p.samples)
      this.length += p.samples.length
      if (p.flags & DATA_LEAD_OFF) this.offSamples += p.samples.length
    }
    if (p.flags & DATA_LAST) this.done = true
  }

  /** The share of the strip with an electrode off. */
  get leadOff() { return this.length ? this.offSamples / this.length : 0 }

  samples(): Int16Array {
    const out = new Int16Array(this.length)
    let at = 0
    for (const c of this.chunks) { out.set(c, at); at += c.length }
    return out
  }

  /** What is wrong with it, or null; [hz] to require the 5 s the server needs at least. */
  check(hz: number): StripProblem | null {
    return this.problem ?? (this.length < 5 * hz ? 'too-short' : null)
  }
}
