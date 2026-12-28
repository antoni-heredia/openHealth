// The band measuring there and then. Closed before it ends, what it has by then is saved.

import { useEffect } from 'react'
import { t } from '../i18n.ts'
import { BAND_PROBLEMS, VITAL_NAMES, type VitalMetric } from '../lib/bandText.ts'
import { measureNow, modelOf, stopMeasuring, useBand } from '../lib/bands.ts'
import { phoneSettings } from '../lib/native.ts'
import { MeasureArt } from './MeasureArt.tsx'
import { Sheet } from './ui.tsx'

export function MeasureSheet({ metric, onClose }: { metric: VitalMetric; onClose: () => void }) {
  const { phase, problem, now } = useBand()
  useEffect(() => { measureNow(metric); return stopMeasuring }, [metric])
  const band = phoneSettings().band
  const seconds = (band && modelOf(band)?.model.measures?.[metric]) || 60
  const value = now?.metric === metric ? now.value : null
  const over = now?.metric === metric && now.over
  // It takes a minute without touching the phone: many turn the screen off by then
  useEffect(() => {
    if (over) return
    const lock = navigator.wakeLock?.request('screen').catch(() => null)
    return () => { lock?.then(l => l?.release()) }
  }, [over])
  const wrong = problem ? t(BAND_PROBLEMS[problem] ?? 'Something went wrong. Try again.')
    : over && value === null ? t('It measured nothing. Wear it snug, keep still and try again.') : null
  return (
    <Sheet label={t(VITAL_NAMES[metric])} onClose={onClose}>
      <h2 className="sheet-title">{t(VITAL_NAMES[metric])}</h2>
      <MeasureArt metric={metric} seconds={seconds} value={value} dia={value === null ? null : now?.dia} state={over || problem ? (value === null ? 'nothing' : 'done') : phase === 'measuring' ? 'measuring' : 'waiting'} />
      <div className={wrong ? 'error' : 'small muted'} style={{ textAlign: 'center', minHeight: 40 }} aria-live="polite">
        {wrong ?? (over ? t('Saved') : phase === 'measuring' ? t('Wear it snug and keep still.') : phase === 'reading' ? t('Reading the band…') : t('Connecting…'))}
      </div>
      {value !== null ? <button className="btn" onClick={onClose}>{t('Done')}</button> : (
        <>
          {over && <button className="btn" onClick={() => measureNow(metric)}>{t('Try again')}</button>}
          <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
        </>
      )}
    </Sheet>
  )
}
