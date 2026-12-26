import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { analyseEcg, checkEcg, decodeSamples, encodeSamples } from './ecg.ts'

// 30 s of three MIT-BIH Arrhythmia Database records (PhysioNet, ODC-By 1.0; core/fixtures/mitdb/README.md), with the
// beats cardiologists annotated: 100 clean and regular, 105 noisy, 119 with ventricular ectopic beats
type Rec = { record: string; hz: number; unitUv: number; samples: number[]; beats: number[]; ventricular: number[] }
const rec = (r: string): Rec => JSON.parse(fs.readFileSync(new URL(`./fixtures/mitdb/${r}.json`, import.meta.url), 'utf8'))

/** Linear resampling, to try the same beats at the ESP32's 500 Hz and the Polar H10's 130 Hz. */
function resample(x: number[], from: number, to: number): number[] {
  const n = Math.floor(x.length * to / from), out: number[] = []
  for (let i = 0; i < n; i++) {
    const t = i * from / to, j = Math.floor(t), f = t - j
    out.push(Math.round(x[j] * (1 - f) + (x[Math.min(x.length - 1, j + 1)] ?? x[j]) * f))
  }
  return out
}

/** Found against annotated, within 150 ms (the usual tolerance for QRS detectors): sensitivity and positive predictivity. */
function score(found: number[], truth: number[], hz: number) {
  const tol = 0.15 * hz
  const used = new Set<number>()
  let tp = 0
  for (const t of truth) {
    const m = found.findIndex((f, i) => !used.has(i) && Math.abs(f - t) <= tol)
    if (m >= 0) { used.add(m); tp++ }
  }
  return { se: tp / truth.length, ppv: found.length ? tp / found.length : 0 }
}

for (const [r, min] of [['100', 0.99], ['105', 0.9], ['119', 0.97]] as const) {
  test(`MIT-BIH ${r}: the annotated beats are found, at 360, 500 and 130 Hz`, () => {
    const d = rec(r)
    for (const hz of [360, 500, 130]) {
      const samples = hz === d.hz ? d.samples : resample(d.samples, d.hz, hz)
      const truth = d.beats.map(b => Math.round(b * hz / d.hz))
      const s = analyseEcg(samples, hz, d.unitUv)
      const { se, ppv } = score(s.peaks, truth, hz)
      assert.ok(se >= min && ppv >= min, `${r} at ${hz} Hz: sensitivity ${se.toFixed(3)}, predictivity ${ppv.toFixed(3)}`)
    }
  })
}

test('the numbers of a clean, regular strip', () => {
  const d = rec('100')
  const s = analyseEcg(d.samples, d.hz, d.unitUv)
  // 38 beats in 30 s (the annotations): about 75 a minute
  const annotated = d.beats.slice(1).map((b, i) => (b - d.beats[i]) * 1000 / d.hz)
  const expected = 60000 / (annotated.reduce((a, b) => a + b, 0) / annotated.length)
  assert.ok(s.hr !== null && Math.abs(s.hr - expected) <= 2, `hr ${s.hr}, annotated ${expected.toFixed(1)}`)
  assert.equal(s.quality, 'good')
  assert.ok(s.rmssd !== null && s.rmssd > 0 && s.rmssd < 200)
  assert.ok(s.sdnn !== null && s.sdnn > 0)
})

test('ectopic beats: counted off the rhythm, out of the variability, and the signal still clean', () => {
  const d = rec('119')
  const s = analyseEcg(d.samples, d.hz, d.unitUv)
  assert.equal(s.beats, d.beats.length)
  // 7 ventricular beats: their intervals off the rhythm, but the strip is a clean one
  assert.ok(s.offRhythm >= d.ventricular.length, `off rhythm ${s.offRhythm}`)
  assert.notEqual(s.quality, 'poor')
  assert.ok(s.rmssd !== null)
  // A regular strip has (almost) none
  assert.ok(analyseEcg(rec('100').samples, 360, 5).offRhythm <= 1)
})

test('noise is not a strip: no beats alike, poor however many it seems to have', () => {
  let seed = 7
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  const noise = Array.from({ length: 500 * 20 }, () => Math.round((rnd() - 0.5) * 400))
  const s = analyseEcg(noise, 500, 1)
  assert.equal(s.quality, 'poor', `sqi ${s.sqi}, beats ${s.beats}`)
  assert.ok(analyseEcg(rec('105').samples, 360, 5).sqi >= 0.8)
})

test('nothing to read: a flat line, noise, too short', () => {
  const flat = new Array(500 * 10).fill(0)
  assert.equal(analyseEcg(flat, 500, 1).beats, 0)
  assert.equal(analyseEcg(flat, 500, 1).quality, 'poor')
  assert.equal(analyseEcg(flat, 500, 1).hr, null)
  // Electrodes off for most of it
  const d = rec('100')
  assert.equal(analyseEcg(d.samples, d.hz, d.unitUv, 0.5).quality, 'poor')
  assert.equal(analyseEcg(new Array(500).fill(0), 500, 1).beats, 0)
})

test('samples through the api: base64 int16, checked', () => {
  const s = Int16Array.from([0, 1, -1, 32767, -32768, 1234, -4321])
  assert.deepEqual(Array.from(decodeSamples(encodeSamples(s))), Array.from(s))
  assert.deepEqual(Array.from(decodeSamples(encodeSamples([40000, -40000]))), [32767, -32768])
  const ok = checkEcg({ start: Date.UTC(2026, 11, 26), hz: 500, unitUv: 1.2, source: 'esp32', samples: encodeSamples(new Array(500 * 30).fill(0)) })
  assert.ok(ok.ok)
  const bad = (b: object, field: string) => { const r = checkEcg({ start: Date.UTC(2026, 11, 26), hz: 500, unitUv: 1.2, samples: encodeSamples(new Array(5000).fill(0)), ...b }); assert.equal(r.ok ? '' : r.field, field) }
  bad({ hz: 50 }, 'hz')
  bad({ unitUv: 0 }, 'unitUv')
  bad({ source: 'apple' }, 'source')
  bad({ samples: encodeSamples(new Array(100).fill(0)) }, 'samples')
  bad({ start: Date.now() + 3600_000 }, 'start')
  bad({ leadOff: 2 }, 'leadOff')
})
