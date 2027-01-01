// The copy of a server's account on a device: it answers without the server, what changes meanwhile goes up when it is
// back, and two devices end up the same. Against the real api, with a line that can be cut.

import fs from 'node:fs'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ApiError, makeApi, type Api, type Call } from '../endpoints.ts'
import { draftOf, type Kept } from './kept.ts'
import { memoryKv, type Kv } from './kv.ts'
import { createLocal } from './local.ts'
import { createReplica } from './replica.ts'
import { joinAccount } from './sync.ts'
import { decodeSamples, encodeSamples } from '../../../core/ecg.ts'
// @ts-expect-error: the api's own test helper, plain JS
import { start } from '../../../api/test/helpers.js'

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
const tz = 'UTC', BAND = 'H59_0A1B'
const now = Date.now()
/** Midnight UTC, that many days ago. */
const midnight = (ago: number) => Math.floor(now / DAY) * DAY - ago * DAY
const dayAgo = (ago: number) => new Date(midnight(ago)).toISOString().slice(0, 10)

// Made up, all of it
const weight = (ago: number, kg = 70, ref: string | null = `mi-${ago}`) => ({ type: 'weight' as const, at: midnight(ago) + 8 * HOUR, tz, value: { kg, impedance: 500 }, source: 'ble' as const, sourceRef: ref })
const pressure = (ago: number) => ({ type: 'bp' as const, at: midnight(ago) + 9 * HOUR, tz, value: { sys: 120, dia: 80 }, source: 'manual' as const })
const ride = (ago: number, over: object = {}) => ({ sport: 'ride' as const, start: midnight(ago) + 10 * HOUR, end: midnight(ago) + 11 * HOUR, source: 'healthconnect' as const, sourceRef: `hc-${ago}`, origin: 'com.example.rides', kcal: 400, ...over })
/** The pulse of a day: one every [every] minutes of those hours. */
const pulse = (ago: number, from = 0, to = 6, bpm = 60, device = BAND) => ({
  device, metric: 'hr' as const, tz, points: Array.from({ length: (to - from) * 6 }, (_, i): [number, number] => [midnight(ago) / MIN + from * 60 + i * 10, bpm + (i % 5)]),
})
const night = (ago: number, hours = 7, from = 0) => ({ start: midnight(ago) + from * HOUR, end: midnight(ago) + (from + hours) * HOUR, tz, device: BAND, stages: [[60 * hours - 60, 'light'], [60, 'deep']] as [number, 'light' | 'deep'][] })
const report = { date: '2026-11-03', title: 'Check-up', note: '', source: 'manual' as const, results: [{ name: 'Glucose', value: 90, unit: 'mg/dL' }] as any }
const mitdb = JSON.parse(fs.readFileSync(new URL('../../../core/fixtures/mitdb/100.json', import.meta.url), 'utf8'))
const strip = (ago: number) => ({ start: midnight(ago) + 12 * HOUR, hz: mitdb.hz, unitUv: mitdb.unitUv, source: 'esp32' as const, samples: encodeSamples(mitdb.samples) })

let t: any
let as: (path: string, init?: object) => Promise<{ status: number; body: any }>
beforeEach(async () => { t = await start(); as = t.signedIn('toni') })
afterEach(() => t.stop())
const get = async (path: string) => (await as(`/api/v1/${path}`)).body

type Line = 'up' | 'cut' | 'proxy' | 'signed-out' | 'old'
/** A device signed in to the server. [kv] kept from before: the app opened again. [kept]: the server's last answers, as api.ts keeps them. */
function device({ kv = memoryKv(), everything = true, kept, is = 'up' }: { kv?: Kv; everything?: boolean; kept?: Kept[]; is?: Line } = {}) {
  const line = { is, log: [] as string[], after: null as null | ((method: string, path: string) => void) }
  const remote: Call = async (method, path, body) => {
    line.log.push(`${method} ${path.replace(/\?.*/, '')}`)
    if (line.is === 'cut') throw new TypeError('Failed to fetch')
    if (line.is === 'proxy') throw new ApiError(502, 'bad-response', 'HTTP 502')
    if (line.is === 'signed-out') throw new ApiError(401, 'signed-out', 'not signed in')
    if (line.is === 'old' && path.startsWith('/api/v1/sync')) throw new ApiError(404, 'not-found', 'no such route')
    const r = await as(path, { method, body })
    line.after?.(method, path)
    if (r.status < 200 || r.status >= 300) throw new ApiError(r.status, r.body?.code ?? 'error', r.body?.error ?? '', r.body?.field)
    return r.body
  }
  const arrived: object[] = []
  // Nothing goes up by itself in the tests: they say when
  const ask: Call = async <T,>(method: string, path: string, body?: unknown) => {
    const data = await remote<T>(method, path, body)
    if (kept && method === 'GET') keep(kept, path, data)
    return data
  }
  const replica = createReplica({ open: () => kv, remote, ask, kept: async () => structuredClone(kept ?? []), everything: () => everything, arriving: o => arrived.push(o), delayMs: 1e8 })
  replica.open('u_toni')
  return { kv, line, replica, arrived, api: makeApi(replica.call) }
}
type Device = ReturnType<typeof device>
let tick = now
const keep = (kept: Kept[], path: string, data: unknown) => { kept.splice(0, Infinity, ...kept.filter(x => x.path !== path), { path, at: (tick = Math.max(tick + 1, Date.now())), data: structuredClone(data) }) }
const until = async (f: () => boolean | Promise<boolean>) => { for (let i = 0; i < 300 && !(await f()); i++) await new Promise(r => setTimeout(r, 10)); expect(await f()).toBe(true) }
const wait = (ms = 15) => new Promise(r => setTimeout(r, ms))
/** In step, with nothing left to send; and then nothing more is said. */
async function settled(...devices: Device[]) {
  for (const d of [...devices, ...devices]) expect(await d.replica.sync()).toMatchObject({ state: 'ok', waiting: 0 })
  for (const d of devices) {
    await until(async () => d.line.log.length === (await wait(30), d.line.log.length))
    d.line.log.length = 0
    await d.replica.sync()
    expect(d.line.log).toEqual(['GET /api/v1/sync'])
  }
}

/** What a screen could show of an account: to compare a device's with the server's. */
async function shown(api: Api) {
  const plain = (x: any): any => JSON.parse(JSON.stringify(x, (k, v) => (['updatedAt', 'createdAt', 'age'].includes(k) ? undefined : v)))
  const ids = (l: { id: string }[]) => [...l].sort((a, b) => (a.id < b.id ? -1 : 1))
  return plain({
    profile: await api.profile(), measurements: ids((await api.measurements({ limit: 1000 })).measurements), sessions: ids((await api.sessions({ limit: 1000 })).sessions),
    labs: ids((await api.labs()).reports), ecg: ids((await api.ecgStrips()).strips), daily: (await api.daily()).days, curves: (await api.curves({ all: true })).curves,
    sleeps: ids((await api.allSleeps()).sleeps), nights: await api.nights(), vitals: await api.vitals(),
  })
}
const server = () => makeApi(async <T,>(method: string, path: string, body?: unknown) => (await as(path, { method, body })).body as T)
const alike = async (...devices: Device[]) => { const there = await shown(server()); for (const d of devices) expect(await shown(d.api)).toEqual(there); return there }

describe('without the server', () => {
  for (const down of ['cut', 'proxy'] as const) {
    test(`everything is still there when the app opens again (${down})`, async () => {
      const a = device()
      await a.replica.sync()
      await a.api.saveProfile({ heightCm: 170, sex: 'f', birthDate: '1990-01-01' })
      await a.api.addMeasurements([weight(1), weight(2), pressure(1)])
      await a.api.addSessions([ride(1)])
      await a.api.saveDaily([{ day: dayAgo(1), steps: 8000, activeKcal: 300 }])
      await a.api.saveCurves([pulse(1)])
      await a.api.addSleeps([night(1)])
      await a.api.addLab(report)
      const ecg = await a.api.addEcg(strip(1))
      await settled(a)
      const there = await alike(a)
      expect(there.measurements).toHaveLength(3)
      expect(there.nights.nights).toHaveLength(1)

      const b = device({ kv: a.kv })
      b.line.is = down
      expect(await shown(b.api)).toEqual(there)
      expect(Array.from(decodeSamples((await b.api.ecgStrip(ecg.id)).samples))).toEqual(mitdb.samples)
      expect((await b.api.summary()).weight).toBeTruthy()
      expect((await b.replica.sync()).state).toBe(down === 'cut' ? 'offline' : 'error')
    })
  }

  test('what is done meanwhile is kept and goes up when it is back, once', async () => {
    const a = device()
    await a.replica.sync()
    const before = await a.api.addMeasurement(pressure(3))
    const lab = await a.api.addLab(report)
    const old = await a.api.addMeasurement(weight(4))
    await a.api.saveCurves([pulse(1, 0, 3)])
    await a.replica.sync()
    a.line.is = 'cut'

    const made = await a.api.addMeasurement(weight(1))
    await a.api.updateMeasurement(made.id, { note: 'After a run' })
    await a.api.updateMeasurement(before.id, { note: 'Calm' })
    await a.api.deleteMeasurement(old.id)
    await a.api.saveProfile({ goalWeightKg: 68 })
    await a.api.saveLab(lab.id, { ...report, title: 'Yearly' })
    await a.api.saveCurves([pulse(1, 3, 6)])
    await a.api.addSleeps([night(1)])
    const ecg = await a.api.addEcg(strip(1))
    await a.api.noteEcg(ecg.id, 'Lying down')
    const off = await a.replica.sync()
    expect([off.state, off.waiting]).toEqual(['offline', 8])

    // The app closed and opened, still without the server
    const b = device({ kv: a.kv })
    b.line.is = 'cut'
    expect((await b.api.measurements({ type: 'weight' })).measurements.map(m => m.note)).toEqual(['After a run'])
    b.line.is = 'up'
    await settled(b)
    const there = await alike(b)
    expect(there.measurements.map((m: any) => m.note).sort()).toEqual(['After a run', 'Calm'])
    expect(there.profile.goalWeightKg).toBe(68)
    expect(there.labs[0].title).toBe('Yearly')
    expect(there.ecg[0].note).toBe('Lying down')
    expect(there.curves.map((c: any) => c.n)).toEqual([36])
    expect(there.sleeps).toHaveLength(1)
  })

  test('an answer lost on the way does not make a second one', async () => {
    const a = device()
    await a.replica.sync()
    a.line.is = 'cut'
    const r = await a.api.addMeasurement(pressure(1))
    await a.api.addSessions([ride(1)])
    await a.api.addLab(report)
    await a.api.addSleeps([night(1)])
    await a.api.saveCurves([pulse(1)])
    a.line.is = 'up'
    for (const path of ['measurements', 'sessions', 'labs', 'sleeps', 'curves']) {
      a.line.after = (method, p) => { if (method !== 'GET' && p === `/api/v1/${path}`) throw new TypeError('Failed to fetch') }
      expect((await a.replica.sync()).state).toBe('offline')
    }
    a.line.after = null
    await a.api.updateMeasurement(r.id, { note: 'Later' })
    await settled(a)
    const there = await alike(a)
    expect(there.measurements.map((m: any) => m.note)).toEqual(['Later'])
    expect([there.sessions.length, there.labs.length, there.sleeps.length, there.curves.length]).toEqual([1, 1, 1, 1])
  })

  test('a session that ended keeps everything and says so', async () => {
    const a = device()
    await a.replica.sync()
    a.line.is = 'signed-out'
    await a.api.addMeasurement(pressure(1))
    const s = await a.replica.sync()
    expect([s.state, s.waiting]).toEqual(['refused', 1])
    expect((await a.api.measurements()).measurements).toHaveLength(1)
    a.line.is = 'up'
    await settled(a)
    expect((await get('measurements')).measurements).toHaveLength(1)
  })

  test('before there is a whole copy, what is measured is kept too, and goes up next to what was there', async () => {
    await as('/api/v1/measurements', { method: 'POST', body: weight(5) })
    const a = device()
    a.line.is = 'proxy'
    await a.replica.sync()
    await expect(a.api.measurements()).rejects.toMatchObject({ status: 502 })
    const r = await a.api.addMeasurement(pressure(1))
    a.line.is = 'up'
    await settled(a)
    const there = await alike(a)
    expect(there.measurements).toHaveLength(2)
    expect(there.measurements.map((m: any) => m.id)).toContain(r.id)
  })
})

test('measured while the first copy is on its way: it is in it', async () => {
  const a = device()
  let m: any
  a.line.after = (_, path) => { if (path.startsWith('/api/v1/sync')) { a.line.after = null; m = a.api.addMeasurement(pressure(1)) } }
  await a.replica.sync()
  await a.api.deleteMeasurement((await m).id)
  await settled(a)
  expect((await alike(a)).measurements).toEqual([])
})

describe('the server decides what is the same', () => {
  test('the same weigh-in, session and night read by two phones without it: one of each, with the notes of both', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync(); await b.replica.sync()
    a.line.is = b.line.is = 'cut'
    const made: string[] = []
    for (const d of [a, b]) {
      await d.api.saveProfile({ units: 'metric' })
      made.push((await d.api.addMeasurement(weight(1))).id)
      await d.api.addSessions([ride(1, d === a ? {} : { kcal: 450 })])
      await d.api.addSleeps([night(1, d === a ? 4 : 7)])
      await d.api.saveCurves([pulse(1, d === a ? 0 : 2, d === a ? 4 : 6)])
      await wait()
    }
    await b.api.updateMeasurement(made[1], { note: 'By b' })
    a.line.is = b.line.is = 'up'
    await a.replica.sync(); await b.replica.sync()
    expect((await get('measurements')).measurements.map((m: any) => [m.id, m.note])).toEqual([[made[0], 'By b']])
    // By its old id, an open screen still reaches it
    await b.api.updateMeasurement(made[1], { note: 'By b, again' })
    await settled(a, b)
    const there = await alike(a, b)
    expect(there.measurements.map((m: any) => [m.id, m.note])).toEqual([[made[0], 'By b, again']])
    expect(there.sessions.map((s: any) => s.kcal)).toEqual([450])
    expect(there.sleeps.map((s: any) => (s.end - s.start) / HOUR)).toEqual([7])
    expect(there.curves.map((c: any) => c.n)).toEqual([36])
  })

  test('what the server will not take (a night deleted there) goes from here, without a loop', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync()
    b.line.is = 'cut'
    const { ids } = await a.api.addSleeps([night(1)])
    await a.replica.sync()
    await a.api.deleteSleeps(ids as string[])
    await a.replica.sync()
    await b.api.addSleeps([night(1)])
    b.line.is = 'up'
    await settled(b, a)
    const there = await alike(a, b)
    expect(there.sleeps).toEqual([])
  })

  test('a run of Health Connect and the same one from its own app: the app\'s', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync(); await b.replica.sync()
    a.line.is = b.line.is = 'cut'
    await a.api.addSessions([ride(1, { sport: 'run', appRef: 'openrunning:1', origin: 'com.toniheredia.openrunning' })])
    await b.api.addSessions([ride(1, { sport: 'run', appRef: 'openrunning:1', source: 'openrunning', sourceRef: '1', origin: null })])
    a.line.is = b.line.is = 'up'
    await settled(a, b)
    expect((await alike(a, b)).sessions.map((s: any) => s.source)).toEqual(['openrunning'])
  })

  test('two stretches a band has joined: the other one does not come back from anywhere', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync()
    await a.api.addSleeps([night(1, 2), night(1, 3, 3)])
    await settled(a, b)
    expect((await alike(a, b)).sleeps).toHaveLength(2)
    await a.api.addSleeps([night(1, 6)])
    await a.replica.sync()
    await settled(b, a)
    expect((await alike(a, b)).sleeps).toHaveLength(1)
    // And the same when it is the server that joins them: one read by each
    a.line.is = b.line.is = 'cut'
    await a.api.addSleeps([night(3, 2)]); await b.api.addSleeps([night(3, 2), night(3, 2, 3)]); await a.api.addSleeps([night(3, 6)])
    a.line.is = b.line.is = 'up'
    await settled(a, b)
    const there = await alike(a, b)
    expect(there.sleeps.filter((s: any) => s.day === dayAgo(3)).map((s: any) => (s.end - s.start) / HOUR)).toEqual([6])
  })

  test('the profile changed here: the composition is worked out again on both sides, and only the profile goes up', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync()
    await a.api.addMeasurements([weight(1), weight(2)])
    await a.replica.sync(); await b.replica.sync()
    a.line.is = 'cut'
    await a.api.saveProfile({ heightCm: 180, sex: 'm', birthDate: '1990-01-01' })
    expect((await a.api.measurements()).measurements[0].value).toHaveProperty('fatPct')
    expect((await a.replica.sync()).waiting).toBe(1)
    a.line.is = 'up'; a.line.log.length = 0
    await a.replica.sync()
    expect(a.line.log.filter(x => !x.startsWith('GET'))).toEqual(['PUT /api/v1/profile'])
    await settled(a, b)
    await alike(a, b)
  })
})

describe('deleting, and undoing it', () => {
  test('undone without the server, or on the other device: it is back everywhere', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync()
    const m = await a.api.addMeasurement(weight(1))
    const s = (await a.api.addSessions([ride(1)])).sessions[0]
    const lab = await a.api.addLab(report)
    const ecg = await a.api.addEcg(strip(1))
    const [sleep] = (await a.api.addSleeps([night(1)])).ids as string[]
    await settled(a, b)
    const whole = await alike(a, b)

    const remove = async (d: Device) => { await d.api.deleteMeasurement(m.id); await d.api.deleteSessions([s.id]); await d.api.deleteLabs([lab.id]); await d.api.deleteEcg([ecg.id]); await d.api.deleteSleeps([sleep]) }
    const undo = async (d: Device) => { await d.api.restoreMeasurements([m.id]); await d.api.restoreSessions([s.id]); await d.api.restoreLabs([lab.id]); await d.api.restoreEcg([ecg.id]); await d.api.restoreSleeps([sleep]) }

    // Before it goes up: as if nothing
    a.line.is = 'cut'
    await remove(a); await undo(a)
    a.line.is = 'up'
    await settled(a, b)
    expect(await alike(a, b)).toEqual(whole)

    await remove(a)
    await settled(a, b)
    const gone = await alike(a, b)
    for (const kind of ['measurements', 'sessions', 'labs', 'ecg', 'sleeps']) expect(gone[kind]).toEqual([])

    // Read again from its source, it does not come back; undone on the other device, without the server, it does
    b.line.is = 'cut'
    await b.api.addMeasurement(weight(1)); await b.api.addSessions([ride(1)]); await b.api.addSleeps([night(1)])
    expect((await b.replica.sync()).waiting).toBe(0)
    await undo(b)
    expect((await b.api.measurements()).measurements).toHaveLength(1)
    b.line.is = 'up'
    await settled(b, a)
    expect(await alike(a, b)).toEqual(whole)
  })

  test('changed here, deleted there: it is gone. Deleted here, changed there: gone too', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync()
    const [x, y] = [await a.api.addMeasurement(pressure(1)), await a.api.addMeasurement(pressure(2))]
    await settled(a, b)
    await a.api.deleteMeasurement(x.id); await a.api.updateMeasurement(y.id, { note: 'Mine' }); await a.replica.sync()
    await b.api.updateMeasurement(x.id, { note: 'Too late' }); await b.api.deleteMeasurement(y.id)
    await settled(b, a)
    expect((await alike(a, b)).measurements).toEqual([])
  })

  test('deleted there, and measured and noted here before knowing it: deleted, and it stops nothing', async () => {
    const [a, b] = [device(), device()]
    b.line.is = 'cut'
    await a.replica.sync(); await b.replica.sync()
    await a.api.deleteMeasurement((await a.api.addMeasurement(weight(1))).id)
    await a.replica.sync()
    const m = await b.api.addMeasurement({ ...weight(1), note: 'Here' })
    await b.api.addMeasurement(pressure(1))
    expect(m.note).toBe('Here')
    b.line.is = 'up'
    await settled(b, a)
    expect((await alike(a, b)).measurements.map((x: any) => x.type)).toEqual(['bp'])
  })

  test('made and deleted without the server: nothing goes up, unless its source would give it again', async () => {
    const a = device()
    await a.replica.sync()
    a.line.is = 'cut'
    await a.api.deleteMeasurement((await a.api.addMeasurement(pressure(1))).id)
    await a.api.deleteMeasurement((await a.api.addMeasurement(weight(1))).id)
    a.line.is = 'up'
    await settled(a)
    expect((await alike(a)).measurements).toEqual([])
    // Another phone reads the scale's memory: deleted is deleted
    expect((await as('/api/v1/measurements', { method: 'POST', body: weight(1) })).status).toBeLessThan(300)
    expect((await get('measurements')).measurements).toEqual([])
  })
})

describe('two devices', () => {
  test('different fields of the same thing: both stay; the same one: the later', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync()
    const r = await a.api.addMeasurement(pressure(1))
    const lab = await a.api.addLab(report)
    await settled(a, b)
    await a.api.updateMeasurement(r.id, { note: 'From A' })
    await a.api.saveProfile({ heightCm: 170, goalWeightKg: 60 })
    await a.api.saveLab(lab.id, { ...report, title: 'First' })
    await wait()
    await b.api.updateMeasurement(r.id, { value: { sys: 130, dia: 85 } })
    await b.api.saveProfile({ sex: 'f', goalWeightKg: 65 })
    await b.api.saveLab(lab.id, { ...report, title: 'Second' })
    await wait()
    // The later one goes up first: the earlier one doesn't go over it
    await b.replica.sync(); await a.replica.sync()
    await settled(a, b)
    const there = await alike(a, b)
    expect(there.measurements[0]).toMatchObject({ note: 'From A', value: { sys: 130, dia: 85 } })
    expect(there.profile).toMatchObject({ heightCm: 170, sex: 'f', goalWeightKg: 65 })
    expect(there.labs[0].title).toBe('Second')
  })

  test('the same hours of a band read later elsewhere stay, and each adds what the other lacks', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync(); await b.replica.sync()
    a.line.is = b.line.is = 'cut'
    await a.api.saveCurves([pulse(1, 0, 4, 60)])
    await wait()
    await b.api.saveCurves([pulse(1, 2, 6, 80)])
    await wait()
    a.line.is = b.line.is = 'up'
    await b.replica.sync(); await a.replica.sync()
    await settled(a, b)
    const points = (await alike(a, b)).curves[0].points as [number, number][]
    expect(points).toHaveLength(36)
    expect(points.slice(0, 12).every(p => p[1] < 70) && points.slice(12).every(p => p[1] >= 80)).toBe(true)
  })

  test('a quarter of an hour of steps read before it was over does not go over the whole one, whoever arrives first', async () => {
    const steps = (ago: number, n: number) => ({ device: BAND, metric: 'steps' as const, tz, points: [[midnight(ago) / MIN + 600, n]] as [number, number][] })
    const [a, b] = [device(), device()]
    await a.replica.sync(); await b.replica.sync()
    a.line.is = b.line.is = 'cut'
    await a.api.saveCurves([steps(1, 100), steps(2, 400)]); await a.api.saveDaily([{ day: dayAgo(1), steps: 3000, activeKcal: null }, { day: dayAgo(2), steps: 9000, activeKcal: null }])
    await wait()
    await b.api.saveCurves([steps(1, 400), steps(2, 100)]); await b.api.saveDaily([{ day: dayAgo(1), steps: 9000, activeKcal: null }, { day: dayAgo(2), steps: 3000, activeKcal: null }])
    await wait()
    a.line.is = b.line.is = 'up'
    await settled(a, b)
    const there = await alike(a, b)
    expect(there.curves.map((c: any) => c.sum)).toEqual([400, 400])
    expect(there.daily.map((d: any) => d.steps)).toEqual([9000, 9000])
  })

  test('something new is said once, and where Health Connect had gone past it', async () => {
    const [a, b] = [device(), device()]
    await settled(a, b)
    await a.api.addMeasurement(pressure(1))
    await a.replica.sync()
    const v = b.replica.version()
    await b.replica.sync()
    expect(b.replica.version()).toBe(v + 1)
    expect(b.arrived).toEqual([{ measurements: (await get('measurements')).measurements[0].updatedAt }])
    await b.replica.sync()
    expect(b.replica.version()).toBe(v + 1)
  })
})

describe('a band forgotten', () => {
  const fillUp = async (d: Device) => { await d.api.saveCurves([pulse(1), pulse(2), pulse(1, 0, 6, 70, 'Other')]); await d.api.addSleeps([night(1)]) }
  test('with its data: it goes from every device and does not come back; another band stays', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync()
    await fillUp(a)
    await settled(a, b)
    a.line.is = 'cut'
    expect(await a.api.deleteBandData(BAND)).toEqual({ curves: 2, sleeps: 1 })
    expect((await a.replica.sync()).waiting).toBe(1)
    a.line.is = 'up'
    await a.replica.sync()
    await settled(b, a)
    const there = await alike(a, b)
    expect([there.curves.map((c: any) => c.device), there.sleeps]).toEqual([['Other'], []])
    expect(await b.kv.keys('points')).toHaveLength(1)
  })

  test('and read anew since, without the server: what it gives now is kept', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync()
    await fillUp(a)
    await settled(a, b)
    a.line.is = 'cut'
    await a.api.deleteBandData(BAND)
    await wait()
    await a.api.saveCurves([pulse(1, 5, 6)]); await a.api.addSleeps([night(1, 7)])
    a.line.is = 'up'
    await settled(a, b)
    const there = await alike(a, b)
    expect(there.curves.filter((c: any) => c.device === BAND).map((c: any) => [c.day, c.n])).toEqual([[dayAgo(1), 6]])
    expect(there.sleeps).toHaveLength(1)
  })
})

test('a band forgotten without the server, and read meanwhile by another phone: what that one read stays', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(now - 2 * HOUR)
    const [a, b] = [device(), device()]
    await a.replica.sync()
    await a.api.saveCurves([pulse(2)])
    await settled(a, b)
    vi.setSystemTime(now - HOUR)
    a.line.is = 'cut'
    await a.api.deleteBandData(BAND)
    vi.setSystemTime(now)
    await b.api.saveCurves([pulse(1)])
    await b.replica.sync()
    a.line.is = 'up'
    await settled(a, b)
    expect((await alike(a, b)).curves.map((c: any) => c.day)).toEqual([dayAgo(1)])
  } finally { vi.useRealTimers() }
})

describe('the server', () => {
  test('an older backup put back: what it lost goes up again, and what it has older is brought up to date', async () => {
    const [a, b] = [device(), device()]
    await a.replica.sync()
    const kept = await a.api.addMeasurement(pressure(5))
    await a.api.saveCurves([pulse(3, 0, 2)])
    await a.replica.sync()
    const at = t.db.prepare('SELECT updated_at FROM measurements').get().updated_at
    const points = t.db.prepare('SELECT * FROM curves').get()
    await wait()
    await a.api.updateMeasurement(kept.id, { note: 'After the backup' })
    await a.api.saveProfile({ heightCm: 171 })
    await a.api.addMeasurement(weight(1)); await a.api.addSessions([ride(1)]); await a.api.addLab(report); await a.api.addEcg(strip(1))
    await a.api.saveDaily([{ day: dayAgo(1), steps: 8000, activeKcal: null }])
    await a.api.saveCurves([pulse(3, 2, 6), pulse(1)]); await a.api.addSleeps([night(1)])
    await settled(a, b)
    const whole = await alike(a, b)

    for (const x of ['sessions', 'lab_reports', 'ecg_strips', 'daily_activity', 'sleeps']) t.db.exec(`DELETE FROM ${x}`)
    t.db.prepare('DELETE FROM measurements WHERE id <> ?').run(kept.id)
    t.db.prepare(`UPDATE measurements SET note = '', updated_at = ?`).run(at)
    t.db.prepare('DELETE FROM curves WHERE day <> ?').run(points.day)
    t.db.prepare('UPDATE curves SET points = ?, n = ?, min = ?, max = ?, avg = ?, sum = ?, updated_at = ?').run(points.points, points.n, points.min, points.max, points.avg, points.sum, points.updated_at)
    t.db.prepare('UPDATE profiles SET height_cm = NULL, updated_at = ?').run(at)

    await a.replica.sync(); await a.replica.sync(); await b.replica.sync(); await b.replica.sync()
    await settled(a, b)
    expect(await alike(a, b)).toEqual(whole)
  })

  test('something it refuses stays here and does not stop the rest', async () => {
    const a = device()
    await a.replica.sync()
    const bad = await a.api.addLab(report)
    t.db.exec(`CREATE TRIGGER broken BEFORE INSERT ON lab_reports WHEN NEW.id = '${bad.id}' BEGIN SELECT RAISE(ABORT, 'broken'); END`)
    const good = await a.api.addLab({ ...report, title: 'Fine' })
    await a.api.addMeasurements([pressure(1), pressure(2)])
    for (let i = 0; i < 2; i++) expect(await a.replica.sync()).toMatchObject({ state: 'error', http: 500, waiting: 1 })
    expect((await get('labs')).reports.map((r: any) => r.id)).toEqual([good.id])
    expect((await get('measurements')).measurements).toHaveLength(2)
    expect((await a.api.labs()).reports).toHaveLength(2)
    t.db.exec('DROP TRIGGER broken')
    expect(await a.replica.retry()).toMatchObject({ state: 'ok', waiting: 0 })
    await alike(a)
  })

  test('an id that is someone else\'s there: another one', async () => {
    const a = device()
    await a.replica.sync()
    const m = await a.api.addMeasurement(pressure(1))
    const ana = t.signedIn('ana')
    await ana('/api/v1/measurements', { method: 'POST', body: { ...pressure(1), id: m.id } })
    await a.replica.sync()
    await settled(a)
    const there = await alike(a)
    expect(there.measurements).toHaveLength(1)
    expect(there.measurements[0].id).not.toBe(m.id)
    expect((await ana('/api/v1/measurements')).body.measurements).toHaveLength(1)
  })

  test('one from before the copy existed: the app works with it as it did', async () => {
    const a = device()
    a.line.is = 'cut'
    await a.replica.sync()
    await a.api.addMeasurement(pressure(2))
    a.line.is = 'old'
    expect((await a.replica.sync())).toMatchObject({ state: 'ok', waiting: 0 })
    expect((await get('measurements')).measurements).toHaveLength(1)
    await a.api.addMeasurement(pressure(1))
    await a.api.saveCurves([pulse(1)])
    expect((await get('measurements')).measurements).toHaveLength(2)
    expect((await a.api.measurements()).measurements).toHaveLength(2)
    expect((await a.api.curves()).curves).toHaveLength(1)
    // And once it is updated, the copy
    a.line.is = 'up'
    await settled(a)
    await alike(a)
  })
})

describe('what only the server does', () => {
  test('a Zepp Life file: what it leaves there comes by itself; without the server it says so and nothing is kept', async () => {
    const a = device()
    await a.replica.sync()
    const csv = 'time,weight,height,bmi,fatRate,bodyWaterRate,boneMass,metabolism,muscleRate,visceralFat\n2026-03-01 07:30:00+0000,70.5,170.0,24.4,null,null,null,null,null,null\n'
    a.line.is = 'cut'
    await expect(a.api.importZepp(csv, tz)).rejects.toThrow()
    await expect(a.api.links()).rejects.toThrow()
    a.line.is = 'up'
    expect((await a.api.importZepp(csv, tz)).created).toBe(1)
    await until(async () => (await a.api.measurements()).measurements.length === 1)
    await settled(a)
    await alike(a)
  })
})

describe('what weighs', () => {
  test('a browser tab brings only the points and samples of what is opened', async () => {
    const a = device()
    await a.replica.sync()
    await a.api.saveCurves([pulse(1), pulse(40), pulse(90)])
    await a.api.addSleeps([night(1)])
    const ecg = await a.api.addEcg(strip(1))
    await a.replica.sync()
    const b = device({ everything: false })
    await b.replica.sync()
    expect([await b.kv.keys('points'), await b.kv.keys('samples')]).toEqual([[], []])
    b.line.log.length = 0
    expect((await b.api.curves({ metric: 'hr', from: dayAgo(41), to: dayAgo(39) })).curves[0].points).toHaveLength(36)
    expect(await b.kv.keys('points')).toEqual([`hr|${dayAgo(40)}|${BAND}`])
    expect((await b.api.ecgStrip(ecg.id)).samples).toBeTruthy()
    b.line.is = 'cut'
    await b.replica.sync()
    expect((await b.api.curves({ metric: 'hr', from: dayAgo(41), to: dayAgo(39) })).curves[0].points).toHaveLength(36)
    expect((await b.api.ecgStrip(ecg.id)).samples).toBeTruthy()
    // What was never opened says that there is no server, instead of an empty chart; the rest goes without it
    await expect(b.api.curves({ metric: 'hr', from: dayAgo(91), to: dayAgo(89) })).rejects.toThrow('Failed to fetch')
    expect((await b.api.curves({ points: false })).curves).toHaveLength(3)
    expect((await b.api.nights()).nights).toHaveLength(1)
  })

  test('a phone brings them all by itself', async () => {
    const a = device()
    await a.replica.sync()
    await a.api.saveCurves([pulse(1), pulse(40), pulse(90)])
    await a.api.addEcg(strip(1))
    await a.replica.sync()
    const b = device()
    await b.replica.sync()
    await until(async () => (await b.kv.keys('points')).length === 3 && (await b.kv.keys('samples')).length === 1)
  })

  test('more of a day read here while its points are still on the server: all of them, on both sides', async () => {
    const a = device()
    await a.replica.sync()
    await a.api.saveCurves([pulse(1, 0, 3)])
    await a.replica.sync()
    const b = device({ everything: false })
    await b.replica.sync()
    b.line.is = 'cut'
    await b.api.saveCurves([pulse(1, 3, 6)])
    b.line.is = 'up'
    await settled(b, a)
    // What is here is drawn at once, and again with the rest when it comes
    const v = b.replica.version()
    await b.api.curves({ all: true })
    await until(() => b.replica.version() > v)
    expect((await alike(a, b)).curves.map((c: any) => c.n)).toEqual([36])
  })
})

test('leaving the account: its copy is another\'s no more, and with something to send it waits', async () => {
  const a = device()
  await a.replica.sync()
  a.line.is = 'cut'
  await a.api.addMeasurement(pressure(1))
  a.replica.close()
  expect(a.replica.status().state).toBe('none')
  await expect(a.api.measurements()).rejects.toThrow('Failed to fetch')
  a.line.is = 'up'
  await a.replica.open('u_toni')
  await settled(a)
  expect((await get('measurements')).measurements).toHaveLength(1)
})

describe('a phone left on its own, whose server comes back', () => {
  /** What was there before, and what was done on the phone alone. */
  async function apart() {
    const before = device()
    await before.replica.sync()
    await before.api.saveProfile({ units: 'imperial', compositionMethod: 'sun2003', heightCm: 170 })
    await before.api.addMeasurements([weight(5), weight(4)])
    await before.api.addSessions([ride(5)])
    await before.api.saveCurves([pulse(5)])
    await before.replica.sync()

    const local = createLocal(memoryKv())
    const alone = makeApi(local.call)
    await alone.saveProfile({ sex: 'f' })
    // The scale gives again a weigh-in the account had, and a new one; Health Connect, the session of then
    await alone.addMeasurements([weight(4), weight(1)])
    await alone.addSessions([ride(5), ride(1)])
    await alone.saveCurves([pulse(5), pulse(1)])
    await alone.addSleeps([night(1)])
    const ecg = await alone.addEcg(strip(1))
    await alone.addLab(report)
    const a = device()
    const join = () => joinAccount({ api: alone, local }, { api: a.api, replica: a.replica, userId: 'u_toni' })
    return { ...a, local, alone, ecg, join, whole: a }
  }
  const sizes = (x: any) => ['measurements', 'sessions', 'curves', 'sleeps', 'ecg', 'labs'].map(k => x[k].length)

  test('the old and the new are together, on the phone and on the server, once', async () => {
    const { local, alone, join, whole, ecg } = await apart()
    await join()
    expect(await local.hasData()).toBe(false)
    expect(sizes(await shown(whole.api))).toEqual([3, 2, 2, 1, 1, 1])
    await settled(whole)
    const there = await alike(whole)
    expect(sizes(there)).toEqual([3, 2, 2, 1, 1, 1])
    expect((await get(`ecg/${ecg.id}`)).samples).toBeTruthy()
    // What the phone never chose doesn't change what the account had
    expect(there.profile).toMatchObject({ units: 'imperial', compositionMethod: 'sun2003', heightCm: 170, sex: 'f' })

    // Another time on its own: only what is new
    await alone.addMeasurements([weight(1), weight(0.5)].slice(0, 1).concat([{ ...weight(2), sourceRef: 'mi-new' }]))
    await join()
    await settled(whole)
    expect((await alike(whole)).measurements).toHaveLength(4)
  })

  test('the server goes again half way: they are together here, and go up when it is back', async () => {
    const { line, replica, api, join, whole } = await apart()
    line.after = (_, path) => { if (path.startsWith('/api/v1/sync')) line.is = 'cut' }
    await join()
    expect((await api.measurements()).measurements).toHaveLength(3)
    expect((await replica.sync()).waiting).toBeGreaterThan(0)
    line.after = null; line.is = 'up'
    await settled(whole)
    expect(sizes(await alike(whole))).toEqual([3, 2, 2, 1, 1, 1])
  })

  for (const down of ['cut', 'proxy', 'signed-out'] as const) {
    test(`it does not answer after all (${down}): nothing moves`, async () => {
      const { line, local, alone, join } = await apart()
      line.is = down
      await expect(join()).rejects.toThrow()
      expect(await local.hasData()).toBe(true)
      expect((await alone.measurements()).measurements).toHaveLength(2)
    })
  }

  test('one from before the copy existed: straight to it', async () => {
    const { line, local, join } = await apart()
    line.is = 'old'
    await join()
    expect(await local.hasData()).toBe(false)
    expect(sizes(await shown(server()))).toEqual([3, 2, 2, 1, 1, 1])
  })
})

describe('updated with the server already down: no copy yet, only its last answers', () => {
  /** The app from before the copy: straight to the server, and what it answers is kept. */
  const before = (kept: Kept[]) => makeApi(async <T,>(method: string, path: string, body?: unknown) => {
    const r = await as(path, { method, body })
    if (r.status >= 300) throw new ApiError(r.status, r.body?.code, r.body?.error)
    if (method === 'GET') keep(kept, path, r.body)
    return r.body as T
  })
  /** What it asks for going through its screens. */
  async function look(api: Api) {
    const from = midnight(30), today = dayAgo(0), week = dayAgo(6)
    await Promise.all([api.profile(), api.summary(), api.vitals(), api.labs(), api.ecgStrips(), api.activity(tz), api.nights(dayAgo(30), today), api.energy(tz, dayAgo(28), today)])
    for (const type of ['weight', 'bp'] as const) await api.measurements({ type, from, to: now + DAY, limit: 1000 })
    await api.sessions({ from: midnight(6), limit: 1000 })
    for (const metric of ['steps', 'hr']) await api.curves({ metric, from: week, to: today })
  }
  const steps = (ago: number, each: number) => ({ device: BAND, metric: 'steps' as const, tz, points: [36, 40, 44].map((q): [number, number] => [midnight(ago) / MIN + q * 15, each]) })
  async function lived() {
    const kept: Kept[] = [], old = before(kept)
    await old.saveProfile({ heightCm: 170, sex: 'f', birthDate: '1990-01-01', goalWeightKg: 65 })
    await old.addMeasurements([weight(3, 71), weight(2, 70.5), pressure(3)])
    await old.addSessions([ride(3)]); await old.saveDaily([{ day: dayAgo(3), steps: 8000, activeKcal: 300, totalKcal: 2100 }])
    await old.saveCurves([pulse(3), steps(3, 400)]); await old.addSleeps([night(3)]); await old.addLab(report)
    const ecg = await old.addEcg(strip(3))
    await look(old)
    return { kept, old, ecg }
  }
  const TABLES = ['measurements', 'sessions', 'lab_reports', 'ecg_strips', 'daily_activity', 'sleeps', 'curves']
  /** The server's data as it is now, to be put back. */
  const backup = () => { const rows = TABLES.map(x => [x, t.db.prepare(`SELECT * FROM ${x}`).all()] as const); return () => {
    for (const x of TABLES) t.db.exec(`DELETE FROM ${x}`)
    for (const [x, list] of rows) for (const r of list) t.db.prepare(`INSERT INTO ${x} (${Object.keys(r)}) VALUES (${Object.keys(r).map(() => '?')})`).run(...Object.values(r) as any[])
  } }
  const plain = (x: any) => JSON.parse(JSON.stringify(x, (k, v) => (['updatedAt', 'age'].includes(k) ? undefined : v)))

  for (const down of ['cut', 'proxy', 'signed-out'] as const) {
    test(`what it knew is there, with what is added; back as it was, once (${down})`, async () => {
      const { kept, old } = await lived()
      const was = plain({ nights: await old.nights(), labs: await old.labs(), ecg: await old.ecgStrips(), profile: await old.profile(), summary: await old.summary(), energy: await old.energy(tz, dayAgo(3), dayAgo(3)) })
      const a = device({ kept, is: down })
      await a.replica.sync()
      expect(plain({ nights: await a.api.nights(), labs: await a.api.labs(), ecg: await a.api.ecgStrips(), profile: await a.api.profile(), summary: await a.api.summary(), energy: await a.api.energy(tz, dayAgo(3), dayAgo(3)) })).toEqual(was)
      // Days later, and asked for other dates than then
      await a.api.addMeasurements([weight(1, 70), pressure(1)])
      await a.api.addSessions([ride(1)]); await a.api.saveCurves([pulse(1)]); await a.api.addSleeps([night(1)])
      expect((await a.api.measurements({ type: 'weight', from: midnight(29), to: now })).measurements.map(m => (m.value as any).kg)).toEqual([70, 70.5, 71])
      expect((await a.api.measurements({ type: 'bp' })).measurements).toHaveLength(2)
      expect((await a.api.nights()).nights.map(n => n.day)).toEqual([dayAgo(3), dayAgo(1)])
      expect((await a.api.summary()).weight!.latest.value.kg).toBe(70)
      expect((await a.api.sessions()).sessions).toHaveLength(2)
      expect((await a.api.vitals()).metrics.find(m => m.metric === 'hr')!.day).toBe(dayAgo(1))
      a.line.is = 'up'
      await settled(a)
      const there = await alike(a)
      expect([there.measurements.length, there.sessions.length, there.nights.nights.length, there.labs.length, there.ecg.length, there.daily.length]).toEqual([5, 2, 2, 1, 1, 1])
      expect(there.daily[0]).toMatchObject({ steps: 8000, activeKcal: 300, totalKcal: 2100 })
    })
  }

  test('the server comes back from a backup older than what was known: that goes up again too', async () => {
    const { kept, old } = await lived()
    const put = backup()
    await old.addMeasurements([weight(1, 69.5), pressure(1)]); await old.addSessions([ride(1)]); await old.saveCurves([pulse(1), steps(1, 500)])
    await old.addSleeps([night(1)]); await old.addLab({ ...report, title: 'After the backup' })
    const strip1 = await old.addEcg(strip(1))
    await look(old); await old.ecgStrip(strip1.id)
    const whole = await shown(server())
    const a = device({ kept, is: 'cut' })
    await a.replica.sync()
    put()
    expect((await shown(server())).measurements).toHaveLength(3)
    a.line.is = 'up'
    await a.replica.sync(); await a.replica.sync()
    await settled(a)
    expect(await alike(a)).toEqual(whole)
  })

  test('the same, left on its own meanwhile: joining, what was known goes with what it has', async () => {
    const { kept, old } = await lived()
    const put = backup()
    await old.addMeasurement(weight(1, 69.5)); await look(old)
    const local = createLocal(memoryKv()), alone = makeApi(local.call)
    await alone.addMeasurement(pressure(0.5))
    put()
    const a = device({ kept })
    await joinAccount({ api: alone, local }, { api: a.api, replica: a.replica, userId: 'u_toni' })
    await settled(a)
    expect((await alike(a)).measurements).toHaveLength(5)
  })

  test('deleted before the last answer: it is not shown, nor sent to a server that lost it', async () => {
    const { kept, old } = await lived()
    const put = backup()
    const m = await old.addMeasurement(pressure(1)), s = (await old.addSessions([ride(1)])).sessions[0]
    await look(old)
    await old.measurements({ from: midnight(9), to: now, limit: 1000 })
    await old.deleteMeasurement(m.id); await old.deleteSessions([s.id])
    await old.measurements({ type: 'bp', limit: 1000 }); await old.sessions({ from: midnight(20), limit: 1000 })
    const a = device({ kept, is: 'cut' })
    await a.replica.sync()
    expect((await a.api.measurements()).measurements).toHaveLength(3)
    expect((await a.api.sessions()).sessions).toHaveLength(1)
    put()
    a.line.is = 'up'
    await settled(a)
    expect((await alike(a)).measurements).toHaveLength(3)
  })

  test('what was known can be changed, deleted and brought back; what was not says it needs the server', async () => {
    const { kept } = await lived()
    const a = device({ kept, is: 'cut' })
    await a.replica.sync()
    const [w2, w3] = (await a.api.measurements({ type: 'weight' })).measurements, [bp] = (await a.api.measurements({ type: 'bp' })).measurements
    await a.api.updateMeasurement(w2.id, { note: 'After lunch' })
    await a.api.deleteMeasurement(w3.id)
    await a.api.deleteMeasurement(bp.id); await a.api.restoreMeasurements([bp.id])
    await a.api.saveProfile({ goalWeightKg: 64 })
    await expect(a.api.deleteMeasurement('00000000-0000-4000-8000-000000000000')).rejects.not.toHaveProperty('status')
    await expect(a.api.measurements({ type: 'spo2' })).rejects.toBeTruthy()
    a.line.is = 'up'
    await settled(a)
    const there = await alike(a)
    expect(there.measurements.map((m: any) => m.note).sort()).toEqual(['', 'After lunch'])
    expect(there.profile).toMatchObject({ goalWeightKg: 64, heightCm: 170 })
  })

  test('with an older server, what it answered last each time', async () => {
    const { kept, old } = await lived()
    const a = device({ kept, is: 'old' })
    await a.replica.sync()
    const [m] = (await a.api.measurements({ type: 'bp' })).measurements
    await a.api.addMeasurement(weight(1, 69)); await a.api.deleteMeasurement(m.id)
    await old.addMeasurement(weight(0.5, 68.5))
    await look(a.api)
    a.line.is = 'cut'
    await a.replica.sync()
    const kg = async (x: Api) => (await x.measurements({ type: 'weight' })).measurements.map(w => (w.value as any).kg)
    expect(await kg(a.api)).toEqual([68.5, 69, 70.5, 71])
    expect((await a.api.measurements({ type: 'bp' })).measurements).toEqual([])
    // The app opened again, still without it; then it comes back updated
    const b = device({ kv: a.kv, kept, is: 'cut' })
    await b.api.addMeasurement(weight(0.2, 68))
    expect(await kg(b.api)).toEqual([68, 68.5, 69, 70.5, 71])
    b.line.is = 'up'
    await settled(b)
    expect(await kg(server())).toEqual([68, 68.5, 69, 70.5, 71])
    await alike(b)
  })

  test('a night is known as it was shown, its times corrected: the one the band gave, on the server, stays', async () => {
    const { kept, old } = await lived()
    const first = midnight(2) / MIN
    // Awake for the first 15 minutes, by the pulse
    await old.saveCurves([{ ...pulse(2), points: Array.from({ length: 84 }, (_, i): [number, number] => [first + i * 5, i < 4 ? 95 : 55]) }])
    await old.addSleeps([night(2)])
    await look(old)
    const raw = (await old.allSleeps()).sleeps
    kept.splice(0, Infinity, ...kept.filter(x => !x.path.includes('all=1')))
    const a = device({ kept, is: 'cut' })
    await a.replica.sync()
    expect((await a.api.nights()).nights.at(-1)!.sleeps[0].start).toBeGreaterThan(midnight(2))
    a.line.is = 'up'
    await settled(a)
    expect((await server().allSleeps()).sleeps).toEqual(raw)
    await alike(a)
  })

  test('a later answer does not go over what was changed here and has not gone up', async () => {
    const { kept, old } = await lived()
    const a = device({ kept, is: 'cut' })
    await a.replica.sync()
    const [m] = (await a.api.measurements({ type: 'bp' })).measurements
    await a.api.updateMeasurement(m.id, { note: 'Calm' })
    await a.api.saveProfile({ goalWeightKg: 64 })
    await look(old)
    const b = device({ kv: a.kv, kept, is: 'cut' })
    expect((await b.api.measurements({ type: 'bp' })).measurements[0].note).toBe('Calm')
    b.line.is = 'up'
    await settled(b)
    const there = await alike(b)
    expect(there.measurements.filter((x: any) => x.note === 'Calm')).toHaveLength(1)
    expect(there.profile.goalWeightKg).toBe(64)
  })

  test('a list cut short says nothing of what comes before it', () => {
    const m = (id: string, at: number) => ({ id, type: 'weight', at })
    const list = (path: string, at: number, measurements: object[], more = false): Kept => ({ path: '/api/v1/measurements' + path, at, data: { measurements, more } })
    const ids = (...x: Kept[]) => draftOf(x).rows.measurements.map(r => r.id).sort()
    expect(ids(list('?limit=1', 2, [m('b', 20)], true), list('', 1, [m('a', 10), m('c', 30)]))).toEqual(['a', 'b'])
    expect(ids(list('?type=bp', 2, []), list('?from=15', 1, [m('b', 20)]))).toEqual(['b'])
    expect(ids(list('?from=5&to=15', 2, []), list('', 1, [m('a', 10), m('b', 20)]))).toEqual(['b'])
  })
})
