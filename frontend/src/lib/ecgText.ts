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

/** What each figure of a strip means, shown when it is tapped (views/Ecg.tsx). */
export type EcgFigure = 'hr' | 'beats' | 'offRhythm' | 'rmssd' | 'sdnn' | 'signal'
export const ECG_FIGURES: Record<EcgFigure, string> = {
  hr: 'Beats per minute, from the strip\'s middle RR interval (the time between two beats). At rest, 60 to 100 is the usual range; trained people often have less.',
  beats: 'The heartbeats found in the strip: each one has a red mark above it on the paper.',
  offRhythm: 'RR intervals more than 20 % shorter or longer than the strip\'s usual one. Breathing moves the rhythm a little, and an early beat now and then shows up here too; many of them are worth showing a doctor.',
  rmssd: 'How much the time between beats changes from one beat to the next, in milliseconds (the root mean square of successive differences). It mostly reflects the rest-and-recover side of the nervous system: higher at rest, after sleeping well, lower with stress, illness or tiredness. It varies a lot between people: compare it with your own strips.',
  sdnn: 'How much the time between beats varies over the whole strip, in milliseconds (its standard deviation). In a strip this short it mostly follows breathing; it means more over hours.',
  signal: 'How alike the beats are to one another, 100 % being identical. It says how good the recording is, not how the heart is: under 50 % the strip is too noisy to trust.',
}
