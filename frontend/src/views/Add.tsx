// A new reading, from wherever one is: what to measure first (with a device next to the phone, or typed in), and then the
// sheet that does it. One place for the whole app: useNewReading() opens it, and what is saved shows everywhere.

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError, type Measurement, type MeasurementType } from '../api.ts'
import { useSession } from '../context.ts'
import { num, t } from '../i18n.ts'
import { navigate } from '../router.ts'
import { Icon, VITAL_ICONS } from '../components/icons.tsx'
import { MeasureSheet } from '../components/MeasureSheet.tsx'
import { lit, reloadAll, Sheet, useToast } from '../components/ui.tsx'
import { VITAL_COLORS, VITAL_SHORT, VITALS, type VitalMetric } from '../lib/bandText.ts'
import { modelOf } from '../lib/bands.ts'
import { TYPE_NAMES, weightFrom, weightIn, weightUnit } from '../lib/describe.ts'
import { typedIn } from '../lib/devices.ts'
import { isNative, phoneSettings } from '../lib/native.ts'
import { MonitorSheet, ScaleSheet } from './Devices.tsx'

/** What is being measured: the menu to choose, a device of the phone's, or a number typed in. */
export type Reading = { is: 'menu' } | { is: 'scale' } | { is: 'monitor' } | { is: 'band'; metric: VitalMetric } | { is: 'type'; type: MeasurementType }

const Start = createContext<(what: Reading) => void>(() => {})
export const useNewReading = () => useContext(Start)

export const TYPE_ICONS = { weight: Icon.scale, bp: Icon.pressure, resting_hr: Icon.beat, spo2: Icon.drop }
export const TYPE_COLORS = { weight: 'var(--d-weight)', bp: 'var(--d-sys)', resting_hr: 'var(--d-hr)', spo2: 'var(--d-spo2)' }

export function NewReading({ children }: { children: ReactNode }) {
  const [what, setWhat] = useState<Reading | null>(null)
  const [toast, say] = useToast()
  const close = () => setWhat(null)
  const saved = (m: Measurement) => { close(); reloadAll(); say(t('Saved')); if (isNative) typedIn(m) }
  return (
    <Start.Provider value={setWhat}>
      {children}
      {what?.is === 'menu' && <Menu start={setWhat} onClose={close} />}
      {what?.is === 'scale' && <ScaleSheet onClose={close} onSaved={reloadAll} />}
      {what?.is === 'monitor' && <MonitorSheet onClose={close} onSaved={reloadAll} />}
      {what?.is === 'band' && <MeasureSheet metric={what.metric} onClose={close} />}
      {what?.is === 'type' && <TypeSheet key={what.type} type={what.type} start={setWhat} onClose={close} onSaved={saved} />}
      {toast}
    </Start.Provider>
  )
}

/** The round button of the screens where something can be written down. On a computer it is in the side bar too. */
export function Fab({ what = { is: 'menu' } }: { what?: Reading }) {
  const start = useNewReading()
  return <button className="fab" onClick={() => start(what)} aria-label={t('New reading')}><Icon.plus /></button>
}

interface Choice { name: string; icon: () => ReactNode; color: string; go: () => void }
/** A row of round buttons, each in the colour of its measure: all there is to choose fits without scrolling. */
const Choices = ({ title, list }: { title?: string; list: Choice[] }) => (
  <div className="group-box" role="group" aria-label={title}>
    {title && <div className="group-title">{title}</div>}
    <div className="choices">
      {list.map(c => <button key={c.name} style={lit(c.color)} onClick={c.go}><span><c.icon /></span>{c.name}</button>)}
    </div>
  </div>
)

function Menu({ start, onClose }: { start: (what: Reading) => void; onClose: () => void }) {
  const band = isNative ? phoneSettings().band : null
  const measures = band ? VITALS.filter(v => modelOf(band)?.model.measures?.[v]) : []
  const go = (path: string) => () => { navigate(path); onClose() }
  const type = (type: MeasurementType, name: string): Choice => ({ name, icon: TYPE_ICONS[type], color: TYPE_COLORS[type], go: () => start({ is: 'type', type }) })
  return (
    <Sheet label={t('What do you want to measure?')} onClose={onClose}>
      <h2 className="sheet-title">{t('What do you want to measure?')}</h2>
      {isNative && <Choices title={t('With a device')} list={[
        { name: t('Scale'), icon: Icon.scale, color: TYPE_COLORS.weight, go: () => start({ is: 'scale' }) },
        { name: t('Monitor'), icon: Icon.pressure, color: TYPE_COLORS.bp, go: () => start({ is: 'monitor' }) },
        { name: t('ECG'), icon: Icon.pulse, color: 'var(--d-hr)', go: go('/ecg/record') },
      ]} />}
      {measures.length > 0 && <Choices title={t('With the band')} list={measures.map(v => (
        { name: t(VITAL_SHORT[v]), icon: VITAL_ICONS[v], color: VITAL_COLORS[v], go: () => start({ is: 'band', metric: v }) }
      ))} />}
      <Choices title={isNative ? t('By hand') : undefined} list={[
        type('weight', t('Weight')), type('bp', t('Pressure')), type('resting_hr', t('Pulse')), type('spo2', t('Oxygen')),
        { name: t('Lab test'), icon: Icon.tube, color: 'var(--d-labs)', go: go('/labs') },
      ]} />
      <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
    </Sheet>
  )
}

const localInput = (ms: number) => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}
const read = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(',', '.')))

/** The number, big; when and a note below. The last reading shows faint in its place, to compare while typing. */
function TypeSheet({ type, start, onClose, onSaved }: { type: MeasurementType; start: (what: Reading) => void; onClose: () => void; onSaved: (m: Measurement) => void }) {
  const { imperial } = useSession()
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [c, setC] = useState('')
  const [when, setWhen] = useState(localInput(Date.now()))
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<Record<string, number>>({})
  const second = useRef<HTMLInputElement>(null)
  const third = useRef<HTMLInputElement>(null)
  useEffect(() => { api.measurements({ type, limit: 1 }).then(r => setLast((r.measurements[0]?.value ?? {}) as unknown as Record<string, number>), () => {}) }, [type])

  const value = () => {
    if (type === 'weight') { const kg = read(a); return { kg: kg === undefined ? undefined : Number(weightFrom(kg, imperial).toFixed(2)) } }
    if (type === 'bp') return { sys: read(a), dia: read(b), pulse: read(c) }
    if (type === 'resting_hr') return { bpm: read(a) }
    return { pct: read(a) }
  }
  const ready = !busy && !!a.trim() && (type !== 'bp' || !!b.trim())

  const save = async () => {
    if (!ready) return
    setBusy(true); setError('')
    try {
      const at = new Date(when).getTime()
      onSaved(await api.addMeasurement({
        id: crypto.randomUUID(), type, at: Number.isNaN(at) ? Date.now() : Math.min(at, Date.now()),
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone, value: value() as never, source: 'manual', note: note.trim(),
      }))
    } catch (e) {
      setError(e instanceof ApiError && e.field?.startsWith('value')
        ? (e.field === 'value.dia' && e.message.includes('lower') ? t('The lower number has to be below the upper one.') : t('That number is out of range.'))
        : t('Could not save. Try again.'))
      setBusy(false)
    }
  }

  const field = (v: string, set: (s: string) => void, label: string, before: number | undefined, more: { decimal?: boolean; first?: boolean; ref?: React.Ref<HTMLInputElement>; next?: React.RefObject<HTMLInputElement | null> } = {}) => (
    <input ref={more.ref} autoFocus={more.first} inputMode={more.decimal ? 'decimal' : 'numeric'} value={v} aria-label={label} placeholder={before === undefined ? '—' : num(before, more.decimal ? 1 : 0)}
      onChange={e => {
        set(e.target.value)
        // Blood pressure: three figures (or two that cannot be the start of three) and on to the next
        if (more.next && /^([3-9]\d|[12]\d\d)$/.test(e.target.value)) more.next.current?.focus()
      }}
      onKeyDown={e => { if (e.key === 'Enter') { if (more.next?.current && !more.next.current.value) more.next.current.focus(); else save() } }} />
  )
  const device: Reading | null = !isNative ? null : type === 'weight' ? { is: 'scale' } : type === 'bp' ? { is: 'monitor' } : null

  return (
    <Sheet label={t(TYPE_NAMES[type])} onClose={onClose}>
      <h2 className="sheet-title">{t(TYPE_NAMES[type])}</h2>
      {type === 'weight' && <div className="big-input">{field(a, setA, t('Weight'), last.kg === undefined ? undefined : weightIn(last.kg, imperial), { decimal: true, first: true })}<span className="unit">{weightUnit(imperial)}</span></div>}
      {type === 'bp' && (
        <>
          <div className="big-input">
            {field(a, setA, t('Systolic'), last.sys, { first: true, next: second })}<span className="sep">/</span>
            {field(b, setB, t('Diastolic'), last.dia, { ref: second, next: third })}<span className="unit">mmHg</span>
          </div>
          <div className="big-input less">{field(c, setC, t('Pulse'), last.pulse, { ref: third })}<span className="unit">{t('bpm')} · {t('Optional').toLowerCase()}</span></div>
        </>
      )}
      {type === 'resting_hr' && <div className="big-input">{field(a, setA, t('Resting heart rate'), last.bpm, { first: true })}<span className="unit">{t('bpm')}</span></div>}
      {type === 'spo2' && <div className="big-input">{field(a, setA, t('Oxygen saturation'), last.pct, { first: true })}<span className="unit">%</span></div>}
      {type === 'resting_hr' && <div className="note center">{t('Lying down, just after waking, before getting up.')}</div>}
      {type === 'bp' && <div className="note center">{t('Seated, after five quiet minutes, arm at heart height. Two readings a minute apart, morning and evening.')}</div>}
      <div className="row2">
        <label className="field"><span>{t('When')}</span>
          <input className="input" type="datetime-local" value={when} max={localInput(Date.now())} onChange={e => setWhen(e.target.value)} />
        </label>
        <label className="field"><span>{t('Note')}</span>
          <input className="input" value={note} maxLength={500} onChange={e => setNote(e.target.value)} placeholder={t('Optional')} />
        </label>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      <button className="btn" disabled={!ready} onClick={save}>{t('Save')}</button>
      {device && <button className="btn secondary" onClick={() => start(device)}>{type === 'weight' ? <><Icon.scale />{t('Use the scale')}</> : <><Icon.pressure />{t('Read the monitor')}</>}</button>}
      <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
    </Sheet>
  )
}
