import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CurveInput, Metric } from '../curves.ts'
import { hexBytes } from '../gatt.ts'
import { sleepStats, type SleepInput } from '../sleep.ts'
import { bandClock, WARNINGS, type BandContext, type BandWarnings, type What } from './driver.ts'
import { FakeH59, type FakeOptions } from './fake.ts'
import { FakeUltra } from './fakeUltra.ts'
import { abilities, alarmBytes, GLORY, gloryfit, NOBODY, parseHours, parseNights, parseNow, parsePressures, parseSlots, SAY, saying, stillBytes } from './gloryfit.ts'
import { recognise, speaks } from './index.ts'
import { BandError, createLink } from './link.ts'
import { readBand } from './read.ts'

const TZ = 'Europe/Madrid'
// 29 December 2026, 9:20 in Madrid
const NOW = Date.UTC(2026, 11, 29, 8, 20)
const ctx = (o: Partial<BandContext> = {}): BandContext => ({ now: NOW, tz: TZ, model: gloryfit.models[0], clocks: [], since: () => 0, off: [], ...o })
const local = (ms: number) => new Date(ms).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16)
const clock = bandClock(ctx())
const said = (p: [number, number][]) => p.map(([m, v]) => `${local(m * 60_000)} ${v}`)

function connect(o: Partial<FakeOptions> & { off?: boolean; takes?: number } = {}) {
  const band = new FakeUltra({ now: () => NOW, ...o })
  const c = createLink(band, { pause: async () => {} })
  band.listen(c.heard)
  return { band, ...c }
}
function sink() {
  const curves: CurveInput[] = [], sleeps: SleepInput[] = [], read: Record<string, number> = {}
  return {
    curves, sleeps, read,
    save: { async curve(c: CurveInput) { curves.push(c) }, async sleeps(s: SleepInput[]) { sleeps.push(...s) }, async read(w: What, upTo: number) { read[w] = upTo } },
    of: (m: string) => curves.filter(c => c.metric === m).flatMap(c => c.points),
  }
}

// The two packets Gadgetbridge's code quotes from a real one, with the hours it reads in them
test('heart rate and oxygen: two hours, a value every ten minutes, the last one on the hour', () => {
  const hr = said(parseSlots('hr', [hexBytes('f707e90703083030315c2f2f2e2f2f353331')], clock))
  assert.equal(hr.length, 12)
  assert.equal(hr[0], '2025-07-03 06:10 48')
  assert.ok(['2025-07-03 07:00 47', '2025-07-03 07:20 47', '2025-07-03 07:40 53', '2025-07-03 08:00 49'].every(x => hr.includes(x)), hr.join())
  assert.deepEqual(said(parseSlots('spo2', [hexBytes('34fa07e907030400ffff60ffff61ffff61ffff60')], clock)),
    ['2025-07-03 02:30 96', '2025-07-03 03:00 97', '2025-07-03 03:30 97', '2025-07-03 04:00 96'])
  // Midnight's: the last of it is the new day, the rest the evening before
  const night = said(parseSlots('hr', [hexBytes('f707ea0c1d00' + '3c'.repeat(12))], clock))
  assert.deepEqual([night[0], night[11]], ['2026-12-28 22:10 60', '2026-12-29 00:00 60'])
  // Cut, or a date that is none
  assert.deepEqual(parseSlots('hr', [hexBytes('f707ea'), hexBytes('f707ea0d1d083c3c')], clock), [])
})

test('stress, between the mood and the tiredness; variability, an hour in two bytes', () => {
  // Only the one of 17:00, and nothing yet of the rest
  assert.deepEqual(said(parseSlots('stress', [hexBytes('44fa07ea0c011200' + 'ff'.repeat(15) + '012200' + 'ff'.repeat(18))], clock)), ['2026-12-01 17:00 34'])
  assert.deepEqual(said(parseSlots('hrv', [hexBytes('5cea07ea0c010a00' + 'ffff'.repeat(3) + '002d' + '0000' + '0104')], clock)), ['2026-12-01 09:40 45', '2026-12-01 10:00 260'])
  assert.deepEqual(parseSlots('hrv', [hexBytes('5ceafd11'), hexBytes('5cea07ea0c1c100000')], clock), [])
  // Every five minutes: the hour in twelve, as some do
  const five = said(parseSlots('hr', [hexBytes('f707ea0c1c10' + '3c'.repeat(12))], clock, 5))
  assert.deepEqual([five[0], five[11]], ['2026-12-28 15:05 60', '2026-12-28 16:00 60'])
})

test('what it can do, from its two lists', () => {
  const none = '00'.repeat(20)
  assert.deepEqual(abilities(hexBytes(none), hexBytes(none)), { stress: false, hrv: false, pressure: false, fives: false, pulseEvery: false })
  // The first and the sixth list of the first; the eighth and the eleventh in the other
  assert.deepEqual(abilities(hexBytes('00'.repeat(4) + '20' + '00'.repeat(12) + '100000'), hexBytes('00f4' + '00'.repeat(6) + '800020' + '00'.repeat(7) + '0200')), { stress: true, hrv: true, pressure: true, fives: true, pulseEvery: true })
  assert.deepEqual(abilities(hexBytes('ffff'), hexBytes('')), { stress: false, hrv: false, pressure: false, fives: false, pulseEvery: false })
})

test('blood pressures, the two numbers at their minute', () => {
  const { sys, dia } = parsePressures([hexBytes('c807ea0c1c0805764c'), hexBytes('c807ea0c1c15280000'), hexBytes('c807ea0c1c15284c76'), hexBytes('c807ea0c1c1528'), hexBytes('c8fd11')], clock)
  // None in it, the lower above the higher, cut: left out, both numbers of it
  assert.deepEqual([said(sys), said(dia)], [['2026-12-28 08:05 118'], ['2026-12-28 08:05 76']])
})

test('steps, by the hour, and the minutes run and walked', () => {
  const all = (...packets: string[]) => { const h = parseHours(packets.map(hexBytes), clock); return [said(h.steps), said(h.run), said(h.walk)] }
  assert.deepEqual(all('b207ea0c1c0d0539' + '0000000000' + '003b090539', 'b207ea0c1c0e0000'), [['2026-12-28 13:00 1337'], [], ['2026-12-28 13:00 9']])
  // 20 minutes run and 12 walked in the same hour; a few steps here and there, no minute of it; one cut short, and one of 61 minutes
  assert.deepEqual(all('b207ea0c1c1311d0' + '0519140c80' + '1e370c0550', 'b207ea0c1c140060' + '0000000000' + '0a2c000060', 'b207ea0c1c150064', 'b207ea0c1c160064' + '003b3d0064' + '0000000000'),
    [['2026-12-28 19:00 4560', '2026-12-28 20:00 96', '2026-12-28 21:00 100', '2026-12-28 22:00 100'], ['2026-12-28 19:00 20'], ['2026-12-28 19:00 12']])
})

test('its warnings: the heart rates go with who wears it, not having moved on its own', async () => {
  const { band, link } = connect()
  const want: BandWarnings = { still: { on: true, every: 45, from: 9 * 60 + 30, to: 20 * 60 }, high: { on: true, bpm: 130 }, low: { on: false, bpm: 45 } }
  await gloryfit.setWarnings!(link, want)
  assert.deepEqual(band.warns, { high: 130, low: 0, still: [0xd3, 1, 45, 2, 3, 1, 0, 9, 30, 20, 0, 0] })
  // Said again on every connection, as who wears it is; without any, none
  band.warns.high = 0
  await gloryfit.setup(link, ctx({ warnings: { ...want, low: { on: true, bpm: 45 } } }))
  assert.deepEqual([band.warns.high, band.warns.low], [130, 45])
  await gloryfit.setup(link, ctx())
  assert.deepEqual([band.warns.high, band.warns.low], [255, 0])
  assert.deepEqual(saying(), NOBODY)
  assert.equal(stillBytes(WARNINGS.still)[1], 0)
  // Not confirmed: said so
  await assert.rejects(gloryfit.setWarnings!(connect({ silent: [SAY.still] }).link, want), BandError)
})

const stage = (h: number, m: number, s: number, minutes: number) => [h, m, s, 1, minutes >> 8, minutes & 0xff]
const head = (d: number, n: number) => Uint8Array.of(SAY.sleep, 1, 7, 0xea, 12, d, n)
const shown = (s: ReturnType<typeof parseNights>) => s.map(x => [local(x.start), local(x.end), x.stages.map(([m, k]) => `${k} ${m}`).join(', ')])

test('a night in two pieces, that began the evening before', () => {
  const s = parseNights([head(29, 5), Uint8Array.of(SAY.stages, ...stage(23, 25, 2, 20), ...stage(23, 45, 1, 60)),
    Uint8Array.of(SAY.stages, ...stage(0, 45, 4, 15), ...stage(1, 0, 3, 5), ...stage(1, 5, 2, 300)), Uint8Array.of(SAY.sleep, 2)], clock)
  assert.deepEqual(shown(s), [['2026-12-28 23:25', '2026-12-29 06:05', 'light 20, deep 60, rem 15, awake 5, light 300']])
})

test('one that began after midnight; a nap in the same list and one of its own; gaps, and stages one over the other', () => {
  assert.deepEqual(shown(parseNights([head(28, 4), Uint8Array.of(SAY.stages, ...stage(0, 30, 2, 60), ...stage(1, 40, 1, 60), ...stage(2, 30, 9, 30), ...stage(16, 0, 2, 25))], clock)), [
    ['2026-12-28 00:30', '2026-12-28 03:00', 'light 60, awake 10, deep 50, asleep 30'], ['2026-12-28 16:00', '2026-12-28 16:25', 'light 25']])
  assert.deepEqual(shown(parseNights([head(28, 1), Uint8Array.of(SAY.stages, ...stage(15, 0, 2, 40))], clock)), [['2026-12-28 15:00', '2026-12-28 15:40', 'light 40']])
  // The echo of the question, a night without stages, stages of no night
  assert.deepEqual(parseNights([Uint8Array.of(SAY.stages, ...stage(1, 0, 2, 9)), Uint8Array.of(SAY.sleep, 1), head(28, 0)], clock), [])
})

test('setting it up: its clock and what it measures by itself', async () => {
  const { band, link } = connect()
  assert.equal(await gloryfit.answers(link), true)
  assert.deepEqual(await gloryfit.setup(link, ctx()), { battery: 82, charging: false, firmware: 'RB396L73AV001150' })
  assert.equal(new Date(band.wall()).toISOString().slice(0, 16), '2026-12-29T09:20')
  assert.deepEqual([band.heartRate, ...[SAY.spo2, SAY.stress, SAY.hrv].map(x => band.every.get(x))], [true, 10, 10, 10])
})

test('a whole read, and again', async () => {
  const { link } = connect()
  await gloryfit.setup(link, ctx())
  const a = sink()
  await readBand(gloryfit, link, 'H59 Ultra', ctx(), a.save)
  assert.deepEqual(Object.keys(a.read).sort(), ['bp_dia', 'bp_sys', 'hr', 'hrv', 'run_min', 'sleep', 'spo2', 'steps', 'stress', 'walk_min'])
  assert.equal(a.sleeps.length, 8)
  const night = a.sleeps.find(x => local(x.end).startsWith('2026-12-29'))!
  const st = sleepStats(night as never)
  assert.ok(st.asleep > 400 && st.deep > 60 && st.rem > 60, JSON.stringify(st))
  assert.ok(a.curves.every(c => c.points.every(p => p[0] * 60_000 <= NOW)))
  // The whole of yesterday every ten minutes, and nothing of what it measured while being read
  assert.equal(a.of('hr').filter(p => local(p[0] * 60_000).startsWith('2026-12-28')).length, 24 * 6)
  assert.ok(a.of('spo2').length > 700)
  // Midnight's packet is the evening before, whether it brings two hours or one
  for (const m of ['stress', 'hrv']) assert.equal(a.of(m).filter(p => local(p[0] * 60_000).startsWith('2026-12-28')).length, 24 * 6, m)
  // The two hours in course: up to 9:20
  assert.equal(local(Math.max(...a.of('hr').map(p => p[0])) * 60_000), '2026-12-29 09:20')
  const steps = a.of('steps').filter(p => local(p[0] * 60_000).startsWith('2026-12-28')).reduce((n, p) => n + p[1], 0)
  assert.ok(steps > 9000, String(steps))
  assert.deepEqual(said(a.of('run_min')).filter(x => x.startsWith('2026-12-28')), ['2026-12-28 19:00 44'])
  assert.ok(a.of('walk_min').some(p => local(p[0] * 60_000) === '2026-12-28 13:00'))
  // Two a day, and today's of the evening still to come
  assert.deepEqual([a.of('bp_sys').length, a.of('bp_sys').map(p => p[0])], [15, a.of('bp_dia').map(p => p[0])])
  // Hours it had not handed over yet the last time are not missed: a day back is read again, not the week
  const b = sink()
  await readBand(gloryfit, link, 'H59 Ultra', ctx({ since: w => a.read[w] ?? 0 }), b.save)
  assert.ok(b.of('hr').length > 100 && b.of('hr').length < 200, String(b.of('hr').length))
  assert.equal(b.sleeps.length, 1)
})

test('one just out of its box: nothing, and nothing made up', async () => {
  const { link } = connect({ days: {} })
  await gloryfit.setup(link, ctx())
  const s = sink()
  assert.deepEqual(await readBand(gloryfit, link, 'H59 Ultra', ctx(), s.save), { points: 0, sleeps: 0 })
  assert.deepEqual(Object.keys(s.read).sort(), ['bp_dia', 'bp_sys', 'hr', 'hrv', 'run_min', 'sleep', 'spo2', 'steps', 'stress', 'walk_min'])
})

test('it goes away half way through an answer: what had come is kept, and read again later', async () => {
  const c = connect()
  const tell = c.heard
  let n = 0
  c.band.listen((ch, b) => { if (b[0] === SAY.heartRate && ++n > 20) { c.gone(); return } tell(ch, b) })
  const s = sink()
  await assert.rejects(readBand(gloryfit, c.link, 'H59 Ultra', ctx(), s.save), (e: unknown) => e instanceof BandError && e.code === 'disconnected')
  assert.equal(s.sleeps.length, 8)
  assert.ok(s.of('hr').length > 100)
  assert.deepEqual(Object.keys(s.read), ['sleep'])
})

test('its three alarms, and finding it', async () => {
  // Monday to Friday 7:30, as Gadgetbridge writes it
  assert.deepEqual([...alarmBytes(1, { hour: 7, minute: 30, days: [0, 1, 2, 3, 4], on: true })], [0xab, 0b0111110, 7, 30, 2, 10, 2, 0, 1])
  const { band, link } = connect()
  await gloryfit.setAlarms!(link, [{ hour: 7, minute: 30, days: [0], on: true }, { hour: 9, minute: 0, days: [5, 6], on: false }])
  assert.deepEqual(band.alarms, [[0xab, 2, 7, 30, 2, 10, 2, 0, 1], [0xab, 0b1000001, 9, 0, 0, 0, 0, 0, 2], [0xab, 0, 0, 0, 0, 0, 0, 0, 3]])
  await gloryfit.find!(link)
  assert.equal(band.buzzes, 3)
})

// Two bands are sold as the same one: the name does not say which way it talks, the band does
test('a band called H59 Ultra: which of the two ways it answers to', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const tryOn = async (band: FakeH59 | FakeUltra, channels = band.channels.flatMap(s => s.chars)) => {
    const c = createLink({ read: x => band.read(x), write: async (ch, b) => { await band.write(ch, b).catch(() => {}) } }, { pause: async () => {} })
    const notes: string[] = [], heard = new Set<string>()
    band.listen((ch, b) => { if (heard.has(ch)) c.heard(ch, b) })
    let r: Awaited<ReturnType<typeof speaks>> | undefined
    speaks(recognise('H59 Ultra'), new Set(channels), async ch => { heard.add(ch) }, c.link, x => notes.push(x)).then(x => { r = x })
    while (r === undefined) { await new Promise(f => setImmediate(f)); t.mock.timers.tick(1000) }
    return { r: typeof r === 'string' ? r : r.map(w => w.driver.id).join(' '), notes }
  }
  const now = () => NOW
  assert.equal((await tryOn(new FakeH59({ now }))).r, 'yawell')
  const ultra = await tryOn(new FakeUltra({ now }))
  assert.equal(ultra.r, 'gloryfit')
  assert.match(ultra.notes[0], /QWatch Pro.*does not have its channels/)
  // The channels of both, but it only answers in one
  const both = [...new FakeH59({ now }).channels, ...new FakeUltra({ now }).channels].flatMap(s => s.chars)
  const quiet = await tryOn(new FakeUltra({ now }), both)
  assert.equal(quiet.r, 'gloryfit')
  assert.match(quiet.notes[0], /does not answer/)
  assert.equal((await tryOn(new FakeUltra({ now, silent: [SAY.battery] }))).r, 'silent')
  assert.equal((await tryOn(new FakeUltra({ now }), [GLORY.write])).r, 'no-channels')
})

test('what it says of what it measures now: only good values, and when it is over', () => {
  const now = (metric: 'hr' | 'spo2' | 'hrv' | 'stress' | 'bp_sys', ...all: string[]) => all.map(x => parseNow(metric, hexBytes(x)))
  const [more, over] = [{ value: null, over: false }, { value: null, over: true }]
  // Live, as others of the family do, and at the end, as an H59 Ultra: ff when it was stopped too early
  assert.deepEqual(now('hr', 'e511', 'e511005e', 'e5110100', 'e5000042', 'e500ff00', 'e500', 'f702'), [more, { value: 94, over: false }, more, { value: 66, over: true }, over, over, null])
  assert.deepEqual(now('spo2', '3411', '34000060', '3400ffff', '34000032', '34fa07ea0c1c1000'), [more, { value: 96, over: true }, over, over, null])
  assert.deepEqual(now('hrv', '5c1000', '5c1100003a', '5c11ffffff', '5c11', '5cea07ea0c1c1000'), [more, { value: 58, over: true }, over, over, null])
  assert.deepEqual(now('stress', '4411', '440001220000', '4411f3', '440001220001', '44fa07ea0c1c1000'), [more, { value: 34, over: true }, over, over, null])
  assert.deepEqual(now('bp_sys', 'c711', 'c71100754a', 'c71100', 'c70000764c', 'c700ff764c', 'c700000000', 'c7000076', 'c7fd', 'c7ff', 'c703', 'c807ea0c1c0805764c'),
    [more, { value: 117, dia: 74, over: false }, more, { value: 118, dia: 76, over: true }, over, over, over, over, over, null, null])
})

test('what the person does not want measured by itself is turned off, and on again', async () => {
  const { band, link } = connect()
  const on = () => [band.heartRate, ...[SAY.spo2, SAY.stress, SAY.hrv].map(x => !!band.every.get(x))]
  await gloryfit.setup(link, ctx({ off: ['hr', 'hrv'] }))
  assert.deepEqual(on(), [false, true, true, false])
  // Measured when asked for, and still off after
  const v: number[] = []
  await gloryfit.measure!(link, 'hr', x => v.push(x), new AbortController().signal, ['hr', 'hrv'])
  assert.deepEqual([v, band.heartRate], [[66], false])
  assert.deepEqual(await gloryfit.automatic!(link, ctx({ off: ['spo2'] })), [])
  assert.deepEqual(on(), [true, false, true, true])
  const deaf = connect({ silent: [SAY.spo2] })
  assert.deepEqual(await gloryfit.automatic!(deaf.link, ctx({ off: ['spo2'] })), ['spo2'])
})
test('measuring now: the band says it at the end, by itself or when told to', async () => {
  const { band, link } = connect()
  await gloryfit.setup(link, ctx())
  band.asked = []
  const measured = async (metric: Metric, stop = new AbortController().signal) => { const v: number[] = []; await gloryfit.measure!(link, metric, x => v.push(x), stop); return v }
  assert.deepEqual(await measured('hr'), [66])
  // The one of the whole day off, so that it listens, and on again
  assert.deepEqual(band.asked, [SAY.heartRate, SAY.pulse, SAY.heartRate])
  assert.deepEqual([band.measuring, band.heartRate], [0, true])
  assert.deepEqual([await measured('spo2'), await measured('stress'), await measured('temp')], [[97], [34], []])
  const both: unknown[] = []
  await gloryfit.measure!(link, 'bp_sys', (sys, dia) => both.push([sys, dia]), new AbortController().signal)
  assert.deepEqual([both, band.measuring], [[[118, 76]], 0])
  // The link is free for the next question
  assert.equal((await gloryfit.setup(link, ctx())).battery, 82)
})

test('measuring now, stopped: what it has by then, if it has it', async () => {
  const { band, link } = connect({ takes: 60 })
  const measured = async (metric: Metric, ms: number) => {
    const v: number[] = [], stop = new AbortController()
    setTimeout(() => stop.abort(), ms)
    await gloryfit.measure!(link, metric, x => v.push(x), stop.signal)
    assert.equal(band.measuring, 0)
    return v
  }
  assert.deepEqual([await measured('hr', 5), await measured('hr', 45), await measured('hrv', 5), await measured('hrv', 45)], [[], [66], [], [58]])
  assert.equal(band.heartRate, true)
  // One it was taking by itself ends as this one begins: its value is not this one's
  const tell = band.write.bind(band)
  band.write = async (ch, b) => { if (b[0] === SAY.spo2 && b[1] === 0x11) band.push(Uint8Array.of(SAY.spo2, 0, 0, 91)); return tell(ch, b) }
  assert.deepEqual(await measured('spo2', 500), [97])
})

test('measuring now on a table, or gone half way', async () => {
  const table = connect({ off: true })
  for (const m of ['hr', 'spo2', 'stress', 'bp_sys'] as const) await gloryfit.measure!(table.link, m, () => assert.fail('nothing to measure'), new AbortController().signal)
  assert.equal(table.band.measuring, 0)
  const far = connect({ takes: 40 })
  setTimeout(() => far.gone(), 10)
  await assert.rejects(gloryfit.measure!(far.link, 'hr', () => assert.fail('it is gone'), new AbortController().signal), (e: BandError) => e.code === 'disconnected')
})

test('who wears it is nobody in particular', async () => {
  // As its maker's app writes it: 170 cm, 70 kg, the screen's five seconds, 8000 steps, no warnings, 40 years old
  assert.equal(Buffer.from(NOBODY).toString('hex'), 'a900aa0046' + '050000' + '1f40' + '00ff00' + '28' + '0100020100')
})
