// The bands openHealth reads (docs/BANDS.md), by their Bluetooth name.

import type { BandDriver, BandModel } from './driver.ts'
import { gloryfit } from './gloryfit.ts'
import type { BandLink } from './link.ts'
import { yawell } from './yawell.ts'

export const DRIVERS: BandDriver[] = [yawell, gloryfit]

export interface Known { driver: BandDriver; model: BandModel }

/**
 * Which band a Bluetooth name is, once for each way of talking it may have, to be tried in that order: two bands may be
 * sold as the same one. [spoke]: the driver it answered to the last time, first. Empty when openHealth does not know it.
 */
export function recognise(name: string | null | undefined, spoke?: string | null): Known[] {
  if (!name) return []
  const ways = DRIVERS.flatMap(driver => { const model = driver.models.find(m => m.name.test(name)); return model ? [{ driver, model }] : [] })
  return ways.sort((a, b) => Number(b.driver.id === spoke) - Number(a.driver.id === spoke))
}

/**
 * How a band just connected to talks: the first of its [ways] whose channels it has ([chars]) and that it answers to.
 * [listen] subscribes to a channel; [note] is told why each of the others was not it, for the diagnostics.
 */
export async function speaks(ways: Known[], chars: Set<string>, listen: (char: string) => Promise<void>, link: BandLink, note: (text: string) => void = () => {}): Promise<Known | 'no-channels' | 'silent'> {
  let had = false
  for (const way of ways) {
    if (!way.driver.notify.every(c => chars.has(c))) { note(`${way.driver.app}: it does not have its channels`); continue }
    had = true
    for (const c of way.driver.notify) await listen(c)
    if (await way.driver.answers(link)) { note(`${way.driver.app}: it answers`); return way }
    note(`${way.driver.app}: it has its channels but does not answer`)
  }
  return had ? 'silent' : 'no-channels'
}
