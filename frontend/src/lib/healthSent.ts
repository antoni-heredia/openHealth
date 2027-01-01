// Up to where each kind went to Health Connect (lib/healthOut.ts), by when things were saved. The copy of a server's account
// (lib/replica.ts) may bring something that was saved there before that: another phone's, sent late. Then it goes back to it,
// and what was written since is written again over itself.

import { isOut, OUT_CURVES, OUT_READINGS } from '../../../core/healthOut.ts'
import { phoneSettings, setPhoneSettings } from './native.ts'

export type Oldest = Partial<Record<string, number>>

/** Something has come that was saved at [oldest], by where it is kept: what goes out of there goes again from then. */
export function sendAgainFrom(oldest: Oldest) {
  const sent = phoneSettings().healthSent
  if (!sent) return
  const back = Object.fromEntries(Object.entries(sent).map(([kind, at]) => {
    if (!isOut(kind) || at === undefined) return [kind, at]
    const from = Math.min((OUT_READINGS[kind] ? oldest.measurements : undefined) ?? Infinity, (OUT_CURVES[kind] ? oldest.curves : undefined) ?? Infinity, (kind === 'sleep' ? oldest.sleeps : undefined) ?? Infinity)
    return [kind, Math.max(0, Math.min(at, from - 1))]
  }))
  if (JSON.stringify(back) !== JSON.stringify(sent)) setPhoneSettings({ healthSent: back })
}
