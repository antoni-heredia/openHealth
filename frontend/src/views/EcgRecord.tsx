// Recording a strip with the openHealth ECG device: connect, check the electrodes touch, record, save. The strip is
// measured again whole by core/ecg.ts (the server, or the phone alone), and opens on its paper.

import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api.ts'
import { t } from '../i18n.ts'
import { goBack, navigate } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Chips, Screen, Spinner, Tile } from '../components/ui.tsx'
import { cleanEcg, encodeSamples } from '../../../core/ecg.ts'
import type { EcgDeviceStatus, StripAssembler } from '../../../core/ecgBle.ts'
import { bluetoothReady } from '../lib/native.ts'
import { BLUETOOTH_PROBLEMS } from '../lib/deviceText.ts'
import { connectEcg, type EcgConnection } from '../lib/ecgDevice.ts'
import { ECG_DEVICE_PROBLEMS as PROBLEMS } from '../lib/ecgText.ts'
import { EcgPaper } from './Ecg.tsx'
import { ElectrodeGuide } from '../components/ElectrodeGuide.tsx'


type Length = '30' | '60' | '120'

export function EcgRecord() {
  const [phase, setPhase] = useState<'bluetooth' | 'searching' | 'connecting' | 'ready' | 'recording' | 'saving'>('bluetooth')
  const [problem, setProblem] = useState<string | null>(null)
  const [status, setStatus] = useState<EcgDeviceStatus | null>(null)
  const [pulse, setPulse] = useState<number | null>(null)
  const [contact, setContact] = useState<boolean | null>(null)
  const [live, setLive] = useState<{ samples: Int16Array; length: number } | null>(null)
  const [length, setLength] = useState<Length>('30')
  const conn = useRef<EcgConnection | null>(null)
  const lastDraw = useRef(0)

  const connect = async () => {
    setProblem(null); setPhase('bluetooth')
    const missing = await bluetoothReady().catch(() => 'none' as const)
    if (missing) { setProblem(BLUETOOTH_PROBLEMS[missing]); return }
    setPhase('searching')
    try {
      const c = await connectEcg({
        phase: p => setPhase(p === 'searching' ? 'searching' : 'connecting'),
        status: s => { setStatus(s); setContact(!s.leadOff) },
        heartRate: h => { setPulse(h.bpm || null); if (h.contact !== null) setContact(h.contact) },
        strip: a => {
          // The live trace a few times a second, not on every packet
          const now = performance.now()
          if (now - lastDraw.current < 200 && !a.done) return
          lastDraw.current = now
          setLive({ samples: a.samples(), length: a.length })
        },
        disconnected: () => { conn.current = null; setPhase('ready'); setProblem(PROBLEMS.disconnected) },
      })
      conn.current = c
      setStatus(c.status)
      if (c.status) setContact(!c.status.leadOff)
      setLength(String(c.info.seconds) === '60' || String(c.info.seconds) === '120' ? String(c.info.seconds) as Length : '30')
      setPhase('ready')
    } catch (e) {
      setProblem(PROBLEMS[(e as Error).message] ?? PROBLEMS['not-found'])
      setPhase('ready')
    }
  }

  useEffect(() => {
    connect()
    return () => { conn.current?.close() }
  }, [])

  const record = async () => {
    const c = conn.current
    if (!c) return
    setProblem(null); setLive(null); setPhase('recording')
    const start = Date.now()
    try {
      const strip: StripAssembler = await c.record(Number(length))
      const bad = strip.check(c.info.hz)
      if (bad) { setProblem(PROBLEMS[bad]); setPhase('ready'); return }
      setPhase('saving')
      const saved = await save(c, strip, start)
      if (!saved) { setPhase('ready'); return }
      await c.close()
      conn.current = null
      navigate(`/ecg/${saved}`)
    } catch (e) {
      const m = (e as Error).message
      if (m !== 'cancelled') setProblem(PROBLEMS[m] ?? PROBLEMS.disconnected)
      setPhase('ready')
    }
  }

  const save = async (c: EcgConnection, strip: StripAssembler, start: number): Promise<string | null> => {
    try {
      const r = await api.addEcg({
        id: crypto.randomUUID(), start, hz: c.info.hz, unitUv: c.info.unitUv, lead: c.info.lead, source: 'esp32',
        device: c.name, leadOff: Math.round(strip.leadOff * 1000) / 1000, samples: encodeSamples(strip.samples()),
      })
      return r.id
    } catch {
      setProblem(PROBLEMS.save)
      return null
    }
  }

  const cancel = async () => { await conn.current?.cancel(); setLive(null); setPhase('ready') }

  // The live trace: the last 6 s, cleaned like the paper
  const hz = conn.current?.info.hz ?? 500
  const preview = useMemo(() => {
    if (!live || live.length < hz) return null
    const from = Math.max(0, live.length - 6 * hz)
    return cleanEcg(live.samples.subarray(from), hz, conn.current?.info.unitUv ?? 1)
  }, [live, hz])

  const total = Number(length)
  const elapsed = live ? Math.floor(live.length / hz) : 0
  const connected = !!conn.current && (phase === 'ready' || phase === 'recording' || phase === 'saving')

  return (
    <Screen title={t('Record an ECG')} subtitle={conn.current?.name} back={() => goBack('/ecg')}>
      {phase !== 'recording' && phase !== 'saving' && (
        <Card>
          <div className="small muted" style={{ marginBottom: 10 }}>{t('Where the electrodes go')}</div>
          <ElectrodeGuide />
        </Card>
      )}
      {(phase === 'bluetooth' || phase === 'searching' || phase === 'connecting') && !problem && (
        <Card>
          <Spinner />
          <div className="muted" style={{ textAlign: 'center' }}>
            {phase === 'connecting' ? t('Connecting to the ECG device…') : t('Looking for the ECG device: turn it on and keep it near the phone.')}
          </div>
        </Card>
      )}
      {problem && (
        <Card>
          <div className="error" style={{ textAlign: 'center' }}>{t(problem)}</div>
          {!conn.current && <button className="btn" style={{ marginTop: 10 }} onClick={connect}>{t('Try again')}</button>}
        </Card>
      )}
      {connected && (
        <>
          <Card>
            <div className="row3">
              <Tile label={t('Pulse')} value={pulse ?? '—'} unit={t('bpm')} />
              <Tile label={t('Electrodes')} value={contact === false ? t('Off') : contact ? t('On') : '—'} />
              <Tile label={t('Battery')} value={status?.battery ?? '—'} unit={status?.battery != null ? '%' : undefined} />
            </div>
            {contact === false && (
              <div className="small" style={{ marginTop: 8, color: 'var(--orange)' }}>
                {t('An electrode is not touching: check the three are stuck on clean, dry skin.')}
              </div>
            )}
          </Card>
          {phase === 'recording' && (
            <Card className="wide">
              <div className="card-head">
                <span className="kicker" style={{ color: 'var(--red)' }}>{t('Recording')}</span>
                <span className="small muted">{elapsed} / {total} s</span>
              </div>
              <div className="progress" style={{ marginBottom: 10 }}><div style={{ width: `${Math.min(100, elapsed / total * 100)}%` }} /></div>
              {preview ? <EcgPaper clean={preview} hz={hz} peaks={[]} /> : <Spinner />}
              <div className="small muted" style={{ marginTop: 6 }}>{t('Stay still and do not talk until it ends.')}</div>
            </Card>
          )}
          {phase === 'saving' && <Card><Spinner /><div className="muted" style={{ textAlign: 'center' }}>{t('Saving…')}</div></Card>}
          {phase === 'ready' && (
            <Card>
              <div className="small muted" style={{ marginBottom: 8 }}>{t('Length')}</div>
              <Chips value={length} onChange={setLength} options={[
                { value: '30', label: '30 s' }, { value: '60', label: '1 min' }, { value: '120', label: '2 min' },
              ]} />
              <button className="btn" style={{ marginTop: 12 }} onClick={record}><Icon.pulse />{t('Record')}</button>
              <div className="small muted" style={{ marginTop: 8 }}>
                {t('Only with the device on its battery: never with the electrodes on and the device plugged into USB.')}
              </div>
            </Card>
          )}
          {phase === 'recording' && <button className="btn secondary" onClick={cancel}>{t('Cancel')}</button>}
        </>
      )}
    </Screen>
  )
}
