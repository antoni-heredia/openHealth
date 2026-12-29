// What a band measures and what its screens say, by code: plain text, so the locale test can read it.

import type { Metric } from '../../../core/curves.ts'
import type { ShownSleep, Stage } from '../../../core/sleep.ts'
import type { Warning } from '../../../core/bands/driver.ts'

/** bp_sys: a band's blood pressure, with bp_dia. It goes by its own name and colour: the monitor's readings are another thing. */
export type VitalMetric = 'hr' | 'spo2' | 'hrv' | 'stress' | 'temp' | 'bp_sys'
/** In the order Health lists them. Steps are in Activity. */
export const VITALS: VitalMetric[] = ['hr', 'spo2', 'hrv', 'stress', 'temp', 'bp_sys']
/** The curve that goes with it: the lowest of each stretch, or the lower of the two numbers. */
export const SECOND: Partial<Record<VitalMetric, Metric>> = { spo2: 'spo2_low', bp_sys: 'bp_dia' }

export const VITAL_NAMES: Record<VitalMetric, string> = {
  hr: 'Heart rate', spo2: 'Oxygen saturation', hrv: 'Heart rate variability', stress: 'Stress', temp: 'Skin temperature',
  bp_sys: 'Estimated blood pressure',
}
/** For under a button. */
export const VITAL_SHORT: Record<VitalMetric, string> = { hr: 'Pulse', spo2: 'Oxygen', hrv: 'Variability', stress: 'Stress', temp: 'Temperature', bp_sys: 'Pressure' }
export const VITAL_UNITS: Record<VitalMetric, string> = { hr: 'bpm', spo2: '%', hrv: 'ms', stress: '', temp: '°C', bp_sys: 'mmHg' }
export const VITAL_DIGITS: Record<VitalMetric, number> = { hr: 0, spo2: 0, hrv: 0, stress: 0, temp: 1, bp_sys: 0 }
export const VITAL_COLORS: Record<VitalMetric, string> = {
  hr: 'var(--d-hr)', spo2: 'var(--d-spo2)', hrv: 'var(--d-hrv)', stress: 'var(--d-stress)', temp: 'var(--d-temp)', bp_sys: 'var(--d-cuffless)',
}
export const VITAL_NOTES: Record<VitalMetric, string> = {
  hr: 'One reading every few minutes, from the wrist: a workout’s peaks may fall between two of them.',
  spo2: 'The wrist reads oxygen worse than a finger: with a loose band or cold hands, low values may not be real.',
  hrv: 'It varies a lot between people: compare it with your own other days, not with anyone else’s.',
  stress: 'The band’s own score, from 1 to 100, worked out from the pulse. Its maker does not say how.',
  temp: 'Of the skin, not of the body: it follows the room and the blankets too.',
  bp_sys: 'The band works it out without a cuff: it is not a measurement and it does not count in your blood pressure readings. Decide nothing by it: measure with the monitor.',
}

/** From the most awake to the deepest, as the night is drawn. */
export const STAGE_ORDER: Exclude<Stage, 'asleep'>[] = ['awake', 'rem', 'light', 'deep']
export const STAGE_NAMES: Record<Stage, string> = { deep: 'Deep sleep', light: 'Light sleep', rem: 'REM', awake: 'Awake', asleep: 'Asleep' }
/** What moved a night's ends (core/sleep.ts corrected): "by …". */
export const FIXED_NAMES: Record<ShownSleep['fixed'][number], string> = { own: 'your times', phone: 'the app opened', pulse: 'the pulse' }
export const STAGE_COLORS: Record<Stage, string> = {
  deep: 'var(--sl-deep)', light: 'var(--sl-light)', rem: 'var(--sl-rem)', awake: 'var(--sl-awake)', asleep: 'var(--sl-light)',
}

export const WARNING_NAMES: Record<Warning, string> = { still: 'Too long without moving', high: 'High heart rate', low: 'Low heart rate' }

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
  'warnings-not-taken': 'The band did not confirm the warnings. Try again.',
  'off-not-taken': 'The band did not confirm what it measures by itself. Try again.',
}
