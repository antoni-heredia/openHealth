// ECG strips: a single lead's samples (int16, µV per unit), from openHealth's own ESP32 device or a Polar H10, and what
// they say: the heart rate, the RR intervals and their variability (RMSSD, SDNN) and how clean the signal is. Shared by
// the server and the phone's standalone mode, as the rest of core/. docs/HEALTH.md#ecg.
//
// Not a medical device: it measures beats, it does not read rhythms or diagnose anything.
//
// The beats are found by Pan & Tompkins' method (A real-time QRS detection algorithm, IEEE Trans Biomed Eng
// 1985;32(3):230-6): the QRS band (5–15 Hz), its slope squared and integrated over 150 ms, adaptive thresholds for signal
// and noise, a refractory period, T waves told apart by their slope and a search back for a missed beat. Here every filter
// runs forwards and backwards (no delay), as a strip is analysed whole, not as it comes. Checked against the beats
// cardiologists annotated in the MIT-BIH Arrhythmia Database (core/fixtures/mitdb, core/ecg.test.ts).

export const ECG_SOURCES = ['esp32', 'polar', 'import'] as const
export type EcgSource = (typeof ECG_SOURCES)[number]

export interface EcgSummary {
  /** Beats a minute, from the median RR; null without enough beats. */
  hr: number | null
  beats: number
  /** RR intervals in ms, every one between two beats found. */
  rrMs: number[]
  /** Variability over the regular RR (an ectopic beat's interval left out): ms. */
  rmssd: number | null
  sdnn: number | null
  /**
   * How much the signal can be trusted — not the rhythm: how alike the beats are (an ectopic beat is still a clean one),
   * saturation, electrodes off, gaps without beats.
   */
  quality: 'good' | 'fair' | 'poor'
  /** The beats' likeness to the strip's typical beat, 0–1 (the median of their correlations): what quality is made of. */
  sqi: number
  /** RR intervals more than 20 % off the strip's median: counted, not read (an ectopic beat makes two). */
  offRhythm: number
  /** Indices of the R peaks in the samples. */
  peaks: number[]
}

// ---------- Filters ----------

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number }

/** RBJ's cookbook biquads (Butterworth, Q 0.707), and a notch. */
function biquad(kind: 'low' | 'high' | 'notch', f: number, hz: number, q = Math.SQRT1_2): Biquad {
  const w = 2 * Math.PI * f / hz, c = Math.cos(w), al = Math.sin(w) / (2 * q)
  let b0, b1, b2
  if (kind === 'low') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2 }
  else if (kind === 'high') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2 }
  else { b0 = 1; b1 = -2 * c; b2 = 1 }
  const a0 = 1 + al
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: -2 * c / a0, a2: (1 - al) / a0 }
}

function run(x: Float64Array, f: Biquad): Float64Array {
  const y = new Float64Array(x.length)
  // Started on the first sample's level, so a step does not ring at the start
  let x1 = x[0] ?? 0, x2 = x1, y1 = (f.b0 + f.b1 + f.b2) / (1 + f.a1 + f.a2) * x1, y2 = y1
  if (!Number.isFinite(y1)) { y1 = 0; y2 = 0 }
  for (let i = 0; i < x.length; i++) {
    const v = f.b0 * x[i] + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v
  }
  return y
}

/** Forwards and backwards: no delay, twice the slope. */
function filtfilt(x: Float64Array, f: Biquad): Float64Array {
  const a = run(x, f).reverse()
  return run(a, f).reverse()
}

/**
 * The strip as it is shown and measured: the baseline's wander off (0.5 Hz), the muscles' noise off (40 Hz) and the
 * mains' hum (50 Hz, when the sampling allows). In µV.
 */
export function cleanEcg(samples: ArrayLike<number>, hz: number, unitUv: number): Float64Array {
  let x: Float64Array = Float64Array.from(samples, v => v * unitUv)
  x = filtfilt(x, biquad('high', 0.5, hz))
  if (hz / 2 > 45) x = filtfilt(x, biquad('low', 40, hz))
  if (hz / 2 > 55) x = filtfilt(x, biquad('notch', 50, hz, 20))
  return x
}

// ---------- The beats ----------

/** The R peaks of a strip (indices), by Pan-Tompkins. [clean]: cleanEcg's output. */
export function findBeats(clean: Float64Array, hz: number): number[] {
  const n = clean.length
  if (n < hz * 2) return []
  // The QRS band, its slope squared, integrated over 150 ms
  let qrs = filtfilt(clean, biquad('high', 5, hz))
  qrs = filtfilt(qrs, biquad('low', Math.min(15, hz / 2 - 1), hz))
  const slope = new Float64Array(n)
  for (let i = 1; i < n - 1; i++) slope[i] = (qrs[i + 1] - qrs[i - 1]) * hz / 2
  const sq = slope.map(v => v * v)
  const win = Math.max(1, Math.round(0.15 * hz)), half = win >> 1
  const mwi = new Float64Array(n)
  let acc = 0
  for (let i = 0; i < n + half; i++) {
    if (i < n) acc += sq[i]
    if (i - win >= 0) acc -= sq[i - win]
    const at = i - half
    if (at >= 0 && at < n) mwi[at] = acc / win
  }
  // Candidates: the integrated signal's local maxima, at least 200 ms apart (the heart can't beat faster)
  const refractory = Math.round(0.2 * hz)
  const cands: number[] = []
  for (let i = 1; i < n - 1; i++) {
    if (mwi[i] > mwi[i - 1] && mwi[i] >= mwi[i + 1]) {
      const last = cands[cands.length - 1]
      if (last !== undefined && i - last < refractory) { if (mwi[i] > mwi[last]) cands[cands.length - 1] = i }
      else cands.push(i)
    }
  }
  // Thresholds learnt on the first 2 s, then kept up to date with every peak
  const learn = Math.min(n, 2 * hz)
  let spk = 0, npk = 0
  for (let i = 0; i < learn; i++) { spk = Math.max(spk, mwi[i]); npk += mwi[i] }
  spk *= 0.25; npk = npk / learn * 0.5
  const thr = () => npk + 0.25 * (spk - npk)
  const steepest = (i: number) => { let m = 0; for (let k = Math.max(0, i - half); k <= Math.min(n - 1, i + half); k++) m = Math.max(m, Math.abs(slope[k])); return m }
  const found: number[] = []
  const slopes: number[] = []
  const rrs: number[] = []
  const take = (i: number) => {
    found.push(i); slopes.push(steepest(i))
    if (found.length > 1) { rrs.push(i - found[found.length - 2]); if (rrs.length > 8) rrs.shift() }
  }
  let k = 0
  for (const c of cands) {
    const p = mwi[c]
    const prev = found[found.length - 1]
    if (p > thr()) {
      // Within 360 ms of the last beat, a T wave rather than a beat when its slope is under half the last QRS's
      if (prev !== undefined && c - prev < 0.36 * hz && steepest(c) < 0.5 * slopes[slopes.length - 1]) { npk = 0.125 * p + 0.875 * npk; continue }
      // A beat missed in a long gap: the best candidate there over half the threshold
      if (prev !== undefined && rrs.length >= 2) {
        const avg = rrs.reduce((a, b) => a + b, 0) / rrs.length
        if (c - prev > 1.66 * avg) {
          let best = -1
          for (let j = k; j < cands.length && cands[j] < c; j++) {
            const q = cands[j]
            if (q - prev >= refractory && c - q >= refractory && mwi[q] > thr() / 2 && (best < 0 || mwi[q] > mwi[best])) best = q
          }
          if (best >= 0) { take(best); spk = 0.25 * mwi[best] + 0.75 * spk }
        }
      }
      take(c)
      spk = 0.125 * p + 0.875 * spk
    } else {
      npk = 0.125 * p + 0.875 * npk
    }
    k++
  }
  // Each beat at its R: the largest swing of the clean signal near the integrated peak (either way up, as the lead
  // may be placed upside down)
  const around = Math.round(0.1 * hz)
  const peaks: number[] = []
  for (const f of found) {
    let best = f, bestV = -1
    for (let j = Math.max(0, f - around); j <= Math.min(n - 1, f + around); j++) {
      const v = Math.abs(clean[j])
      if (v > bestV) { bestV = v; best = j }
    }
    if (!peaks.length || best - peaks[peaks.length - 1] >= refractory) peaks.push(best)
  }
  return peaks
}

// ---------- What it says ----------

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/**
 * Signal quality by template matching (a usual ECG signal-quality index): each beat (±100 ms around its R) against the
 * strip's typical beat (the median, sample by sample), by correlation; the median of those. Real beats are alike, an
 * ectopic one less so but it is one among many; noise found as beats is not alike at all.
 */
export function beatLikeness(clean: Float64Array, peaks: number[], hz: number): number {
  const w = Math.round(0.1 * hz)
  const beats = peaks.filter(p => p - w >= 0 && p + w < clean.length).map(p => Array.from(clean.subarray(p - w, p + w + 1)))
  if (beats.length < 3) return 0
  const template = beats[0].map((_, i) => median(beats.map(b => b[i])))
  const corr = (a: number[], b: number[]) => {
    const ma = a.reduce((x, y) => x + y, 0) / a.length, mb = b.reduce((x, y) => x + y, 0) / b.length
    let num = 0, da = 0, db = 0
    for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2 }
    return da && db ? num / Math.sqrt(da * db) : 0
  }
  return Math.max(0, median(beats.map(b => corr(b, template))))
}

/**
 * A strip's numbers. [raw]: its samples as recorded, for saturation; [leadOff]: the share of the strip the device said an
 * electrode was off (0–1).
 */
export function analyseEcg(raw: ArrayLike<number>, hz: number, unitUv: number, leadOff = 0): EcgSummary {
  const clean = cleanEcg(raw, hz, unitUv)
  const peaks = findBeats(clean, hz)
  const rrMs = peaks.slice(1).map((p, i) => Math.round((p - peaks[i]) * 1000 / hz))
  const plausible = rrMs.filter(r => r >= 300 && r <= 2000)
  const mid = plausible.length ? median(plausible) : null
  // Regular RR: within 20 % of the median; an ectopic beat and the pause after it are left out of the variability
  const regular = mid ? rrMs.filter(r => Math.abs(r - mid) <= 0.2 * mid) : []
  const pairs: number[] = []
  for (let i = 1; i < rrMs.length; i++) {
    if (mid && Math.abs(rrMs[i] - mid) <= 0.2 * mid && Math.abs(rrMs[i - 1] - mid) <= 0.2 * mid) pairs.push(rrMs[i] - rrMs[i - 1])
  }
  const rmssd = pairs.length >= 2 ? Math.round(Math.sqrt(pairs.reduce((a, d) => a + d * d, 0) / pairs.length)) : null
  const mean = regular.length ? regular.reduce((a, b) => a + b, 0) / regular.length : 0
  const sdnn = regular.length >= 3 ? Math.round(Math.sqrt(regular.reduce((a, r) => a + (r - mean) ** 2, 0) / (regular.length - 1))) : null
  // Saturated: samples at the very top or bottom of what was recorded, held there
  let flat = 0, lo = Infinity, hi = -Infinity
  for (let i = 0; i < raw.length; i++) { lo = Math.min(lo, raw[i]); hi = Math.max(hi, raw[i]) }
  for (let i = 1; i < raw.length; i++) if ((raw[i] === lo || raw[i] === hi) && raw[i] === raw[i - 1]) flat++
  const saturated = raw.length ? flat / raw.length : 1
  const sqi = beatLikeness(clean, peaks, hz)
  // Beats where they can be (300 ms to 2 s apart, no gap over 3 s): fewer than that, beats were missed or made up
  const believable = rrMs.length ? plausible.length / rrMs.length : 0
  const gap = rrMs.some(r => r > 3000)
  const quality = peaks.length < 3 || leadOff > 0.2 || saturated > 0.05 || sqi < 0.5 || believable < 0.8 || gap ? 'poor'
    : sqi >= 0.8 && leadOff < 0.02 && saturated < 0.01 && believable >= 0.95 ? 'good' : 'fair'
  return {
    hr: mid ? Math.round(60000 / mid) : null, beats: peaks.length, rrMs, rmssd, sdnn, quality, sqi: Math.round(sqi * 100) / 100,
    offRhythm: rrMs.length - regular.length, peaks,
  }
}

// ---------- Moving strips around ----------

/** int16 samples as base64 (little-endian), as the api carries them. */
export function encodeSamples(samples: ArrayLike<number>): string {
  const bytes = new Uint8Array(samples.length * 2)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(samples[i]))), true)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function decodeSamples(b64: string): Int16Array {
  const s = atob(b64)
  const out = new Int16Array(s.length >> 1)
  for (let i = 0; i < out.length; i++) {
    const v = s.charCodeAt(2 * i) | (s.charCodeAt(2 * i + 1) << 8)
    out[i] = v & 0x8000 ? v - 0x10000 : v
  }
  return out
}

const EARLIEST = Date.UTC(1990, 0, 1)

export interface EcgInput {
  id: string | null; start: number; hz: number; unitUv: number; lead: string; source: EcgSource; device: string | null
  note: string; leadOff: number; samples: Int16Array
}

/** A strip as sent (POST /api/v1/ecg), checked: up to 10 minutes, 100–1000 Hz. */
export function checkEcg(body: unknown, now = Date.now()): { ok: true; e: EcgInput } | { ok: false; field: string; problem: string } {
  if (typeof body !== 'object' || body === null) return { ok: false, field: '', problem: 'a strip must be an object' }
  const b = body as Record<string, unknown>
  if (b.id !== undefined && (typeof b.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.id))) return { ok: false, field: 'id', problem: 'id must be a uuid' }
  if (!Number.isInteger(b.start) || (b.start as number) < EARLIEST || (b.start as number) > now + 10 * 60_000) return { ok: false, field: 'start', problem: 'start must be a time in epoch milliseconds, not in the future' }
  if (typeof b.hz !== 'number' || !(b.hz >= 100 && b.hz <= 1000)) return { ok: false, field: 'hz', problem: 'hz from 100 to 1000' }
  if (typeof b.unitUv !== 'number' || !(b.unitUv > 0 && b.unitUv <= 100)) return { ok: false, field: 'unitUv', problem: 'unitUv over 0, up to 100' }
  const source = b.source ?? 'import'
  if (!ECG_SOURCES.includes(source as EcgSource)) return { ok: false, field: 'source', problem: `source must be one of ${ECG_SOURCES.join(', ')}` }
  if (typeof b.samples !== 'string') return { ok: false, field: 'samples', problem: 'samples must be base64 int16' }
  let samples: Int16Array
  try { samples = decodeSamples(b.samples) } catch { return { ok: false, field: 'samples', problem: 'samples must be base64 int16' } }
  if (samples.length < b.hz * 5 || samples.length > b.hz * 600) return { ok: false, field: 'samples', problem: 'from 5 seconds to 10 minutes of samples' }
  const leadOff = b.leadOff == null ? 0 : Number(b.leadOff)
  if (!(leadOff >= 0 && leadOff <= 1)) return { ok: false, field: 'leadOff', problem: 'leadOff from 0 to 1' }
  return {
    ok: true,
    e: {
      id: (b.id as string | undefined)?.toLowerCase() ?? null, start: b.start as number, hz: b.hz, unitUv: b.unitUv,
      lead: String(b.lead ?? 'I').slice(0, 10), source: source as EcgSource, device: b.device ? String(b.device).slice(0, 80) : null,
      note: String(b.note ?? '').slice(0, 500), leadOff, samples,
    },
  }
}
