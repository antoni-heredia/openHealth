// Type a reading in: a weigh-in, a blood pressure, a resting heart rate or an oxygen saturation, now or earlier.
// The scale and the monitor send theirs on their own once the phone app reads them (ROADMAP.md, v0.2).

import { useState } from 'react'
import { api, ApiError, type Measurement, type MeasurementType } from '../api.ts'
import { useSession } from '../context.ts'
import { t } from '../i18n.ts'
import { Segmented } from '../components/ui.tsx'
import { TYPE_NAMES, weightFrom, weightUnit } from '../lib/describe.ts'

const localInput = (ms: number) => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}

const read = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(',', '.')))

export function AddSheet({ type: first = 'weight', onClose, onSaved }: { type?: MeasurementType; onClose: () => void; onSaved: (m: Measurement) => void }) {
  const { imperial } = useSession()
  const [type, setType] = useState<MeasurementType>(first)
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [c, setC] = useState('')
  const [when, setWhen] = useState(localInput(Date.now()))
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const switchTo = (v: MeasurementType) => { setType(v); setA(''); setB(''); setC(''); setError('') }

  const value = () => {
    if (type === 'weight') { const kg = read(a); return { kg: kg === undefined ? undefined : Number(weightFrom(kg, imperial).toFixed(2)) } }
    if (type === 'bp') return { sys: read(a), dia: read(b), pulse: read(c) }
    if (type === 'resting_hr') return { bpm: read(a) }
    return { pct: read(a) }
  }

  const save = async () => {
    setBusy(true); setError('')
    try {
      const at = new Date(when).getTime()
      const m = await api.addMeasurement({
        id: crypto.randomUUID(), type, at: Number.isNaN(at) ? Date.now() : Math.min(at, Date.now()),
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone, value: value() as never, source: 'manual', note: note.trim(),
      })
      onSaved(m)
    } catch (e) {
      setError(e instanceof ApiError && e.field?.startsWith('value')
        ? (e.field === 'value.dia' && e.message.includes('lower') ? t('The lower number has to be below the upper one.') : t('That number is out of range.'))
        : t('Could not save. Try again.'))
    } finally { setBusy(false) }
  }

  const field = (v: string, set: (s: string) => void, label: string, decimal = false) => (
    <input inputMode={decimal ? 'decimal' : 'numeric'} value={v} onChange={e => set(e.target.value)} aria-label={label} placeholder="—"
      onKeyDown={e => { if (e.key === 'Enter') save() }} />
  )

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet appear" onClick={e => e.stopPropagation()} role="dialog" aria-label={t('New reading')}>
        <div className="stack">
          <Segmented value={type} onChange={switchTo} options={[
            { value: 'weight', label: t('Weight') }, { value: 'bp', label: t('Pressure') },
            { value: 'resting_hr', label: t('Pulse') }, { value: 'spo2', label: 'SpO₂' },
          ]} />
          <div className="small muted" style={{ textAlign: 'center' }}>{t(TYPE_NAMES[type])}</div>
          {type === 'weight' && <div className="big-input">{field(a, setA, t('Weight'), true)}<span className="unit">{weightUnit(imperial)}</span></div>}
          {type === 'bp' && (
            <>
              <div className="big-input">{field(a, setA, t('Systolic'))}<span className="sep">/</span>{field(b, setB, t('Diastolic'))}<span className="unit">mmHg</span></div>
              <div className="big-input" style={{ transform: 'scale(.7)', margin: '-8px 0' }}>{field(c, setC, t('Pulse'))}<span className="unit">{t('bpm')}</span></div>
            </>
          )}
          {type === 'resting_hr' && <div className="big-input">{field(a, setA, t('Resting heart rate'))}<span className="unit">{t('bpm')}</span></div>}
          {type === 'spo2' && <div className="big-input">{field(a, setA, t('Oxygen saturation'), true)}<span className="unit">%</span></div>}
          {type === 'resting_hr' && <div className="note" style={{ textAlign: 'center' }}>{t('Lying down, just after waking, before getting up.')}</div>}
          {type === 'bp' && <div className="note" style={{ textAlign: 'center' }}>{t('Seated, after five quiet minutes, arm at heart height. Two readings a minute apart, morning and evening.')}</div>}
          <label className="field"><span>{t('When')}</span>
            <input className="input" type="datetime-local" value={when} max={localInput(Date.now())} onChange={e => setWhen(e.target.value)} />
          </label>
          <label className="field"><span>{t('Note')}</span>
            <input className="input" value={note} maxLength={500} onChange={e => setNote(e.target.value)} placeholder={t('Optional')} />
          </label>
          {error && <div className="error">{error}</div>}
          <button className="btn" disabled={busy || !a.trim() || (type === 'bp' && !b.trim())} onClick={save}>{t('Save')}</button>
          <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
        </div>
      </div>
    </div>
  )
}
