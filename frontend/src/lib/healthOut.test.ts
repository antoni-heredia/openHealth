// What goes to Health Connect and when, with a phone made of code: the settings it keeps, and a Health Connect that holds
// each record under its name, as the real one does.

import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { HcOut, Out } from '../../../core/healthOut.ts'
import type { Api } from '../endpoints.ts'

const phone = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, allowed: [] as string[], writes: [] as string[], held: new Map<string, unknown>(), calls: 0, broken: false,
}))
const KIND: Record<string, Out> = { weight: 'weight', fat: 'fat', lean: 'composition', water: 'composition', bone: 'composition', bp: 'bp', hr: 'hr', resting_hr: 'resting_hr', spo2: 'spo2', hrv: 'hrv', sleep: 'sleep', steps: 'steps' }

vi.mock('./native.ts', () => ({
  isNative: true, mode: () => 'local',
  phoneSettings: () => phone.settings,
  setPhoneSettings: (p: object) => { phone.settings = { ...phone.settings, ...p } },
  Health: {
    requestWrite: async ({ kinds }: { kinds: string[] }) => { phone.writes = [...new Set([...phone.writes, ...kinds.filter(k => phone.allowed.includes(k))])]; return { writes: phone.writes } },
    write: async ({ records }: { records: HcOut[] }) => {
      if (phone.broken) throw new Error('failed')
      if (records.length) phone.calls++
      for (const r of records) if (phone.writes.includes(KIND[r.type]) && ((phone.held.get(r.id) as HcOut | undefined)?.version ?? 0) <= r.version) phone.held.set(r.id, r)
      return { saved: records.length }
    },
    removeNights: async ({ ids }: { ids: string[] }) => { for (const id of ids) phone.held.delete(id) },
    wipe: async ({ kinds }: { kinds: string[] }) => { for (const [id, r] of phone.held) if (kinds.includes(KIND[(r as HcOut).type])) phone.held.delete(id) },
  },
}))
vi.mock('../api.ts', async () => {
  const [{ makeApi }, { createLocal }, { memoryKv }] = await Promise.all([import('../endpoints.ts'), import('./local.ts'), import('./kv.ts')])
  const make = () => makeApi(createLocal(memoryKv()).call)
  const box = { api: make() }
  return { api: new Proxy({}, { get: (_, k) => (k === 'reset' ? () => { box.api = make() } : box.api[k as keyof Api]) }) }
})

const { api: localApi } = await import('../api.ts')
const { sendAgainFrom } = await import('./healthSent.ts')
const { bandDeleted, goingOut, healthPush, turnOff, turnOn, writeReadings } = await import('./healthOut.ts')

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, tz = 'UTC', device = 'H59 Ultra'
const held = (type?: string) => ([...phone.held.values()] as HcOut[]).filter(r => !type || r.type === type)
const pause = () => new Promise(r => setTimeout(r, 5))
/** The minute since the epoch, that many hours ago. */
const ago = (hours: number) => Math.floor((Date.now() - hours * HOUR) / HOUR) * 60
const day = (minute: number) => new Date(minute * MIN).toISOString().slice(0, 10)
const pulse = (minute: number, ...values: number[]) => ({ day: day(minute), tz, device, metric: 'hr' as const, points: values.map((v, i): [number, number] => [minute + i * 10, v]) })
const night = (daysAgo: number) => { const end = (ago(24 * daysAgo) + 1) * MIN; return { start: end - 7 * HOUR, end, tz, device, stages: [[120, 'deep'], [300, 'light']] as [number, 'deep' | 'light'][] } }

beforeEach(() => {
  (localApi as unknown as { reset(): void }).reset()
  Object.assign(phone, { settings: { health: true }, allowed: [...new Set(Object.values(KIND))], writes: ['weight', 'fat', 'bp'], calls: 0, broken: false })
  phone.held.clear()
})

describe('what goes to Health Connect', () => {
  test('until something is chosen: weight, fat and blood pressure, as they are measured, and nothing from before', async () => {
    expect(goingOut()).toEqual(['weight', 'fat', 'bp'])
    await localApi.addMeasurement({ type: 'weight', at: Date.now() - HOUR, value: { kg: 80, fatPct: 20 }, source: 'ble' })
    await localApi.saveCurves([pulse(ago(3), 60, 62)])
    await healthPush()
    expect(held()).toEqual([])
    await pause()
    const m = await localApi.addMeasurement({ type: 'weight', at: Date.now(), value: { kg: 79, fatPct: 20, waterPct: 55 }, source: 'ble' })
    await writeReadings([m])
    expect(held().map(r => r.type).sort()).toEqual(['fat', 'weight'])
    // The round after finds it again, under the same name
    await healthPush()
    expect(held()).toHaveLength(2)
  })

  test('what another phone sent late to the account goes too, though it had gone past it', async () => {
    const pressure = await localApi.addMeasurement({ type: 'bp', at: Date.now() - HOUR, value: { sys: 120, dia: 80 }, source: 'ble' })
    const late = await localApi.addMeasurement({ type: 'weight', at: Date.now() - HOUR, value: { kg: 80 }, source: 'ble' })
    await pause()
    await healthPush()
    expect(held()).toEqual([])
    const before = phone.settings.healthSent as Record<string, number>
    // Nothing of the readings' came: everything as it was
    sendAgainFrom({ sleeps: 1, sessions: 1 })
    expect(phone.settings.healthSent).toEqual(before)
    sendAgainFrom({ measurements: late.updatedAt })
    expect(phone.settings.healthSent).toEqual({ weight: late.updatedAt - 1, fat: late.updatedAt - 1, bp: late.updatedAt - 1 })
    await healthPush()
    expect(held('weight').map(r => r.id)).toEqual([`${late.id}-weight`])
    expect(held('bp')).toHaveLength(pressure.updatedAt >= late.updatedAt ? 1 : 0)
    // Never forwards
    sendAgainFrom({ measurements: Date.now() + DAY })
    expect((phone.settings.healthSent as Record<string, number>).weight).toBeLessThanOrEqual(Date.now())
  })

  test('nothing at all while Health Connect is not in use', async () => {
    phone.settings.health = false
    expect(goingOut()).toEqual([])
    await healthPush()
    expect(phone.settings.healthSent).toBeUndefined()
  })

  test('turned on, everything there is goes; then only what changes, its whole day', async () => {
    await localApi.saveCurves([pulse(ago(50), 60, 62), pulse(ago(3), 70)])
    expect(await turnOn(['hr'])).toEqual(['hr'])
    await healthPush()
    expect(held('hr')).toHaveLength(2)
    const calls = phone.calls
    await healthPush()
    expect(phone.calls).toBe(calls)
    await pause()
    await localApi.saveCurves([pulse(ago(3), 70, 75, 80)])
    await healthPush()
    expect(phone.calls).toBe(calls + 1)
    expect(held('hr').flatMap(r => (r.type === 'hr' ? [r.samples.length] : [])).sort()).toEqual([2, 3])
  })

  test('without its permission it stays off, and does not keep the others', async () => {
    phone.allowed = ['spo2']
    await localApi.addMeasurement({ type: 'spo2', at: Date.now() - HOUR, value: { pct: 97 }, source: 'manual' })
    expect(await turnOn(['hr', 'spo2'])).toEqual(['spo2'])
    expect(goingOut()).toEqual(['weight', 'fat', 'bp', 'spo2'])
    await healthPush()
    expect(held().map(r => r.type)).toEqual(['spo2'])
  })

  test('what Health Connect did not take goes the next time', async () => {
    await localApi.saveCurves([pulse(ago(3), 70)])
    await turnOn(['hr'])
    phone.broken = true
    await healthPush()
    expect(held()).toEqual([])
    phone.broken = false
    await healthPush()
    expect(held('hr')).toHaveLength(1)
  })

  test('a night deleted here goes from there', async () => {
    await localApi.addSleeps([night(1), night(2)])
    await turnOn(['sleep'])
    await healthPush()
    expect(held('sleep')).toHaveLength(2)
    const [first] = (await localApi.nights()).nights
    await localApi.deleteSleeps(first.sleeps.map(s => s.id))
    await healthPush()
    expect(held('sleep')).toHaveLength(1)
    // Brought back, it is there again
    await pause()
    await localApi.restoreSleeps(first.sleeps.map(s => s.id))
    await healthPush()
    expect(held('sleep')).toHaveLength(2)
  })

  test('turned off, it stays there or goes; turned on again, all of it is back', async () => {
    await localApi.saveCurves([pulse(ago(3), 70)])
    await turnOn(['hr'])
    await healthPush()
    await turnOff('hr', false)
    expect(goingOut()).not.toContain('hr')
    expect(held('hr')).toHaveLength(1)
    await turnOn(['hr'])
    await turnOff('hr', true)
    expect(held('hr')).toHaveLength(0)
    await turnOn(['hr'])
    await healthPush()
    expect(held('hr')).toHaveLength(1)
  })

  test('a band forgotten with its data: what it wrote goes, and another\'s stays', async () => {
    await localApi.saveCurves([pulse(ago(3), 70), { ...pulse(ago(50), 60), device: 'Another' }])
    await turnOn(['hr'])
    await healthPush()
    expect(held('hr')).toHaveLength(2)
    await localApi.deleteBandData(device)
    await bandDeleted()
    expect(held('hr').map(r => r.device)).toEqual(['Another'])
  })
})
