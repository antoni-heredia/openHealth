// What a band measures and what its screens say, by code: plain text, so the locale test can read it.

import type { Stage } from '../../../core/sleep.ts'

export type VitalMetric = 'hr' | 'spo2' | 'hrv' | 'stress' | 'temp'
/** In the order Health lists them. Steps are in Activity. */
export const VITALS: VitalMetric[] = ['hr', 'spo2', 'hrv', 'stress', 'temp']

export const VITAL_NAMES: Record<VitalMetric, string> = {
  hr: 'Heart rate', spo2: 'Oxygen saturation', hrv: 'Heart rate variability', stress: 'Stress', temp: 'Skin temperature',
}
export const VITAL_UNITS: Record<VitalMetric, string> = { hr: 'bpm', spo2: '%', hrv: 'ms', stress: '', temp: '°C' }
export const VITAL_DIGITS: Record<VitalMetric, number> = { hr: 0, spo2: 0, hrv: 0, stress: 0, temp: 1 }
export const VITAL_COLORS: Record<VitalMetric, string> = {
  hr: 'var(--d-hr)', spo2: 'var(--d-water)', hrv: 'var(--d-muscle)', stress: 'var(--d-fat)', temp: 'var(--d-visceral)',
}
export const VITAL_NOTES: Record<VitalMetric, string> = {
  hr: 'One reading every few minutes, from the wrist: a workout’s peaks may fall between two of them.',
  spo2: 'The wrist reads oxygen worse than a finger: with a loose band or cold hands, low values may not be real.',
  hrv: 'It varies a lot between people: compare it with your own other days, not with anyone else’s.',
  stress: 'The band’s own score, from 1 to 100, worked out from the pulse. Its maker does not say how.',
  temp: 'Of the skin, not of the body: it follows the room and the blankets too.',
}

/** From the most awake to the deepest, as the night is drawn. */
export const STAGE_ORDER: Exclude<Stage, 'asleep'>[] = ['awake', 'rem', 'light', 'deep']
export const STAGE_NAMES: Record<Stage, string> = { deep: 'Deep sleep', light: 'Light sleep', rem: 'REM', awake: 'Awake', asleep: 'Asleep' }
export const STAGE_COLORS: Record<Stage, string> = {
  deep: 'var(--sl-deep)', light: 'var(--sl-light)', rem: 'var(--sl-rem)', awake: 'var(--sl-awake)', asleep: 'var(--sl-light)',
}

export const BAND_PROBLEMS: Record<string, string> = {
  permission: 'openHealth needs the Nearby devices permission to talk to the band.',
  off: 'Turn Bluetooth on.',
  'bluetooth-off': 'Turn Bluetooth on.',
  none: 'This phone has no Bluetooth.',
  'scan-failed': 'Android did not let the search start. Wait half a minute and try again.',
  'not-found': 'The band was not found. Bring it near, check it has battery, and close its maker’s app: it talks to one app at a time.',
  'not-this-band': 'It has the name of a band openHealth reads, but it does not speak like one.',
  silent: 'It connected, but it did not answer in any of the ways openHealth knows. Try again and, if it happens again, copy the conversation from Diagnostics.',
  timeout: 'The band did not answer. Bring it near, and close its maker’s app: it talks to one app at a time.',
  disconnected: 'The connection with the band was lost. What it had already given is saved.',
  'alarms-not-taken': 'The band did not confirm the alarms. Try again.',
  'off-not-taken': 'The band did not confirm what it measures by itself. Try again.',
}
