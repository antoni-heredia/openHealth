import { expect, test } from 'vitest'
import { closer, dayTicks, drag, hourTicks, part, pinch, WHOLE } from './zoom.ts'
import { zoneOffset } from '../../../core/gatt.ts'

const near = (p: readonly [number, number], from: number, to: number) => { expect(p[0]).toBeCloseTo(from, 6); expect(p[1]).toBeCloseTo(to, 6) }

test('two fingers: what was between them stays between them', () => {
  // Twice as far apart, around the middle: half of it, the middle one
  near(pinch(WHOLE, { mid: 0.5, apart: 100 }, { mid: 0.5, apart: 200 }, 0.05), 0.25, 0.75)
  // They go to the right as well: what they held goes with them
  const p = pinch(WHOLE, { mid: 0.5, apart: 100 }, { mid: 0.6, apart: 200 }, 0.05)
  expect(p[0] + 0.6 * (p[1] - p[0])).toBeCloseTo(0.5, 6)
  // No closer than the least, and never past the ends
  near(pinch(WHOLE, { mid: 0.5, apart: 1 }, { mid: 0.5, apart: 1000 }, 0.1), 0.45, 0.55)
  near(pinch([0.4, 0.6], { mid: 0, apart: 200 }, { mid: 0, apart: 1 }, 0.1), 0, 1)
  // Closed until they touch: all of it, and not a division by nothing
  near(pinch([0.4, 0.6], { mid: 0.5, apart: 100 }, { mid: 0.5, apart: 0 }, 0.1), 0, 1)
})
test('dragging and tapping twice', () => {
  near(drag([0.4, 0.6], 0.5), 0.3, 0.5)
  near(drag([0.4, 0.6], 9), 0, 0.2)
  near(drag([0.4, 0.6], -9), 0.8, 1)
  near(closer(WHOLE, 0.2, 4, 0.05), 0.15, 0.4)
  near(closer(WHOLE, 1, 4, 0.05), 0.75, 1)
  near(part(0.2, 0.3, 2), 0, 1)
})
test('the hours under it, by the clock of where it was measured', () => {
  const tz = 'Europe/Madrid', ahead = (ms: number) => zoneOffset(ms, tz)
  const clock = (ms: number) => new Date(ms).toLocaleString('sv-SE', { timeZone: tz }).slice(11, 16)
  const at = Date.UTC(2026, 11, 28, 9, 10)
  expect(hourTicks(at, at + 3 * 3600_000, 4, ahead).map(clock)).toEqual(['11:00', '12:00', '13:00'])
  expect(hourTicks(at, at + 3600_000, 4, ahead).map(clock)).toEqual(['10:15', '10:30', '10:45', '11:00'])
  // The night the clocks go back, the hour that comes twice is written once
  const night = Date.UTC(2026, 9, 24, 23, 30)
  expect(hourTicks(night, night + 4 * 3600_000, 5, ahead).map(clock)).toEqual(['02:00', '03:00', '04:00'])
})
test('the days under it: the same ones while it is dragged', () => {
  const none = () => 0, day = 86400_000, from = Date.UTC(2026, 10, 1)
  const days = (a: number, b: number) => dayTicks(from + a * day, from + b * day, 5, none).map(ms => new Date(ms).toISOString().slice(5, 13))
  expect(days(0, 4)).toEqual(['11-01T12', '11-02T12', '11-03T12', '11-04T12'])
  const a = days(0, 30), b = days(2, 32)
  expect(a.length).toBeLessThanOrEqual(5)
  expect(b.filter(x => a.includes(x)).length).toBeGreaterThanOrEqual(a.length - 1)
})
