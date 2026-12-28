// The band measuring there and then: the value as it comes. Closing it is enough: the last one is saved.

import { useEffect } from 'react'
import { num, t } from '../i18n.ts'
import { BAND_PROBLEMS, VITAL_COLORS, VITAL_DIGITS, VITAL_NAMES, VITAL_UNITS, type VitalMetric } from '../lib/bandText.ts'
import { measureNow, stopMeasuring, useBand } from '../lib/bands.ts'
import { Spinner } from './ui.tsx'

export function MeasureSheet({ metric, onClose }: { metric: VitalMetric; onClose: () => void }) {
  const { phase, problem, now } = useBand()
  useEffect(() => { measureNow(metric); return stopMeasuring }, [metric])
  const value = now?.metric === metric ? now.value : null
  const over = now?.metric === metric && now.over
  const wrong = problem ? t(BAND_PROBLEMS[problem] ?? 'Something went wrong. Try again.')
    : over && value === null ? t('It measured nothing. Wear it snug, keep still and try again.') : null
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet appear" onClick={e => e.stopPropagation()} role="dialog" aria-label={t(VITAL_NAMES[metric])}>
        <div className="stack">
          <span className="kicker" style={{ color: VITAL_COLORS[metric], textAlign: 'center' }}>{t(VITAL_NAMES[metric])}</span>
          <div className="reading" style={{ justifyContent: 'center' }} aria-live="polite">
            <span className="big" style={{ fontSize: 56 }}>{value === null ? '—' : num(value, VITAL_DIGITS[metric])}</span>
            <span className="unit">{metric === 'hr' ? t('bpm') : VITAL_UNITS[metric]}</span>
          </div>
          {wrong ? <div className="error" style={{ textAlign: 'center' }}>{wrong}</div> : (
            <div className="small muted" style={{ textAlign: 'center' }}>
              {over ? t('Saved') : phase === 'measuring' ? t('Wear it snug and keep still.') : phase === 'reading' ? t('Reading the band…') : t('Connecting…')}
            </div>
          )}
          {!over && <Spinner />}
          {value !== null ? <button className="btn" onClick={onClose}>{t('Done')}</button> : (
            <>
              {over && <button className="btn" onClick={() => measureNow(metric)}>{t('Try again')}</button>}
              <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
