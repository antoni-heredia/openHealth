// What the ECG screens say, kept as maps so frontend/src/locales.test.ts can check they are translated.

import type { EcgSource, EcgSummary } from '../../../core/ecg.ts'

export const QUALITY_NAMES: Record<EcgSummary['quality'], string> = { good: 'Clean signal', fair: 'Fair signal', poor: 'Poor signal' }
export const QUALITY_COLORS: Record<EcgSummary['quality'], string> = { good: 'var(--green)', fair: 'var(--orange)', poor: 'var(--red)' }
export const ECG_SOURCE_NAMES: Record<EcgSource, string> = { esp32: 'openHealth ECG device', polar: 'Polar H10', import: 'Imported' }

/** What can go wrong recording with the ECG device (views/EcgRecord.tsx), by the code that says it. */
export const ECG_DEVICE_PROBLEMS: Record<string, string> = {
  'not-found': 'The ECG device was not found. Turn it on and try again near the phone.',
  'not-an-ecg': 'That device is not an openHealth ECG.',
  disconnected: 'The connection with the ECG device was lost.',
  'lost-packets': 'Part of the strip got lost on the way. Record it again closer to the phone.',
  'dropped-samples': 'The device could not send the whole strip. Record it again closer to the phone.',
  'too-short': 'The strip is too short to keep.',
  save: 'Could not save. Try again.',
}
