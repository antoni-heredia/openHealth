// Every text the app shows in English has its Spanish translation, with the same {placeholders}.

import { describe, expect, test } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { es } from '../../core/locales/es.ts'
import { BP_NAMES, RANGE_NAMES, SOURCE_NAMES, TYPE_NAMES } from './lib/describe.ts'
import { LINK_ERRORS, SIGNIN_ERRORS } from './lib/errors.ts'
import { BLUETOOTH_PROBLEMS, MONITOR_PROBLEMS, PHASES } from './lib/deviceText.ts'
import { LEVEL_NAMES, METHOD_NAMES, METHOD_NOTES, METRIC_NAMES } from './lib/compositionText.ts'
import { DAY_LEVEL_NAMES, DAY_LEVEL_NOTES, SPORT_NAMES } from './lib/activityText.tsx'
import { DIRECTION_NAMES } from './lib/chartNumbers.ts'
import { FLAG_NAMES, READ_ERRORS } from './lib/labText.ts'
import { CARD_NAMES, OUT_NAMES } from './lib/cardText.ts'
import { SETTINGS } from './lib/settingText.ts'
import { BAND_PROBLEMS, FIXED_NAMES, STAGE_NAMES, VITAL_NAMES, VITAL_NOTES, VITAL_SHORT, WARNING_NAMES } from './lib/bandText.ts'
import { ECG_SOURCE_NAMES, QUALITY_NAMES, ECG_DEVICE_PROBLEMS, ECG_FIGURES } from './lib/ecgText.ts'

const here = path.dirname(new URL(import.meta.url).pathname)

function sourceKeys(): Set<string> {
  const keys = new Set<string>()
  const walk = (dir: string) => {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f)
      if (fs.statSync(p).isDirectory()) { walk(p); continue }
      if (!/\.(ts|tsx)$/.test(f) || f.endsWith('.test.ts')) continue
      const s = fs.readFileSync(p, 'utf8')
      for (const m of s.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'"))
      for (const m of s.matchAll(/\btn\([^,]+,\s*'([^']*)',\s*'([^']*)'/g)) { keys.add(m[1]); keys.add(m[2]) }
      if (f === 'App.tsx') for (const m of s.matchAll(/label: '([^']*)'/g)) keys.add(m[1])
    }
  }
  walk(here)
  return keys
}

const mapKeys = [...Object.values(BP_NAMES), ...Object.values(RANGE_NAMES), ...Object.values(SOURCE_NAMES), ...Object.values(TYPE_NAMES), ...Object.values(SIGNIN_ERRORS), ...Object.values(LINK_ERRORS),
  ...Object.values(BLUETOOTH_PROBLEMS), ...Object.values(ECG_DEVICE_PROBLEMS), ...Object.values(ECG_FIGURES), ...Object.values(MONITOR_PROBLEMS), ...Object.values(PHASES), 'Something went wrong. Try again.',
  ...Object.values(LEVEL_NAMES), ...Object.values(METRIC_NAMES), ...Object.values(METHOD_NAMES), ...Object.values(METHOD_NOTES), ...Object.values(SPORT_NAMES), ...Object.values(DAY_LEVEL_NAMES), ...Object.values(DAY_LEVEL_NOTES), ...Object.values(DIRECTION_NAMES), ...Object.values(FLAG_NAMES), ...Object.values(READ_ERRORS), ...Object.values(QUALITY_NAMES), ...Object.values(ECG_SOURCE_NAMES),
  ...Object.values(BAND_PROBLEMS), ...Object.values(STAGE_NAMES), ...Object.values(FIXED_NAMES), ...Object.values(VITAL_NAMES), ...Object.values(VITAL_NOTES), ...Object.values(VITAL_SHORT), ...Object.values(WARNING_NAMES), ...Object.values(CARD_NAMES), ...Object.values(OUT_NAMES), ...Object.values(SETTINGS)]

describe('Spanish pack', () => {
  test('has every key the app uses', () => {
    const missing = [...new Set([...sourceKeys(), ...mapKeys])].filter(k => !(k in es))
    expect(missing).toEqual([])
  })
  test('keeps the placeholders of each key', () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')
    const wrong = Object.entries(es).filter(([k, v]) => ph(k) !== ph(v)).map(([k]) => k)
    expect(wrong).toEqual([])
  })
  test('has no keys the app no longer uses', () => {
    const used = new Set([...sourceKeys(), ...mapKeys])
    expect(Object.keys(es).filter(k => !used.has(k))).toEqual([])
  })
})
