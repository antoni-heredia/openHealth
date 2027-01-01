// Standalone mode: the phone answers the api's routes as the server does, and moving its data to a real server (and
// back) loses nothing and copies nothing twice.

import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ApiError, makeApi, type Api, type Call } from '../endpoints.ts'
import { memoryKv } from './kv.ts'
import { createLocal } from './local.ts'
import { copyAll, profilePatch } from './sync.ts'
import fs from 'node:fs'
import { decodeSamples, encodeSamples } from '../../../core/ecg.ts'
// @ts-expect-error: the api's own test helper, plain JS
import { start } from '../../../api/test/helpers.js'

// A real ECG strip: 30 s of MIT-BIH record 100 (core/fixtures/mitdb/README.md)
const mitdb = JSON.parse(fs.readFileSync(new URL('../../../core/fixtures/mitdb/100.json', import.meta.url), 'utf8'))
const ecgStrip = (start: number) => ({ start, hz: mitdb.hz, unitUv: mitdb.unitUv, source: 'esp32' as const, samples: encodeSamples(mitdb.samples) })

const HOUR = 3600_000
const phone = () => makeApi(createLocal(memoryKv()).call)

describe('the phone on its own', () => {
  test('readings: saved once, listed newest first, fixed, deleted, summarised', async () => {
    const api = phone()
    const now = Date.now()
    const w = await api.addMeasurement({ type: 'weight', at: now - 2 * HOUR, value: { kg: 80.456, impedance: 498.6 }, source: 'ble', sourceRef: 'mi-1' })
    expect(w.value).toEqual({ kg: 80.46, impedance: 499 })
    const again = await api.addMeasurement({ type: 'weight', at: now - 2 * HOUR, value: { kg: 80.456 }, source: 'ble', sourceRef: 'mi-1' })
    expect(again.id).toBe(w.id)
    const batch = await api.addMeasurements([
      { type: 'bp', at: now - HOUR, value: { sys: 141, dia: 88, pulse: 60 }, source: 'ble', sourceRef: 'bp-1' },
      { type: 'bp', at: now - 3 * HOUR, value: { sys: 125, dia: 80 }, source: 'ble', sourceRef: 'bp-2' },
    ])
    expect(batch.created).toBe(2)
    await expect(api.addMeasurements([{ type: 'bp', at: now, value: { sys: 70, dia: 90 } }])).rejects.toBeInstanceOf(ApiError)
    const bp = await api.measurements({ type: 'bp' })
    expect(bp.measurements.map(m => (m.value as { sys: number }).sys)).toEqual([141, 125])
    await api.updateMeasurement(bp.measurements[1].id, { note: 'after coffee' })
    expect((await api.measurements({ type: 'bp', limit: 1 })).more).toBe(true)
    await api.deleteMeasurement(bp.measurements[1].id)
    // Read again from its source: not brought back
    await api.addMeasurement({ type: 'bp', at: now - 3 * HOUR, value: { sys: 125, dia: 80 }, source: 'ble', sourceRef: 'bp-2' })
    expect((await api.measurements({ type: 'bp' })).measurements).toHaveLength(1)
    // Many at once, and back
    const gone = await api.deleteMeasurements({ type: 'weight', from: 0, to: now })
    expect(gone.deleted).toHaveLength(1)
    expect((await api.measurements({ type: 'weight' })).measurements).toHaveLength(0)
    expect((await api.restoreMeasurements(gone.deleted)).restored).toBe(1)
    await api.saveProfile({ heightCm: 178 })
    const s = await api.summary()
    expect(s.weight?.bmi).toBe(25.4)
    expect(s.bp?.category).toBe('grade-1')
  })
})

describe('sessions on the phone, as on the server', () => {
  test('once each, Health Connect\'s copy and the app\'s, deletions there, the week', async () => {
    const api = phone()
    const now = Date.now()
    const hc = (ref: string, start: number, over: object = {}) => ({ sport: 'run' as const, start, end: start + HOUR, source: 'healthconnect' as const, sourceRef: ref, origin: 'com.fitbit.FitbitMobile', kcal: 300, ...over })
    expect((await api.addSessions([hc('a', now - 2 * HOUR), hc('b', now - 30 * HOUR)])).created).toBe(2)
    expect((await api.addSessions([hc('a', now - 2 * HOUR, { title: 'Long run' })])).created).toBe(0)
    expect((await api.sessions()).sessions.map(s => s.title)).toEqual(['Long run', ''])
    // An app that wrote the same one twice
    expect((await api.addSessions([hc('a2', now - 2 * HOUR + 30_000)])).created).toBe(0)
    // openGym's copy in Health Connect, then the same workout from openGym's own link
    const og = { sport: 'strength' as const, start: now - 50 * HOUR, end: now - 49 * HOUR, origin: 'ch.duartesantos.opengym', appRef: 'opengym:w-9' }
    await api.addSessions([{ ...og, source: 'healthconnect', sourceRef: 'hc-9' }])
    await api.addSessions([{ ...og, source: 'opengym', sourceRef: 'w-9', origin: null }])
    expect((await api.sessions({ sport: 'strength' })).sessions.map(s => s.source)).toEqual(['opengym'])
    // b went away in Health Connect
    expect((await api.addSessions([hc('a', now - 2 * HOUR, { title: 'Long run' })], { source: 'healthconnect', from: now - 40 * HOUR, to: now })).pruned).toBe(1)
    const gone = await api.deleteSessions([(await api.sessions({ sport: 'run' })).sessions[0].id])
    expect(gone.deleted).toHaveLength(1)
    expect((await api.restoreSessions(gone.deleted)).restored).toBe(1)
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(now)
    await api.saveDaily([{ day: today, steps: 8000, activeKcal: 400 }])
    const a = await api.activity('UTC')
    expect(a.today.steps).toBe(8000)
    expect(a.week.sessions).toBe(2) // the run, and the workout two days ago
    await expect(api.addSessions([hc('z', now, { sport: 'quidditch' })])).rejects.toBeInstanceOf(ApiError)
  })
})

// A band's morning: a night, the pulse on both sides of midnight in Madrid, and steps
const TZ = 'Europe/Madrid'
const minute = (iso: string) => Date.parse(iso) / 60_000
const band = {
  curves: [
    { device: 'H59_0A1B', metric: 'hr', tz: TZ, points: [[minute('2026-12-20T22:55:00Z'), 60], [minute('2026-12-20T23:00:00Z'), 58], [minute('2026-12-21T07:00:00Z'), 64]] as [number, number][] },
    { device: 'H59_0A1B', metric: 'steps', tz: TZ, points: [[minute('2026-12-21T07:00:00Z'), 900], [minute('2026-12-21T07:15:00Z'), 1200]] as [number, number][] },
  ],
  sleeps: [{ start: Date.parse('2026-12-20T22:30:00Z'), end: Date.parse('2026-12-21T06:30:00Z'), tz: TZ, device: 'H59_0A1B', stages: [[200, 'light'], [80, 'deep'], [100, 'rem']] as [number, 'light' | 'deep' | 'rem'][] }],
}

describe('a band on the phone, as on the server', () => {
  test('curves by day, once; nights; steps by the higher count; the latest; and all of it gone', async () => {
    const api = phone()
    expect(await api.vitals()).toEqual({ night: null, metrics: [] })
    expect((await api.saveCurves(band.curves)).changed).toBe(3)
    expect((await api.saveCurves(band.curves)).changed).toBe(0)
    expect((await api.curves({ metric: 'hr' })).curves.map(c => [c.day, c.n, c.points?.length])).toEqual([['2026-12-20', 1, 1], ['2026-12-21', 2, 2]])
    expect((await api.curves({ metric: 'hr', from: '2026-12-21', points: false })).curves[0].points).toBeUndefined()
    const night = (await api.addSleeps(band.sleeps)).ids!
    expect(night).toHaveLength(1)
    expect(await api.addSleeps(band.sleeps)).toEqual({ created: 0, updated: 0, existing: 1, ids: night })
    expect(await api.addSleeps([{ ...band.sleeps[0], end: Date.parse('2026-12-21T07:00:00Z') }])).toEqual({ created: 0, updated: 1, existing: 0, ids: night })
    const v = await api.vitals()
    expect(v.night?.total).toMatchObject({ asleep: 380, inBed: 510, deep: 80 })
    expect(v.metrics.map(m => [m.metric, m.day, m.last[1]])).toEqual([['hr', '2026-12-21', 64], ['steps', '2026-12-21', 1200]])
    await api.saveDaily([{ day: '2026-12-21', steps: 500, activeKcal: 100 }])
    expect((await api.energy(TZ, '2026-12-21', '2026-12-21')).days[0].steps).toBe(2100)
    expect((await api.daily('2026-12-21', '2026-12-21')).days[0].steps).toBe(500)
    // Health Connect's through the day: the quarter it counted more, and one the band did not
    await api.saveCurves([{ device: 'Health Connect', metric: 'steps_hc', tz: TZ, points: [[minute('2026-12-21T07:00:00Z'), 1000], [minute('2026-12-21T18:30:00Z'), 400]] }])
    expect((await api.energy(TZ, '2026-12-21', '2026-12-21')).days[0].steps).toBe(2600)
    expect((await api.vitals()).metrics.map(m => m.metric)).toEqual(['hr', 'steps'])
    await api.deleteBandData('Health Connect')
    const id = v.night!.sleeps[0].id
    await api.deleteSleeps([id])
    expect((await api.addSleeps(band.sleeps)).existing).toBe(1)
    expect((await api.nights()).nights).toHaveLength(0)
    expect((await api.restoreSleeps([id])).restored).toBe(1)
    expect(await api.deleteBandData('H59_0A1B')).toEqual({ curves: 3, sleeps: 1 })
    expect(await api.vitals()).toEqual({ night: null, metrics: [] })
    await expect(api.saveCurves([{ ...band.curves[0], tz: 'Mars/Base' }])).rejects.toBeInstanceOf(ApiError)
  })
})

describe('moving between the phone and a server', () => {
  let t: any
  let server: Api
  beforeAll(async () => {
    t = await start()
    const as = t.signedIn('toni')
    const call: Call = async <T,>(method: string, path: string, body?: unknown) => {
      const r = await as(path, { method, body })
      if (r.status >= 400) throw new ApiError(r.status, r.body?.code ?? 'error', r.body?.error ?? '')
      return r.body as T
    }
    server = makeApi(call)
  })
  afterAll(() => t.stop())

  test('the phone to the server and back: everything, once, with its ids', async () => {
    const p = phone()
    const now = Date.now()
    await p.saveProfile({ heightCm: 178, sex: 'm' })
    const list = Array.from({ length: 620 }, (_, i) => ({ type: 'weight' as const, at: now - (i + 1) * HOUR, value: { kg: 80 + (i % 10) / 10 }, source: 'ble' as const, sourceRef: `w-${i}` }))
    for (let i = 0; i < list.length; i += 500) await p.addMeasurements(list.slice(i, i + 500))
    const up = await copyAll(p, server)
    expect(up.readings).toBe(620)
    expect((await copyAll(p, server)).readings).toBe(0) // again: nothing twice
    expect((await server.profile()).heightCm).toBe(178)
    const mine = (await p.measurements({ limit: 1000 })).measurements.map(m => m.id).sort()
    const there = (await server.measurements({ limit: 1000 })).measurements.map(m => m.id).sort()
    expect(there).toEqual(mine)

    // Sessions and days go too, with their ids, once
    await p.addSessions([{ sport: 'ride', start: now - 5 * HOUR, end: now - 4 * HOUR, source: 'healthconnect', sourceRef: 'hc-r', kcal: 500 }])
    await p.saveDaily([{ day: '2026-12-01', steps: 9000, activeKcal: 300 }])
    await copyAll(p, server)
    await copyAll(p, server)
    const s = (await server.sessions()).sessions
    expect(s).toHaveLength(1)
    expect(s[0].id).toBe((await p.sessions()).sessions[0].id)
    expect((await server.daily('2026-12-01', '2026-12-01')).days[0].steps).toBe(9000)

    // Back to a fresh phone (disconnecting)
    const q = phone()
    expect((await copyAll(server, q)).readings).toBe(620)
    expect((await q.profile()).sex).toBe('m')
    expect((await q.sessions()).sessions).toHaveLength(1)
    expect((await q.daily()).days).toHaveLength(1)
  })

  test('ECG strips: analysed on the phone as on the server, moved with their samples, once', async () => {
    const p = phone()
    const now = Date.now()
    const s = await p.addEcg(ecgStrip(now - HOUR))
    expect(s.summary.beats).toBe(mitdb.beats.length)
    expect(s.summary.quality).toBe('good')
    expect((await p.ecgStrips()).strips[0].samples).toBeUndefined()
    expect(Array.from(decodeSamples((await p.ecgStrip(s.id)).samples))).toEqual(mitdb.samples)
    await copyAll(p, server)
    await copyAll(p, server)
    const there = (await server.ecgStrips()).strips.filter(x => x.id === s.id)
    expect(there).toHaveLength(1)
    expect(there[0].summary).toEqual(s.summary)
    expect(Array.from(decodeSamples((await server.ecgStrip(s.id)).samples))).toEqual(mitdb.samples)
    // And back to a fresh phone
    const q = phone()
    await copyAll(server, q)
    expect((await q.ecgStrips()).strips.map(x => x.id)).toContain(s.id)
    const gone = await p.deleteEcg([s.id])
    expect(gone.deleted).toEqual([s.id])
    expect((await p.restoreEcg([s.id])).restored).toBe(1)
  })

  test('what a band gave: every device\'s, with the nights\' ids, once, and back', async () => {
    const p = phone()
    await p.saveCurves([...band.curves, { ...band.curves[0], device: 'other', points: band.curves[0].points.slice(0, 1) }])
    await p.addSleeps(band.sleeps)
    await copyAll(p, server)
    await copyAll(p, server)
    const plain = (x: { curves: { updatedAt: number }[] }) => x.curves.map(({ updatedAt: _, ...c }) => c)
    expect(plain(await server.curves({ all: true }))).toEqual(plain(await p.curves({ all: true })))
    expect((await server.allSleeps()).sleeps.map(s => s.id)).toEqual((await p.allSleeps()).sleeps.map(s => s.id))
    const v = await server.vitals()
    expect(v.metrics).toEqual((await p.vitals()).metrics)
    const q = phone()
    await copyAll(server, q)
    expect(plain(await q.curves({ all: true }))).toEqual(plain(await p.curves({ all: true })))
    expect((await q.nights()).nights[0].total).toEqual(v.night!.total)
  })

  test('a server from before bands: nothing to do without a band, and said with one', async () => {
    const oldLocal = createLocal(memoryKv())
    const old = makeApi(async <T,>(m: string, path: string, body?: unknown) => {
      if (/^\/api\/v1\/(curves|sleeps|vitals|bands)/.test(path)) throw new ApiError(404, 'not-found', 'no such route')
      return oldLocal.call<T>(m, path, body)
    })
    const p = phone()
    await p.addMeasurement({ type: 'weight', at: Date.now() - HOUR, value: { kg: 80 } })
    expect((await copyAll(p, old)).readings).toBe(1)
    expect((await copyAll(old, phone())).readings).toBe(1)
    await p.saveCurves(band.curves)
    await expect(copyAll(p, old)).rejects.toMatchObject({ code: 'old-server' })
  })

  test('the profile: empty fields filled, set ones only when newer', () => {
    const a = { units: 'metric', birthDate: null, sex: 'm', heightCm: 178, goalWeightKg: null, compositionMethod: 'xiaomi', activityLevel: null, todayCards: null, activityGoals: null, updatedAt: 2, age: null } as const
    const b = { units: 'metric', birthDate: '1990-01-01', sex: null, heightCm: 170, goalWeightKg: 75, compositionMethod: 'xiaomi', activityLevel: null, todayCards: null, activityGoals: null, updatedAt: 3, age: 36 } as const
    expect(profilePatch(a, b)).toEqual({ sex: 'm' })
    expect(profilePatch({ ...a, updatedAt: 9 }, b)).toEqual({ sex: 'm', heightCm: 178 })
    // What a profile comes with takes nobody's place, however late it was touched
    expect(profilePatch({ ...a, updatedAt: 9 }, { ...b, units: 'imperial', compositionMethod: 'sun2003' })).toEqual({ sex: 'm', heightCm: 178 })
    expect(profilePatch({ ...a, updatedAt: 9, units: 'imperial' }, b)).toMatchObject({ units: 'imperial' })
  })
})
