import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byDay, mergeDay, type CurveInput } from '../curves.ts'
import { hexBytes } from '../gatt.ts'
import { nights, sleepStats, type SleepInput } from '../sleep.ts'
import { bandClock, daysToRead, keepClocks, type BandContext, type BandDriver, type What } from './driver.ts'
import { FakeH59, sampleDay, type FakeOptions } from './fake.ts'
import { recognise } from './index.ts'
import { BandError, createLink, type Radio } from './link.ts'
import { readBand } from './read.ts'
import { alarmsPayload, bigPacket, CMD, crc16, packet, parseHeartRate, parseSleep, parseSpo2, parseSteps, yawell } from './yawell.ts'

const TZ = 'Europe/Madrid'
// 29 December 2026, 9:20 in Madrid
const NOW = Date.UTC(2026, 11, 29, 8, 20)
const model = yawell.models[0]
const ctx = (o: Partial<BandContext> = {}): BandContext => ({ now: NOW, tz: TZ, model, clocks: [], since: () => 0, off: [], ...o })
const local = (ms: number, tz = TZ) => new Date(ms).toLocaleString('sv-SE', { timeZone: tz }).slice(0, 16)
const noPause = { pause: async () => {} }

function connect(o: Partial<FakeOptions> = {}, now = () => NOW) {
  const band = new FakeH59({ now, ...o })
  const c = createLink(band, noPause)
  band.listen(c.heard)
  return { band, ...c }
}

function sink() {
  const curves: CurveInput[] = []
  const sleeps: SleepInput[] = []
  const read: Record<string, number> = {}
  return {
    curves, sleeps, read,
    save: {
      async curve(c: CurveInput) { curves.push(c) },
      async sleeps(s: SleepInput[]) { sleeps.push(...s) },
      async read(what: What, upTo: number) { read[what] = upTo },
    },
    of: (m: string) => curves.filter(c => c.metric === m).flatMap(c => c.points),
  }
}

test('which band is a Bluetooth name', () => {
  const label = (n: string) => recognise(n)[0]?.model.label ?? null
  assert.equal(label('H59_1A2B'), 'H59')
  assert.equal(label('H59MAX_00FF'), 'H59')
  assert.equal(label('H59 Ultra'), 'H59 Ultra')
  assert.equal(label('R02_4F1C'), 'Colmi / Yawell')
  assert.equal(label('COLMI R12_4F1C'), 'Colmi / Yawell')
  assert.equal(label('MIBFS'), null)
  assert.equal(label(''), null)
  const r09 = recognise('R09_4F1C')[0]
  assert.ok(r09.model.reads.includes('temp') && r09.model.alarms === 0)
  // One name, two ways of talking: both to be tried, and the one it answered to first from then on
  const ways = (n: string, spoke?: string) => recognise(n, spoke).map(w => w.driver.id)
  assert.deepEqual(ways('H59 Ultra(ID-8D3F)'), ['yawell', 'gloryfit'])
  assert.deepEqual(ways('H59 Ultra', 'gloryfit'), ['gloryfit', 'yawell'])
  assert.deepEqual(ways('H59_1A2B'), ['yawell'])
})

test('the packets as Gadgetbridge writes them', () => {
  assert.deepEqual(packet(0x03), hexBytes('03000000000000000000000000000003'))
  assert.deepEqual(packet(0x50, 0x55, 0xaa), hexBytes('5055aa0000000000000000000000004f'))
  // CRC-16/MODBUS: its known check value
  assert.equal(crc16(new TextEncoder().encode('123456789')), 0x4b37)
  assert.deepEqual(bigPacket(0x2c, Uint8Array.of(1)).subarray(0, 4), hexBytes('bc2c0100'))
})

test('alarms: days, minute of the day, on and off', () => {
  // Monday to Friday 7:05 on; Sunday 9:30 off
  const p = alarmsPayload([{ hour: 7, minute: 5, days: [0, 1, 2, 3, 4], on: true }, { hour: 9, minute: 30, days: [6], on: false }])
  assert.deepEqual([...p], [2, 2, 4, 0x80 | 0b0111110, 425 & 0xff, 425 >> 8, 4, 0b0000001, 570 & 0xff, 570 >> 8])
})

test('heart rate: where each packet begins, and the empty ones', () => {
  const clock = bandClock(ctx())
  const first = packet(CMD.heartRate, 1, 0, 0, 0, 0, 60, 0, 62)
  const second = packet(CMD.heartRate, 2, 70)
  const last = packet(CMD.heartRate, 23, 0, 0, 0, 0, 0, 80)
  const p = parseHeartRate([packet(CMD.heartRate, 0, 24, 5), first, second, last], '2026-12-28', clock)
  // Packet 1 has nine values, the rest thirteen: the 23rd begins at slot 282 (23:30)
  assert.deepEqual(p.map(([m, v]) => [local(m * 60_000), v]), [
    ['2026-12-28 00:00', 60], ['2026-12-28 00:10', 62], ['2026-12-28 00:45', 70], ['2026-12-28 23:55', 80],
  ])
})

test('steps: the date in digits and the quarter of an hour', () => {
  const p = parseSteps([packet(CMD.activity, 0xf0, 1), packet(CMD.activity, 0x26, 0x12, 0x28, 53, 0, 1, 0x10, 0, 0x39, 0x05, 0x40, 0)], bandClock(ctx()))
  assert.deepEqual(p.map(([m, v]) => [local(m * 60_000), v]), [['2026-12-28 13:15', 1337]])
})

test('sleep: the night that began yesterday and the nap that did not; a cut answer', () => {
  const clock = bandClock(ctx())
  const night = [0, 10, 1405 & 0xff, 1405 >> 8, 430 & 0xff, 430 >> 8, 2, 200, 3, 100, 9, 165]
  const nap = [1, 6, 900 & 0xff, 900 >> 8, 930 & 0xff, 930 >> 8, 2, 30]
  const s = parseSleep(Uint8Array.from([2, ...night, ...nap]), clock)
  assert.deepEqual(s.map(x => [local(x.start), local(x.end)]), [['2026-12-28 23:25', '2026-12-29 07:10'], ['2026-12-28 15:00', '2026-12-28 15:30']])
  // A stage nobody has seen is sleep, not lost
  assert.deepEqual(s[0].stages, [[200, 'light'], [100, 'deep'], [165, 'asleep']])
  assert.equal(parseSleep(Uint8Array.from([2, ...night, ...nap.slice(0, 3)]), clock).length, 1)
  assert.deepEqual(parseSleep(Uint8Array.of(0), clock), [])
})

test('oxygen: lowest and highest of each hour', () => {
  const day = [1, ...Array(48).fill(0)]
  day[1 + 3 * 2] = 91; day[2 + 3 * 2] = 98
  const { mean, low } = parseSpo2(Uint8Array.from(day), bandClock(ctx()))
  assert.deepEqual(mean.map(([m, v]) => [local(m * 60_000), v]), [['2026-12-28 03:00', 94.5]])
  assert.equal(low[0][1], 91)
})

test("the band's clock: a flight, and the night the clocks change", () => {
  // Set in Madrid at 9:20; now it is 20:00 in New York (UTC−5) and the band still counts from Madrid
  const flight = bandClock({ now: Date.UTC(2026, 11, 30, 1), tz: 'America/New_York', clocks: [{ at: NOW, tz: TZ }] })
  assert.equal(flight.at('2026-12-29', 15 * 60), Date.UTC(2026, 11, 29, 14))
  // Before that setting, the time there was: Madrid's
  assert.equal(flight.at('2026-12-29', 60), Date.UTC(2026, 11, 29, 0))
  // Autumn: set on Saturday in summer time (+2), read on Sunday (+1). The band did not change its hour
  const autumn = bandClock({ now: Date.UTC(2026, 9, 25, 9), tz: TZ, clocks: [{ at: Date.UTC(2026, 9, 24, 8), tz: TZ }] })
  assert.equal(autumn.at('2026-10-25', 7 * 60), Date.UTC(2026, 9, 25, 5))
  // Spring, the other way: set in winter time (+1), read in summer time (+2)
  const spring = bandClock({ now: Date.UTC(2026, 2, 29, 9), tz: TZ, clocks: [{ at: Date.UTC(2026, 2, 28, 9), tz: TZ }] })
  assert.equal(spring.at('2026-03-29', 7 * 60), Date.UTC(2026, 2, 29, 6))
  // Set again in New York on landing, and read the day after: each slot goes by the clock it was written with
  const landed = Date.UTC(2026, 11, 30, 1)
  const both = bandClock({ now: landed + 14 * 3600_000, tz: 'America/New_York', clocks: [{ at: NOW, tz: TZ }, { at: landed, tz: 'America/New_York' }] })
  assert.equal(both.at('2026-12-29', 15 * 60), Date.UTC(2026, 11, 29, 14))
  assert.equal(both.at('2026-12-30', 7 * 60), Date.UTC(2026, 11, 30, 12))
  // 23:00 on the 29th was written twice: the last one stays (New York's)
  assert.equal(both.at('2026-12-29', 23 * 60), Date.UTC(2026, 11, 30, 4))
  // Never set by openHealth: local time as it is
  assert.equal(bandClock(ctx()).at('2026-12-29', 60), Date.UTC(2026, 11, 29, 0))
})

test('which settings of the clock are remembered', () => {
  const day = 86400_000
  const a = keepClocks([], { at: NOW, tz: TZ })
  assert.equal(a.length, 1)
  // Every day at home: the first says it all
  assert.deepEqual(keepClocks(a, { at: NOW + day, tz: TZ }), a)
  const b = keepClocks(a, { at: NOW + 2 * day, tz: 'America/New_York' })
  assert.equal(b.length, 2)
  // Back home after ten days: Madrid's first one is over, New York's is still in the band's memory
  assert.deepEqual(keepClocks(b, { at: NOW + 12 * day, tz: TZ }).map(c => c.tz), ['America/New_York', TZ])
  // The clocks change at home: another setting
  assert.equal(keepClocks([{ at: Date.UTC(2026, 9, 24, 8), tz: TZ }], { at: Date.UTC(2026, 9, 25, 9), tz: TZ }).length, 2)
})

test('how far back to ask', () => {
  assert.deepEqual(daysToRead(0, ctx(), 7), [0, 1, 2, 3, 4, 5, 6, 7])
  assert.deepEqual(daysToRead(NOW - 3600_000, ctx(), 7), [0])
  assert.deepEqual(daysToRead(NOW - 86400_000, ctx(), 7), [0, 1])
  // Read last night at 23:50: yesterday's end is still to be asked for
  assert.deepEqual(daysToRead(Date.UTC(2026, 11, 28, 22, 50), ctx(), 7), [0, 1])
})

test('setting it up: the clock, what it measures by itself, and the battery', async () => {
  const { band, link } = connect()
  const info = await yawell.setup(link, ctx())
  assert.deepEqual(info, { battery: 82, charging: false, firmware: 'H59_1.00.08_260412' })
  assert.equal(new Date(band.wall()).toISOString().slice(0, 16), '2026-12-29T09:20')
  assert.deepEqual([CMD.autoHeartRate, CMD.autoSpo2, CMD.autoStress, CMD.autoHrv].map(c => band.prefs.get(c)), [true, true, true, true])
  assert.equal(band.hrEvery, 5)
  // The H59 has no thermometer: not touched
  assert.equal(band.prefs.get(CMD.autoTemp), false)
  // Already on: only read the next time
  band.asked = []
  await yawell.setup(link, ctx())
  assert.equal(band.asked.filter(c => c === CMD.autoSpo2).length, 1)
})
test('what the person does not want measured by itself is turned off, and on again', async () => {
  const { band, link } = connect()
  const on = () => [CMD.autoHeartRate, CMD.autoSpo2, CMD.autoStress, CMD.autoHrv].map(c => band.prefs.get(c))
  await yawell.setup(link, ctx({ off: ['hr', 'stress'] }))
  assert.deepEqual(on(), [false, true, false, true])
  assert.deepEqual(await yawell.automatic!(link, ctx({ off: ['spo2'] })), [])
  assert.deepEqual([...on(), band.hrEvery], [true, false, true, true, 5])
  const deaf = connect({ silent: [CMD.autoHrv] })
  assert.deepEqual(await yawell.automatic!(deaf.link, ctx({ off: ['hrv'] })), ['hrv'])
})

test('a whole read: the night, the curves, the steps, and nothing of the future', async () => {
  for (const piece of [244, 20]) {
    const { link } = connect({ piece })
    await yawell.setup(link, ctx())
    const s = sink()
    await readBand(yawell, link, 'H59', ctx(), s.save)
    assert.deepEqual(Object.keys(s.read).sort(), ['hr', 'hrv', 'sleep', 'spo2', 'spo2_low', 'steps', 'stress'])
    assert.ok(s.curves.every(c => c.points.every(p => p[0] * 60_000 <= NOW)))
    // Eight nights, and last night's ends this morning
    const list = nights(s.sleeps.map((x, i) => ({ ...x, id: String(i), day: local(x.end).slice(0, 10), createdAt: 0, updatedAt: 0 }) as never))
    assert.equal(list.length, 8)
    const lastNight = s.sleeps.find(x => local(x.end).startsWith('2026-12-29'))!
    const st = sleepStats(lastNight as never)
    assert.ok(st.asleep > 400 && st.deep > 60 && st.rem > 60, JSON.stringify(st))
    // Today's heart rate: from midnight to 9:20
    const today = s.of('hr').filter(p => local(p[0] * 60_000).startsWith('2026-12-29'))
    assert.equal(today.length, 9 * 12 + 5)
    // Yesterday's steps: what the band walked
    const steps = s.of('steps').filter(p => local(p[0] * 60_000).startsWith('2026-12-28')).reduce((n, p) => n + p[1], 0)
    assert.ok(steps > 9000, String(steps))
    // The steps it sent on its own on connecting (1 January 2020) are not anybody's
    assert.ok(s.of('steps').every(p => p[1] !== 77))
  }
})

test('reading twice gives the same day; the second time asks for little', async () => {
  const { band, link } = connect()
  await yawell.setup(link, ctx())
  const a = sink()
  await readBand(yawell, link, 'H59', ctx(), a.save)
  band.asked = []
  const b = sink()
  await readBand(yawell, link, 'H59', ctx({ since: w => a.read[w] ?? 0 }), b.save)
  assert.equal(band.asked.filter(c => c === CMD.heartRate).length, 1)
  assert.ok(b.of('hr').length <= 13)
  const today = (list: CurveInput[]) => list.filter(c => c.metric === 'hr').flatMap(c => byDay(c.points, TZ).get('2026-12-29') ?? [])
  assert.ok(today(b.curves).length)
  assert.deepEqual(mergeDay({ tz: TZ, points: today(a.curves) }, { tz: TZ, points: today(b.curves) }).points, today(a.curves))
})

test('what the band does not know, or does not answer, does not spoil the rest', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { link } = connect({ unknown: [CMD.stress], silent: [CMD.hrv, CMD.autoHrv] })
  const s = sink()
  let over = false
  const run = (async () => { await yawell.setup(link, ctx()); await readBand(yawell, link, 'H59', ctx(), s.save) })().finally(() => { over = true })
  while (!over) { await new Promise(r => setImmediate(r)); t.mock.timers.tick(1000) }
  await run
  assert.deepEqual(Object.keys(s.read).sort(), ['hr', 'sleep', 'spo2', 'spo2_low', 'steps'])
  assert.equal(s.of('stress').length, 0)
})

test('it goes out of reach half way: what it gave is kept, and the rest is still to be read', async () => {
  const c = connect()
  await yawell.setup(c.link, ctx())
  const s = sink()
  const save = { ...s.save, async curve(x: CurveInput) { await s.save.curve(x); if (s.curves.length === 3) c.gone() } }
  await assert.rejects(readBand(yawell, c.link, 'H59', ctx(), save), (e: unknown) => e instanceof BandError && e.code === 'disconnected')
  assert.equal(s.sleeps.length, 8)
  assert.equal(s.curves.length, 3)
  assert.deepEqual(Object.keys(s.read), ['sleep'])
})

test('alarms and finding it', async () => {
  const { band, link } = connect()
  await yawell.setAlarms!(link, [{ hour: 7, minute: 30, days: [0, 6], on: true }, { hour: 8, minute: 0, days: [], on: true }])
  assert.deepEqual(band.alarms, [[0x80 | 0b11, 450]])
  await yawell.setAlarms!(link, [])
  assert.deepEqual(band.alarms, [])
  await yawell.find!(link)
  assert.equal(band.buzzes, 3)
})

// The promise of docs/BANDS.md: a brand that speaks in another way altogether (JSON lines on one characteristic, hours in
// epoch seconds, sleep without stages) is its driver and nothing else.
test('another brand is one driver', async () => {
  const say = (o: object) => new TextEncoder().encode(JSON.stringify(o))
  const hear = (b: Uint8Array) => JSON.parse(new TextDecoder().decode(b))
  const other: BandDriver = {
    id: 'other', app: 'Other', notify: ['n'],
    answers: async () => true,
    models: [{ name: /^OTHER/, label: 'Other', reads: ['hr', 'sleep'], alarms: 0, finds: false }],
    setup: async link => ({ battery: hear((await link.ask('w', say({ q: 'battery' }), { match: () => true }))[0]).pct, charging: false, firmware: null }),
    async *sync(link) {
      const got = await link.ask('w', say({ q: 'all' }), { match: () => true, done: g => hear(g[g.length - 1]).end === true })
      for (const x of got.map(hear)) {
        if (x.hr) yield { kind: 'curve', metric: 'hr', points: [[Math.floor(x.t / 60), x.hr]] }
        if (x.slept) yield { kind: 'sleep', sleeps: [{ start: x.slept[0] * 1000, end: x.slept[1] * 1000, stages: [] }] }
      }
      yield { kind: 'read', what: 'hr' }
      yield { kind: 'read', what: 'sleep' }
    },
  }
  const t = NOW / 1000
  let heard: (c: string, b: Uint8Array) => void = () => {}
  const radio: Radio = {
    read: async () => new Uint8Array(),
    async write(_c, b) {
      const all = hear(b).q === 'battery' ? [{ pct: 50 }] : [{ t: t - 3600, hr: 61 }, { t: t - 60, hr: 64 }, { slept: [t - 9 * 3600, t - 2 * 3600] }, { end: true }]
      for (const x of all) heard('n', say(x))
    },
  }
  const c = createLink(radio, noPause)
  heard = c.heard
  assert.equal((await other.setup(c.link, ctx())).battery, 50)
  const s = sink()
  await readBand(other, c.link, 'Other', ctx(), s.save)
  assert.deepEqual(s.of('hr').map(p => p[1]), [61, 64])
  assert.equal(s.sleeps.length, 1)
  assert.deepEqual(Object.keys(s.read), ['hr', 'sleep'])
})

test('the sample day adds up', () => {
  for (let seed = 0; seed < 12; seed++) {
    const s = sampleDay(seed).sleep![0]
    assert.equal(s.stages.reduce((n, x) => n + x[1], 0), 1440 - s.start + s.end)
    assert.ok(s.stages.every(x => x[1] > 0 && x[1] < 256))
  }
})
