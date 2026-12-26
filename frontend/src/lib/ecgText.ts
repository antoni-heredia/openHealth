// What the ECG screens say, kept as maps so frontend/src/locales.test.ts can check they are translated.

import type { EcgSource, EcgSummary } from '../../../core/ecg.ts'

export const QUALITY_NAMES: Record<EcgSummary['quality'], string> = { good: 'Clean signal', fair: 'Fair signal', poor: 'Poor signal' }
export const QUALITY_COLORS: Record<EcgSummary['quality'], string> = { good: 'var(--green)', fair: 'var(--orange)', poor: 'var(--red)' }
export const ECG_SOURCE_NAMES: Record<EcgSource, string> = { esp32: 'openHealth ECG device', polar: 'Polar H10', import: 'Imported' }
