// The phone reads the devices: step on the scale and watch the weight settle; read the blood-pressure monitor. What
// they give is saved at once (lib/devices.ts) and shown.

import { useEffect, useRef, useState } from 'react'
import { useSession } from '../context.ts'
import { num, t } from '../i18n.ts'
import { Icon } from '../components/icons.tsx'
import { Row, Segmented } from '../components/ui.tsx'
import { bluetoothReady, phoneSettings, setPhoneSettings, type MonitorEvent } from '../lib/native.ts'
import { BLUETOOTH_PROBLEMS, MONITOR_PROBLEMS, PHASES } from '../lib/deviceText.ts'
import { readMonitor, saveReadings, watchScale, weighInReading, type MonitorResult } from '../lib/devices.ts'
import { bpCategory } from '../../../core/health.ts'
import type { BpValue, WeightValue } from '../../../core/measurements.ts'
import { BP_NAMES, bpColor, weightIn, weightUnit } from '../lib/describe.ts'
import { CompositionCard } from '../components/Composition.tsx'


function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet appear" onClick={e => e.stopPropagation()} role="dialog" aria-label={label}>
        <div className="stack">{children}</div>
      </div>
    </div>
  )
}

const saved = (queued: boolean) => (queued ? t('Saved on the phone: it goes to the server when there is a connection.') : t('Saved'))

export function ScaleSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { profile, imperial } = useSession()
  const [problem, setProblem] = useState<string | null>(null)
  const [live, setLive] = useState<{ kg: number | null; stable: boolean }>({ kg: null, stable: false })
  const [result, setResult] = useState<{ value: WeightValue; note: string } | 'none' | null>(null)
  const stop = useRef<() => void>(() => {})

  const start = async () => {
    setProblem(null); setResult(null); setLive({ kg: null, stable: false })
    const missing = await bluetoothReady().catch(() => 'none' as const)
    if (missing) { setProblem(missing); return }
    const w = watchScale((kg, stable) => setLive({ kg, stable }))
    stop.current = w.stop
    const got = await w.done
    if (!got) { setResult('none'); return }
    const m = weighInReading(got, profile)
    try {
      const r = await saveReadings([m])
      setResult({ value: m.value as WeightValue, note: saved(r.queued) })
      onSaved()
    } catch { setResult({ value: m.value as WeightValue, note: t('Could not save. Try again.') }) }
  }
  useEffect(() => { start(); return () => stop.current() }, [])

  const v = result && result !== 'none' ? result.value : null
  return (
    <Sheet label={t('Weigh in')} onClose={() => { stop.current(); onClose() }}>
      {problem ? (
        <>
          <div className="error" style={{ textAlign: 'center' }}>{t(BLUETOOTH_PROBLEMS[problem])}</div>
          <button className="btn" onClick={start}>{t('Try again')}</button>
        </>
      ) : !result ? (
        <>
          <div className="small muted" style={{ textAlign: 'center' }}>{live.kg === null ? t('Step on the scale, barefoot.') : live.stable ? t('Stay still: measuring your body composition…') : t('Weighing…')}</div>
          <div className="reading" style={{ justifyContent: 'center' }}>
            <span className="big" style={{ fontSize: 64, opacity: live.stable ? 1 : 0.55 }}>{live.kg === null ? '—' : num(weightIn(live.kg, imperial), 1)}</span>
            <span className="unit">{weightUnit(imperial)}</span>
          </div>
          <div className="spinner" style={{ margin: '4px auto' }} />
        </>
      ) : result === 'none' ? (
        <>
          <div className="small muted" style={{ textAlign: 'center' }}>{t('The scale was not heard. Step on it again, or move the phone closer.')}</div>
          <button className="btn" onClick={start}>{t('Try again')}</button>
        </>
      ) : v && (
        <>
          <div className="reading" style={{ justifyContent: 'center' }}><span className="big" style={{ fontSize: 56 }}>{num(weightIn(v.kg, imperial), 1)}</span><span className="unit">{weightUnit(imperial)}</span></div>
          {v.fatPct !== undefined
            ? <CompositionCard bare list={[{ id: 'new', type: 'weight', at: Date.now(), tz: null, value: v, source: 'ble', sourceRef: null, device: null, note: '', createdAt: 0, updatedAt: 0 }]} profile={profile} imperial={imperial} />
            : <div className="group">
              <Row plain title={t('Body composition')} value={v.impedance === undefined ? t('Not measured (barefoot and dry feet)') : t('Add your date of birth, sex and height in You')} />
            </div>}
          <div className="small muted" style={{ textAlign: 'center' }}>{result.note}</div>
        </>
      )}
      <button className="linklike" onClick={() => { stop.current(); onClose() }}>{result ? t('Done') : t('Cancel')}</button>
    </Sheet>
  )
}



type Which = 'latest' | 'all'

/** The readings of [user] (or everyone's on a one-person monitor), newest first. */
const ofUser = (r: MonitorResult, user: number | null) =>
  r.readings.filter(m => user === null || m.userId === null || m.userId === user).sort((a, b) => b.at - a.at)

export function MonitorSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [which, setWhich] = useState<Which>(phoneSettings().monitorAll ? 'all' : 'latest')
  const [reading, setReading] = useState(false)
  const [phase, setPhase] = useState<MonitorEvent['phase']>('searching')
  const [count, setCount] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [result, setResult] = useState<MonitorResult | null>(null)
  const [savedAll, setSavedAll] = useState(false)
  const [note, setNote] = useState('')
  const [user, setUser] = useState<number | null>(phoneSettings().monitor?.user ?? null)

  /** Saves the latest reading of the user, all of them, or the earlier ones (the latest is already saved). */
  const save = async (r: MonitorResult, u: number | null, which: Which | 'earlier') => {
    const mine = ofUser(r, u).map(({ userId: _, ...m }) => m)
    const all = which !== 'latest'
    const list = which === 'all' ? mine : which === 'latest' ? mine.slice(0, 1) : mine.slice(1)
    try {
      const s = await saveReadings(list)
      setSavedAll(all || mine.length <= 1)
      setNote(list.length ? saved(s.queued) : t('No readings of that user.'))
      onSaved()
    } catch { setNote(t('Could not save. Try again.')) }
  }

  const start = async () => {
    setPhoneSettings({ monitorAll: which === 'all' })
    setReading(true); setProblem(null); setResult(null); setCount(0); setPhase('searching'); setNote(''); setSavedAll(false)
    const missing = await bluetoothReady().catch(() => 'none' as const)
    if (missing) { setProblem(BLUETOOTH_PROBLEMS[missing]); return }
    try {
      const r = await readMonitor(e => { setPhase(e.phase); if (e.phase === 'record') setCount(n => n + 1) })
      setResult(r)
      // A monitor for two people: ask whose readings these are, once
      if (r.users.length > 1 && user === null) return
      await save(r, user, which)
    } catch (e) {
      const code = (e as { code?: string; message?: string })?.code ?? (e as Error)?.message ?? ''
      setProblem(MONITOR_PROBLEMS[code] ?? (code === 'cancelled' ? null : 'Something went wrong. Try again.'))
    }
  }

  const chooseUser = (u: number) => {
    setUser(u)
    const m = phoneSettings().monitor
    if (m) setPhoneSettings({ monitor: { ...m, user: u } })
    if (result) save(result, u, which)
  }

  const mine = result ? ofUser(result, user) : []
  const shown = savedAll ? mine.slice(0, 6) : mine.slice(0, 1)
  const older = mine.length - 1
  return (
    <Sheet label={t('Blood-pressure monitor')} onClose={onClose}>
      {!reading ? (
        <>
          <div className="small muted" style={{ textAlign: 'center' }}>{t('The monitor sends every reading it keeps. Which should be saved?')}</div>
          <Segmented value={which} onChange={setWhich} options={[{ value: 'latest', label: t('Only the latest') }, { value: 'all', label: t('All of them') }]} />
          <div className="note" style={{ textAlign: 'center' }}>{which === 'latest'
            ? t('The most recent reading is saved; you can still save the earlier ones afterwards.')
            : t('Every reading in its memory is saved (none twice, even if read again).')}</div>
          <button className="btn" onClick={start}><Icon.pressure />{t('Read the monitor')}</button>
        </>
      ) : problem ? (
        <>
          <div className="error" style={{ textAlign: 'center' }}>{t(problem)}</div>
          <button className="btn" onClick={start}>{t('Try again')}</button>
        </>
      ) : !result ? (
        <>
          <div className="small muted" style={{ textAlign: 'center' }}>{t(PHASES[phase])}</div>
          {count > 0 && <div className="reading" style={{ justifyContent: 'center' }}><span className="big">{count}</span><span className="unit">{t('readings')}</span></div>}
          <div className="spinner" style={{ margin: '4px auto' }} />
        </>
      ) : (
        <>
          {result.users.length > 1 && (
            <>
              <div className="small muted" style={{ textAlign: 'center' }}>{t('The monitor keeps readings for more than one person. Which user are you?')}</div>
              <Segmented value={String(user ?? '')} onChange={v => chooseUser(Number(v))}
                options={result.users.map(u => ({ value: String(u), label: t('User {n}', { n: u }) }))} />
            </>
          )}
          {mine.length === 0 && <div className="small muted" style={{ textAlign: 'center' }}>{t('The monitor had no readings.')}</div>}
          {shown.length > 0 && (
            <div className="group">
              {shown.map(m => {
                const v = m.value as BpValue
                const c = bpCategory(v.sys, v.dia).category
                return <Row key={m.id} plain title={<span className="num">{v.sys}/{v.dia}{v.pulse ? ` · ${v.pulse} ${t('bpm')}` : ''}</span>}
                  sub={new Date(m.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  right={<span className="pill" style={{ background: bpColor(c) }}>{t(BP_NAMES[c])}</span>} />
              })}
            </div>
          )}
          {note && <div className="small muted" style={{ textAlign: 'center' }}>{note}{savedAll && mine.length > shown.length ? ` · ${t('{n} readings', { n: mine.length })}` : ''}</div>}
          {!savedAll && older > 0 && (
            <button className="btn secondary" onClick={() => save(result, user, 'earlier')}>{t('Save the {n} earlier ones too', { n: older })}</button>
          )}
        </>
      )}
      <button className="linklike" onClick={onClose}>{result || problem ? t('Done') : t('Cancel')}</button>
    </Sheet>
  )
}

/** The two buttons on Today, in the phone app. */
export function DeviceButtons({ onSaved }: { onSaved: () => void }) {
  const [open, setOpen] = useState<'scale' | 'monitor' | null>(null)
  return (
    <>
      <div className="row2">
        <button className="btn secondary" onClick={() => setOpen('scale')}><Icon.scale />{t('Weigh in')}</button>
        <button className="btn secondary" onClick={() => setOpen('monitor')}><Icon.pressure />{t('Pressure')}</button>
      </div>
      {open === 'scale' && <ScaleSheet onClose={() => setOpen(null)} onSaved={onSaved} />}
      {open === 'monitor' && <MonitorSheet onClose={() => setOpen(null)} onSaved={onSaved} />}
    </>
  )
}
