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

  test('the profile: empty fields filled, set ones only when newer', () => {
    const a = { units: 'metric', birthDate: null, sex: 'm', heightCm: 178, goalWeightKg: null, compositionMethod: 'xiaomi', activityLevel: null, updatedAt: 2, age: null } as const
    const b = { units: 'metric', birthDate: '1990-01-01', sex: null, heightCm: 170, goalWeightKg: 75, compositionMethod: 'xiaomi', activityLevel: null, updatedAt: 3, age: 36 } as const
    expect(profilePatch(a, b)).toEqual({ sex: 'm' })
    expect(profilePatch({ ...a, updatedAt: 9 }, b)).toEqual({ sex: 'm', heightCm: 178 })
  })
})
