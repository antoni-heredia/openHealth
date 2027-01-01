import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bestCurves, byDay, checkCurve, curveStats, mergeDay, pointsTag, stepsOfDays, stepsTogether, withBandSteps, type Point } from './curves.ts'

const min = (iso: string) => Date.parse(iso) / 60_000
const NOW = Date.parse('2027-01-20T12:00:00Z')

test('a curve as sent: ordered, once per minute, without what no body gives', () => {
  const at = min('2027-01-20T08:00:00Z')
  const r = checkCurve({ device: ' H59_0A1B ', metric: 'hr', tz: 'Europe/Madrid', points: [[at + 5, 61], [at, 58.4], [at + 10, 0], [at + 15, 255], [at + 5, 62], [min('2027-01-21T08:00:00Z'), 60]] }, NOW)
  assert.ok(r.ok)
  assert.equal(r.c.device, 'H59_0A1B')
  assert.deepEqual(r.c.points, [[at, 58], [at + 5, 62]])
  assert.equal(checkCurve({ device: 'x', metric: 'hr', tz: 'Mars/Base', points: [] }, NOW).ok, false)
  assert.equal(checkCurve({ device: 'x', metric: 'HR; drop', tz: 'UTC', points: [] }, NOW).ok, false)
  assert.equal(checkCurve({ device: 'x', metric: 'hr', tz: 'UTC', points: [[1.5, 60]] }, NOW).ok, false)
  assert.equal(checkCurve({ device: '', metric: 'hr', tz: 'UTC', points: [] }, NOW).ok, false)
  // A metric from a newer app is kept
  const n = checkCurve({ device: 'x', metric: 'glucose', tz: 'UTC', points: [[at, 95.123]] }, NOW)
  assert.ok(n.ok && n.c.points[0][1] === 95.12)
})

test('the points go to the day where the person was, change of hour included', () => {
  const p: Point[] = [[min('2027-01-19T22:55:00Z'), 60], [min('2027-01-19T23:00:00Z'), 61], [min('2027-01-20T10:00:00Z'), 62]]
  assert.deepEqual([...byDay(p, 'Europe/Madrid')].map(([d, l]) => [d, l.length]), [['2027-01-19', 1], ['2027-01-20', 2]])
  // The day the clocks go back has 25 hours: 300 points of 5 minutes, all of the same day
  const start = min('2026-10-24T22:00:00Z')
  const long = Array.from({ length: 300 }, (_, i): Point => [start + i * 5, 60])
  assert.deepEqual([...byDay(long, 'Europe/Madrid')].map(([d, l]) => [d, l.length]), [['2026-10-25', 300]])
  // And when they go forward, 23
  const s = min('2027-03-27T23:00:00Z')
  const short = Array.from({ length: 23 * 12 + 1 }, (_, i): Point => [s + i * 5, 60])
  assert.deepEqual([...byDay(short, 'Europe/Madrid')].map(([d, l]) => [d, l.length]), [['2027-03-28', 276], ['2027-03-29', 1]])
})

test('a day read twice is the same day; the last quarter of an hour grows; nothing goes', () => {
  const tz = 'Europe/Madrid'
  const a = { tz, points: [[100, 5], [115, 20]] as Point[] }
  assert.deepEqual(mergeDay(a, a), a)
  assert.deepEqual(mergeDay(a, { tz, points: [[115, 48], [130, 3]] }).points, [[100, 5], [115, 48], [130, 3]])
  assert.deepEqual(mergeDay(a, { tz, points: [] }), a)
  assert.deepEqual(mergeDay(null, a), a)
})

test('a day read again from another time zone does not come out twice', () => {
  const madrid = { tz: 'Europe/Madrid', points: [[600, 60], [605, 61]] as Point[] }
  // The same two, an hour later in London, and one more
  const m = mergeDay(madrid, { tz: 'Europe/London', points: [[660, 60], [665, 61], [670, 62]] })
  assert.equal(m.tz, 'Europe/Madrid')
  assert.deepEqual(m.points.slice(0, 2), madrid.points)
  // West: the re-read ones fall before what was there
  assert.deepEqual(mergeDay(madrid, { tz: 'Atlantic/Canary', points: [[540, 60], [545, 61]] }).points, madrid.points)
})

test('a day in five numbers', () => {
  assert.deepEqual(curveStats([[1, 60], [2, 70], [3, 65]]), { n: 3, min: 60, max: 70, avg: 65, sum: 195 })
  assert.deepEqual(curveStats([]), { n: 0, min: 0, max: 0, avg: 0, sum: 0 })
})

test('one device a day and metric: the one worn', () => {
  const c = (device: string, day: string, n: number, metric = 'hr') => ({ device, day, n, metric, updatedAt: 1 })
  assert.deepEqual(bestCurves([c('new', '2027-01-02', 288), c('old', '2027-01-02', 40), c('old', '2027-01-01', 280), c('old', '2027-01-02', 24, 'spo2')])
    .map(x => [x.day, x.metric, x.device]), [['2027-01-01', 'hr', 'old'], ['2027-01-02', 'hr', 'new'], ['2027-01-02', 'spo2', 'old']])
})

test('steps: the higher of the band and Health Connect, never the two added', () => {
  const d = (day: string, steps: number | null) => ({ day, steps, activeKcal: 300, totalKcal: null })
  const out = withBandSteps([d('2027-01-01', 8000), d('2027-01-02', 3000), d('2027-01-04', null)],
    [{ day: '2027-01-01', steps: 500 }, { day: '2027-01-02', steps: 9100 }, { day: '2027-01-03', steps: 4000 }, { day: '2027-01-04', steps: 10 }])
  assert.deepEqual(out.map(x => [x.day, x.steps, x.activeKcal]), [['2027-01-01', 8000, 300], ['2027-01-02', 9100, 300], ['2027-01-03', 4000, null], ['2027-01-04', 10, 300]])
})

test('steps through the day: of each stretch, the higher of the band and Health Connect', () => {
  const at = (h: number, m = 0) => Date.UTC(2027, 0, 1, h, m) / 60_000
  const madrid = (points: Point[]) => ({ tz: 'Europe/Madrid', points })
  const sum = (points: Point[]) => points.reduce((n, p) => n + p[1], 0)
  // The band in the morning, the phone in the afternoon, both at noon. This band counts by the hour, so the hours are compared
  const byHour = madrid([[at(8), 1000], [at(11), 700]])
  const phone = madrid([[at(11), 100], [at(11, 15), 200], [at(11, 45), 500], [at(16, 30), 2000]])
  assert.deepEqual(stepsTogether(byHour, phone), [[at(8), 1000], [at(11), 800], [at(16), 2000]])
  // One that counts by quarters: the quarters are
  const byQuarter = madrid([[at(8, 15), 1000], [at(11), 600], [at(11, 15), 100]])
  assert.deepEqual(stepsTogether(byQuarter, phone), [[at(8, 15), 1000], [at(11), 600], [at(11, 15), 200], [at(11, 45), 500], [at(16, 30), 2000]])
  // One reading at a quarter past is enough to tell that it counts by quarters
  assert.deepEqual(stepsTogether(madrid([[at(11, 15), 300]]), phone), [[at(11), 100], [at(11, 15), 300], [at(11, 45), 500], [at(16, 30), 2000]])
  assert.deepEqual(stepsTogether(null, phone), phone.points)
  assert.deepEqual(stepsTogether(byHour, madrid([])), byHour.points)
  // Hours that begin at half past in UTC's clock
  assert.deepEqual(stepsTogether({ tz: 'Asia/Kolkata', points: [[at(8, 30), 300]] }, { tz: 'Asia/Kolkata', points: [[at(8, 45), 100], [at(9, 15), 250]] }), [[at(8, 30), 350]])
  // By days: together, each alone, and of two bands the one with more
  const curve = (metric: string, day: string, points: Point[]) => ({ metric, day, tz: 'Europe/Madrid', sum: sum(points), points })
  const days = stepsOfDays([curve('steps', '2027-01-01', byHour.points), curve('steps', '2027-01-01', [[at(8), 5]]), curve('steps_hc', '2027-01-01', phone.points),
    curve('steps', '2027-01-02', [[at(32), 40]]), curve('steps_hc', '2027-01-03', [[at(56), 60]])], c => c.points)
  assert.deepEqual(days, [{ day: '2027-01-01', steps: 3800 }, { day: '2027-01-02', steps: 40 }, { day: '2027-01-03', steps: 60 }])
})

test('the tag of some points is the same only for the same points', () => {
  const points: Point[] = [[29_700_000, 60], [29_700_005, 61.5]]
  assert.equal(pointsTag(points), pointsTag(structuredClone(points)))
  for (const other of [[], [[29_700_000, 60]], [[29_700_000, 61.5], [29_700_005, 60]], [[29_700_001, 60], [29_700_005, 61.5]]] as Point[][]) assert.notEqual(pointsTag(other), pointsTag(points))
})

test('two bands with as much of a day, saved at once: the same one whatever the order', () => {
  const c = (device: string) => ({ metric: 'hr', day: '2026-12-01', device, n: 3, updatedAt: 5 })
  assert.equal(bestCurves([c('a'), c('b')])[0].device, 'a')
  assert.equal(bestCurves([c('b'), c('a')])[0].device, 'a')
})
