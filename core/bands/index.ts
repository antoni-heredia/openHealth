// The bands openHealth reads (docs/BANDS.md), by their Bluetooth name.

import type { BandDriver, BandModel } from './driver.ts'
import { yawell } from './yawell.ts'

export const DRIVERS: BandDriver[] = [yawell]

/** Bands whose protocol is known but nobody has written here yet: said by name instead of not being found. */
export const NOT_YET: { name: RegExp; label: string }[] = [
  // GloryFit's. Its protocol is in Gadgetbridge's pull request #7666
  { name: /^H59 Ultra/i, label: 'H59 Ultra' },
]

export type Recognised = { driver: BandDriver; model: BandModel } | { driver: null; label: string }

/** Which band a Bluetooth name is; null when it is none of these. */
export function recognise(name: string | null | undefined): Recognised | null {
  if (!name) return null
  for (const driver of DRIVERS) for (const model of driver.models) if (model.name.test(name)) return { driver, model }
  const later = NOT_YET.find(x => x.name.test(name))
  return later ? { driver: null, label: later.label } : null
}
