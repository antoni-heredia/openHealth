// Reading a band, whichever it is: what its driver hands over goes to [save] in the terms the server and the phone keep
// (core/curves.ts, core/sleep.ts), leaving out what was read before. Nothing is asked for until the last piece is saved, so
// a band that goes out of reach half way leaves what it had already given.

import type { CurveInput } from '../curves.ts'
import type { SleepInput } from '../sleep.ts'
import type { BandContext, BandDriver, What } from './driver.ts'
import type { BandLink } from './link.ts'

/** The last stretch of a read was still being measured (an hour of oxygen, a quarter of steps): it is read again. */
const MARGIN = 60 * 60_000

export interface BandSink {
  curve(c: CurveInput): Promise<void>
  sleeps(s: SleepInput[]): Promise<void>
  /** All there was of it is saved: next time, from here on. */
  read(what: What, upTo: number): Promise<void>
}

export async function readBand(driver: BandDriver, link: BandLink, device: string, ctx: BandContext, save: BandSink): Promise<{ points: number; sleeps: number }> {
  const n = { points: 0, sleeps: 0 }
  const from = (what: What) => { const s = ctx.since(what); return s ? s - (driver.late ?? MARGIN) : 0 }
  for await (const d of driver.sync(link, ctx)) {
    if (d.kind === 'curve') {
      const [a, b] = [from(d.metric) / 60_000, ctx.now / 60_000]
      const points = d.points.filter(p => p[0] >= a && p[0] <= b)
      if (!points.length) continue
      await save.curve({ device, metric: d.metric, tz: ctx.tz, points })
      n.points += points.length
    } else if (d.kind === 'sleep') {
      const sleeps = d.sleeps.filter(s => s.end > from('sleep') && s.end <= ctx.now && s.end - s.start >= 5 * 60_000)
      if (!sleeps.length) continue
      await save.sleeps(sleeps.map(s => ({ ...s, tz: ctx.tz, device })))
      n.sleeps += sleeps.length
    } else await save.read(d.what, ctx.now)
  }
  return n
}
