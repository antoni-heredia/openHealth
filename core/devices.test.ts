import { test } from 'node:test'
import assert from 'node:assert/strict'
import { currentTimeBytes, deviceTimeToMs, hexBytes, parseBloodPressure, parseWeight, sfloat } from './gatt.ts'
import { MiWeighInTracker, miSourceRef, parseMiAdvert } from './xiaomi.ts'
import { composition, visceralFat } from './body.ts'

test('SFLOAT: exponent and mantissa, and the special values', () => {
  assert.equal(sfloat(0x78, 0x00), 120)
  assert.equal(sfloat(0xa0, 0xf0), 16) // 160 × 10^-1
  assert.equal(sfloat(0x6b, 0xf0), 10.7)
  assert.equal(sfloat(0xff, 0x0f), -1) // mantissa −1
  assert.equal(sfloat(0xff, 0x07), null) // NaN
  assert.equal(sfloat(0x00, 0x08), null) // NRes
})

test('a blood-pressure measurement with everything: time, pulse, user, status', () => {
  const r = parseBloodPressure(hexBytes('1e 7800 5000 5d00 ea07 0c 15 08 1e 0f 4000 01 0400'))!
  assert.equal(r.sys, 120)
  assert.equal(r.dia, 80)
  assert.equal(r.map, 93)
  assert.deepEqual(r.time, { year: 2026, month: 12, day: 21, hour: 8, minute: 30, second: 15 })
  assert.equal(r.pulse, 64)
  assert.equal(r.userId, 1)
  assert.equal(r.irregular, true)
  assert.equal(r.movement, false)
})

test('blood pressure in kPa comes back in mmHg; the bare minimum reads too', () => {
  const r = parseBloodPressure(hexBytes('01 a0f0 6bf0 ff07'))!
  assert.equal(r.sys, 120)
  assert.equal(r.dia, 80)
  assert.equal(r.map, null)
  assert.equal(r.pulse, null)
  assert.equal(r.time, null)
  assert.equal(parseBloodPressure(hexBytes('00 7800')), null)
  // A time the monitor does not know (year 0) is no time
  assert.equal(parseBloodPressure(hexBytes('02 7800 5000 5d00 0000 00 00 00 00 00'))!.time, null)
})

test('weight measurement in kg and in pounds', () => {
  assert.equal(parseWeight(hexBytes('00 803e'))!.kg, 80)
  // 176.4 lb
  assert.equal(parseWeight(hexBytes('01 e844'))!.kg, 80.01)
  assert.equal(parseWeight(hexBytes('00 ffff')), null)
})

test('the monitor clock: read as local time, and set from the phone', () => {
  // 08:30 in Madrid in December is 07:30 UTC; in July 06:30 UTC
  assert.equal(deviceTimeToMs({ year: 2026, month: 12, day: 21, hour: 8, minute: 30, second: 0 }, 'Europe/Madrid'), Date.UTC(2026, 11, 21, 7, 30))
  assert.equal(deviceTimeToMs({ year: 2026, month: 7, day: 1, hour: 8, minute: 30, second: 0 }, 'Europe/Madrid'), Date.UTC(2026, 6, 1, 6, 30))
  // Monday 21 December 2026, 08:30:15 in Madrid
  assert.deepEqual([...currentTimeBytes(Date.UTC(2026, 11, 21, 7, 30, 15), 'Europe/Madrid')], [0xea, 0x07, 12, 21, 8, 30, 15, 1, 0, 1])
})

test('Xiaomi advertisements: weight, impedance, stable, stepped off', () => {
  // A real weigh-in as published by ESPHome users: stable, impedance 500 Ω, 76.42 kg, stepped off
  const a = parseMiAdvert(hexBytes('02 a6 e607 01 0b 0e 22 1c f401 b43b'))!
  assert.equal(a.kg, 76.42)
  assert.equal(a.impedance, 500)
  assert.equal(a.stable, true)
  assert.equal(a.removed, true)
  assert.deepEqual(a.time, { year: 2022, month: 1, day: 11, hour: 14, minute: 34, second: 28 })
  // Pounds: 168.5 lb
  assert.equal(parseMiAdvert(hexBytes('03 20 e607 01 0b 0e 22 1c 0000 d241'))!.kg, 76.43)
  // Impedance flag set but no value yet: none
  assert.equal(parseMiAdvert(hexBytes('02 22 e607 01 0b 0e 22 1c 0000 b43b'))!.impedance, null)
  assert.equal(parseMiAdvert(hexBytes('02 22 e607')), null)
})

test('one weigh-in from its advertisements', () => {
  const ad = (c1: string, imp: string, w: string) => parseMiAdvert(hexBytes(`02 ${c1} ea07 0c 15 07 2d 00 ${imp} ${w}`))!
  const t = new MiWeighInTracker()
  assert.equal(t.feed(ad('00', '0000', '583b')), null) // still moving
  assert.equal(t.feed(ad('20', '0000', 'b43b')), null) // stable, no impedance yet
  assert.equal(t.current?.kg, 76.42)
  const done = t.feed(ad('22', 'f401', 'b43b'))!
  assert.deepEqual([done.kg, done.impedance], [76.42, 500])
  // Repeats give the same one
  assert.equal(t.feed(ad('a2', 'f401', 'b43b')), done)
  // In shoes: stable without impedance, then off the scale
  const s = new MiWeighInTracker()
  s.feed(ad('20', '0000', 'b43b'))
  const off = s.feed(ad('a0', '0000', 'b43b'))!
  assert.deepEqual([off.kg, off.impedance], [76.42, null])
  assert.equal(miSourceRef('C8:47:8C:AA:BB:CC', done.time), 'mi-c8478caabbcc-20261221074500')
})

test('body composition stays in plausible ranges', () => {
  const man = composition({ kg: 80, impedance: 500, heightCm: 178, age: 31, sex: 'm' })!
  assert.ok(man.fatPct > 12 && man.fatPct < 30, `fat ${man.fatPct}`)
  assert.ok(man.waterPct > 45 && man.waterPct < 65, `water ${man.waterPct}`)
  assert.ok(man.boneKg > 2 && man.boneKg < 4.5, `bone ${man.boneKg}`)
  assert.ok(man.muscleKg > 50 && man.muscleKg < 70, `muscle ${man.muscleKg}`)
  assert.ok(man.visceralFat >= 1 && man.visceralFat < 20, `visceral ${man.visceralFat}`)
  const woman = composition({ kg: 60, impedance: 550, heightCm: 165, age: 40, sex: 'f' })!
  assert.ok(woman.fatPct > 20 && woman.fatPct < 40, `fat ${woman.fatPct}`)
  // Higher impedance, more fat (less water conducts)
  assert.ok(composition({ kg: 80, impedance: 650, heightCm: 178, age: 31, sex: 'm' })!.fatPct > man.fatPct)
  // Out of the formulas' range
  assert.equal(composition({ kg: 30, impedance: 500, heightCm: 140, age: 8, sex: 'm' }), null)
  assert.equal(composition({ kg: 80, impedance: 50, heightCm: 178, age: 31, sex: 'm' }), null)
  assert.ok(visceralFat({ kg: 95, heightCm: 175, age: 50, sex: 'm' }) > visceralFat({ kg: 70, heightCm: 175, age: 50, sex: 'm' }))
})

test('openGym weigh-ins: typed ones, Health Connect ones under their own id, the day value only alone', async () => {
  const { openGymWeighIns, openGymUrl } = await import('./opengym.ts')
  const state = { unit: 'kg', bodyweight: [
    { d: '2025-05-20', w: 123, t: 1792876425410 },
    { d: '2026-04-01', w: 133, ins: [{ id: '0', at: null, w: 133 }, { id: 'h7d6km', at: '20:40', w: 133, t: 1775068800000, src: 'hc', sid: '668d7d04' }] },
    { d: '2026-06-02', w: 128, ins: [{ id: '0', at: null, w: 128 }, { id: 'a1', at: '07:15', w: 128.4 }] },
    { d: '2026-06-03', w: 128, ins: [{ id: '0', at: null, w: 128 }] },
    { d: '2026-06-04', gone: true, w: 1 },
    { d: 'nope', w: 80 },
  ] }
  const r = openGymWeighIns(state, 'Europe/Madrid', Date.UTC(2026, 11, 21))
  assert.deepEqual(r.map(m => [m.source, m.sourceRef, (m.value as { kg: number }).kg]), [
    ['opengym', 'og-2025-05-20-0', 123],
    ['healthconnect', '668d7d04', 133],
    ['opengym', 'og-2026-06-02-a1', 128.4],
    ['opengym', 'og-2026-06-03-0', 128],
  ])
  assert.equal(r[1].at, 1775068800000)
  assert.equal(r[2].at, Date.UTC(2026, 5, 2, 5, 15)) // 07:15 in Madrid in summer
  assert.equal(r[0].at, Date.UTC(2025, 4, 20, 10, 0)) // midday in Madrid
  assert.equal((openGymWeighIns({ unit: 'lb', bodyweight: [{ d: '2026-01-01', w: 220 }] }, 'UTC')[0].value as { kg: number }).kg, 99.79)
  assert.equal(openGymUrl('https://opengym.toniheredia.com/'), 'https://opengym.toniheredia.com')
  assert.equal(openGymUrl('http://opengym.toniheredia.com'), null)
  assert.equal(openGymUrl('https://localhost:8080'), null)
  assert.equal(openGymUrl('https://192.168.1.10'), null)
  assert.equal(openGymUrl('https://user:pw@gym.example.com'), null)
})

test('visceral fat by Xiaomi\'s formula (the male branch with its + 63)', () => {
  // 92.4 kg, 176 cm, a man of 40 → 14.2 (Zepp shows it cut to 14)
  const v = visceralFat({ kg: 92.4, heightCm: 176, age: 40, sex: 'm' })
  assert.ok(Math.abs(v - 14.21) < 0.01, String(v))
})

test('a Zepp Life BODY export', async () => {
  const { parseZeppBody } = await import('./zepp.ts')
  const csv = [
    'time,weight,height,bmi,fatRate,bodyWaterRate,boneMass,metabolism,muscleRate,visceralFat',
    '2022-04-03 10:12:41+0000,96.2,176.0,31.1,32.5,48.2,3.3,1952.0,61.6,14.0',
    '2022-04-03 11:05:18+0000,96.2,176.0,31.1,32.5,48.2,3.3,1952.0,61.6,14.0',
    '2022-08-14 08:31:07+0000,97.5,176.0,31.5,null,null,null,null,null,null',
    '2026-11-15 07:42:10+0000,92.4,176.0,29.8,30.94106,49.30808,3.2524386,1890.0,60.558022,14.0',
    '2026-11-15 07:20:03+0000,61.2,162.0,23.3,null,null,null,null,null,null',
    '2022-08-20 13:17:00+0000,0.21,176.0,0.1,null,null,null,null,null,null',
    'garbage,,',
  ].join('\n')
  const r = parseZeppBody(csv, 'Europe/Madrid')
  assert.equal(r.length, 3)
  assert.deepEqual(r[0].value, { kg: 96.2, fatPct: 32.5, waterPct: 48.2, boneKg: 3.3, muscleKg: 61.6, visceralFat: 14, bmrKcal: 1952, method: 'zepp' })
  // Knowing the person, the impedance comes back for the precise row
  const withImp = parseZeppBody(csv, 'Europe/Madrid', 176, { birthDate: '1986-05-10', sex: 'm' })
  assert.ok((withImp[2].value as { impedance?: number }).impedance! > 300, JSON.stringify(withImp[2].value))
  assert.deepEqual(r[1].value, { kg: 97.5 })
  assert.equal(r[2].at, Date.UTC(2026, 10, 15, 7, 42, 10))
  assert.equal(r[2].sourceRef, 'zepp-' + Date.UTC(2026, 10, 15, 7, 42, 10))
  assert.throws(() => parseZeppBody('a,b\n1,2', 'UTC'))
  // Someone else's profile: only with their height
  const theirs = parseZeppBody(csv, 'UTC', 162)
  assert.deepEqual(theirs.map(m => (m.value as { kg: number }).kg), [61.2])
})

test('composition methods: Wu 2015 (foot-to-foot), Sun 2003 with Janssen muscle, Xiaomi', async () => {
  const { compositionBy, ffmWu2015, ffmSun2003, smmJanssen2000 } = await import('./body.ts')
  const x = { kg: 92, impedance: 450, heightCm: 176, age: 40, sex: 'm' as const }
  // By hand: 13.055 + 0.204·92 + 0.394·30976/450 − 0.136·40 + 8.125
  assert.ok(Math.abs(ffmWu2015(x) - 61.63) < 0.05, String(ffmWu2015(x)))
  // −10.678 + 0.262·92 + 0.652·30976/450 + 0.015·450
  assert.ok(Math.abs(ffmSun2003(x) - 65.06) < 0.05, String(ffmSun2003(x)))
  // 0.401·30976/450 + 3.825 − 0.071·40 + 5.102
  assert.ok(Math.abs(smmJanssen2000(x) - 33.69) < 0.05, String(smmJanssen2000(x)))
  // Every method gives the five measures: its own fat and water, Xiaomi's bone and visceral fat, muscle from them
  const mi = compositionBy('xiaomi', x)!
  const wu = compositionBy('wu2015', x)!
  assert.deepEqual(Object.keys(wu).sort(), ['bmrKcal', 'boneKg', 'fatPct', 'muscleKg', 'visceralFat', 'waterPct'])
  assert.equal(wu.fatPct, 33)
  assert.equal(wu.waterPct, 49)
  assert.equal(wu.bmrKcal, 1701)
  assert.equal(wu.boneKg, mi.boneKg)
  assert.equal(wu.visceralFat, mi.visceralFat)
  assert.ok(Math.abs(wu.muscleKg - (92 * (1 - 0.33) - mi.boneKg)) < 0.01)
  const sun = compositionBy('sun2003', x)!
  assert.equal(sun.fatPct, 29.3)
  assert.ok(sun.muscleKg > wu.muscleKg, 'less fat, more muscle')
  // A woman, Sun's own equation
  // A woman, Sun's own equation: −9.529 + 0.168·62 + 0.696·27225/520 + 0.016·520
  assert.ok(Math.abs(ffmSun2003({ ...x, kg: 62, heightCm: 165, sex: 'f', impedance: 520 }) - 45.65) < 0.05)
  assert.equal(compositionBy('wu2015', { ...x, age: 15 }), null)
})

test('the impedance back from a Xiaomi composition (Zepp Life gives the composition only)', async () => {
  const { impedanceFromXiaomi, composition, fatPct } = await import('./body.ts')
  const x = { kg: 92.4, heightCm: 176, age: 40, sex: 'm' as const }
  const c = composition({ ...x, impedance: 452 })!
  const exact = fatPct({ ...x, impedance: 452 })
  assert.equal(impedanceFromXiaomi(x, exact, { waterPct: c.waterPct, boneKg: c.boneKg }), 452)
  // With the fat to one decimal, as older exports give it: a few ohms off at most
  const r = impedanceFromXiaomi(x, c.fatPct, { waterPct: c.waterPct, boneKg: c.boneKg })!
  assert.ok(Math.abs(r - 452) < 12, String(r))
  // Water that does not fit Xiaomi's formulas: not from them, no impedance
  assert.equal(impedanceFromXiaomi(x, exact, { waterPct: c.waterPct + 3 }), null)
  // Visceral fat cut to its whole number, as Mi Fit and Zepp
  assert.equal(Number.isInteger(c.visceralFat), true)
})
