// The cards of Today by code (core/today.ts): what each is called, plain text so the locale test can read it, and its colour.

import type { CardId } from '../../../core/today.ts'
import { VITAL_COLORS, VITAL_NAMES } from './bandText.ts'

export const CARD_NAMES: Record<CardId, string> = {
  measure: 'Measure', sleep: 'Sleep', activity: 'Activity', weight: 'Weight', bp: 'Blood pressure', resting_hr: 'Resting heart rate', labs: 'Lab tests', ecg: 'ECG',
  hr: VITAL_NAMES.hr, spo2: VITAL_NAMES.spo2, hrv: VITAL_NAMES.hrv, stress: VITAL_NAMES.stress, temp: VITAL_NAMES.temp, bp_sys: VITAL_NAMES.bp_sys,
}

/** The buttons to measure are no measure: they go in ink. */
export const CARD_COLORS: Record<CardId, string> = {
  measure: 'var(--label)', sleep: 'var(--d-sleep)', activity: 'var(--d-activity)', weight: 'var(--d-weight)', bp: 'var(--d-sys)', resting_hr: 'var(--d-hr)',
  labs: 'var(--d-labs)', ecg: 'var(--d-hr)', hr: VITAL_COLORS.hr, spo2: VITAL_COLORS.spo2, hrv: VITAL_COLORS.hrv, stress: VITAL_COLORS.stress, temp: VITAL_COLORS.temp, bp_sys: VITAL_COLORS.bp_sys,
}
