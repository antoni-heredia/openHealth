// ECG: the strips (from openHealth's ESP32 device or a Polar H10, through the phone app), each on ECG paper as a clinic
// prints it (25 mm/s, 10 mm/mV), with its beats, rate, variability and how clean the signal is. core/ecg.ts measures.
// Not a medical device: the screen says so, always.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api.ts'
import { lang, num, t, tn } from '../i18n.ts'
import { goBack, linkTo, navigate } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Empty, Group, Row, Screen, Spinner, Tile, useData } from '../components/ui.tsx'
import { orNeedsServer } from '../components/SyncBar.tsx'
import { isNative } from '../lib/native.ts'
import { cleanEcg, decodeSamples } from '../../../core/ecg.ts'
import { ECG_FIGURES, ECG_SOURCE_NAMES, QUALITY_COLORS, QUALITY_NAMES, type EcgFigure } from '../lib/ecgText.ts'

const when = (ms: number) => new Date(ms).toLocaleString(lang, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const seconds = (ms: number) => `${Math.round(ms / 1000)} s`
/** For the list: the year only when it is not this one, so it fits a row. */
const whenShort = (ms: number) => new Date(ms).toLocaleString(lang, {
  weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  ...(new Date(ms).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
})

function Notice() {
  return <div className="note">{t('openHealth is not a medical device: these strips do not diagnose anything. If you feel unwell, or something worries you, see a doctor.')}</div>
}

export function EcgList() {
  const data = useData(() => api.ecgStrips())
  const strips = data.data?.strips ?? []
  return (
    <Screen title={t('ECG')} back={() => goBack('/health')}>
      {isNative && <button className="btn" onClick={() => navigate('/ecg/record')}><Icon.pulse />{t('Record an ECG')}</button>}
      {!data.data && !data.error && <Spinner />}
      {data.error && <Card><div className="error">{t('Could not load. Try again.')}</div></Card>}
      {data.data && !strips.length && (
        <Empty icon={<Icon.pulse />} title={t('No ECG strips yet')}
          text={t('They come from the phone app, recorded with the openHealth ECG device or a Polar H10 chest strap.')} />
      )}
      {strips.length > 0 && (
        <Group title={t('Strips')}>
          {strips.map(s => (
            <Row key={s.id} icon={<Icon.pulse />} color="var(--d-hr)" title={whenShort(s.start)} href={linkTo(`/ecg/${s.id}`)}
              sub={[seconds(s.durationMs), s.summary.hr !== null ? `${s.summary.hr} ${t('bpm')}` : null, s.device || t(ECG_SOURCE_NAMES[s.source])].filter(Boolean).join(' · ')}
              right={<span className="pill" style={{ background: QUALITY_COLORS[s.summary.quality] }}>{t(QUALITY_NAMES[s.summary.quality])}</span>} />
          ))}
        </Group>
      )}
      <Notice />
    </Screen>
  )
}

export function EcgView({ id }: { id: string }) {
  const data = useData(() => api.ecgStrip(id), [id])
  const [note, setNote] = useState<string | null>(null)
  const [explain, setExplain] = useState<EcgFigure | null>(null)
  const s = data.data
  const clean = useMemo(() => (s ? cleanEcg(decodeSamples(s.samples), s.hz, s.unitUv) : null), [s])
  // Not on every read: what the server brings meanwhile does not take away what is being typed
  useEffect(() => { if (s) setNote(s.note) }, [s?.id, s?.note])
  if (data.error && !s) return <Screen title={t('ECG')} back={() => goBack('/ecg')}><Card><div className="error">{orNeedsServer(data.error, t('Could not load. Try again.'))}</div></Card></Screen>
  if (!s || !clean) return <Spinner />
  const m = s.summary
  // Each figure explains itself when tapped; tapped again, it hides
  const tap = (f: EcgFigure) => ({ onClick: () => setExplain(e => (e === f ? null : f)), active: explain === f })
  const saveNote = () => { if (note !== null && note.trim() !== s.note) api.noteEcg(s.id, note.trim()).then(r => data.set({ ...s, ...r, samples: s.samples }), () => {}) }
  const remove = async () => {
    if (!confirm(t('Delete this ECG strip?'))) return
    await api.deleteEcg([s.id])
    navigate('/ecg')
  }
  return (
    <Screen title={when(s.start)} subtitle={`${seconds(s.durationMs)} · ${s.device || t(ECG_SOURCE_NAMES[s.source])}`} back={() => goBack('/ecg')}>
      <Card className="wide">
        <div className="card-head">
          <span className="kicker">{t('Lead {lead}', { lead: s.lead })}</span>
          <span className="pill" style={{ background: QUALITY_COLORS[m.quality] }}>{t(QUALITY_NAMES[m.quality])}</span>
        </div>
        <EcgPaper clean={clean} hz={s.hz} peaks={m.peaks} />
        <div className="small muted" style={{ marginTop: 6 }}>{t('25 mm/s · 10 mm/mV · each small square 1 mm')}</div>
      </Card>
      <Card>
        <div className="row3">
          <Tile label={t('Heart rate')} value={m.hr ?? '—'} unit={t('bpm')} {...tap('hr')} />
          <Tile label={t('Beats')} value={m.beats} {...tap('beats')} />
          <Tile label={t('Off the rhythm')} value={m.offRhythm} note={m.offRhythm ? t('RR more than 20 % off') : undefined} {...tap('offRhythm')} />
        </div>
        <div className="row3" style={{ marginTop: 8 }}>
          <Tile label="RMSSD" value={m.rmssd ?? '—'} unit="ms" {...tap('rmssd')} />
          <Tile label="SDNN" value={m.sdnn ?? '—'} unit="ms" {...tap('sdnn')} />
          <Tile label={t('Signal')} value={num(m.sqi * 100)} unit="%" note={t(QUALITY_NAMES[m.quality])} {...tap('signal')} />
        </div>
        {explain && <div className="tile-explain" role="note">{t(ECG_FIGURES[explain])}</div>}
        {s.leadOff > 0.02 && <div className="small" style={{ marginTop: 8, color: 'var(--orange)' }}>{t('An electrode was off for {p} of the strip.', { p: `${Math.round(s.leadOff * 100)} %` })}</div>}
      </Card>
      <Card>
        <label className="field"><span>{t('Note')}</span>
          <input className="input" value={note ?? ''} maxLength={500} placeholder={t('Optional')} onChange={e => setNote(e.target.value)} onBlur={saveNote} />
        </label>
        <div className="small muted" style={{ marginTop: 8 }}>{tn(m.rrMs.length, '{n} RR interval', '{n} RR intervals')}</div>
      </Card>
      <Notice />
      <button className="btn danger" onClick={remove}><Icon.trash />{t('Delete')}</button>
    </Screen>
  )
}

/**
 * The strip on ECG paper, row after row: 25 mm a second, 10 mm a millivolt, 1 mm and 5 mm squares, the beats found
 * marked above the trace. The paper is light in both themes, as paper is.
 */
export function EcgPaper({ clean, hz, peaks }: { clean: Float64Array; hz: number; peaks: number[] }) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const c = canvas.current
    if (!c || !width) return
    const mm = 4                                   // px a millimetre on screen
    const rowMm = 40                               // 4 mV of room a row: a tall R (2 mV and more) stays in its own
    const secPerRow = Math.max(2, Math.floor(width / mm / 25 * 2) / 2)
    const perRow = Math.round(secPerRow * hz)
    const rows = Math.ceil(clean.length / perRow)
    const h = rows * rowMm * mm
    const dpr = window.devicePixelRatio || 1
    c.width = width * dpr; c.height = h * dpr
    c.style.width = `${width}px`; c.style.height = `${h}px`
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.fillStyle = '#fff8f8'; g.fillRect(0, 0, width, h)
    // The grid: 1 mm and, stronger, 5 mm
    for (let x = 0, i = 0; x <= width; x += mm, i++) {
      g.strokeStyle = i % 5 ? '#f6d3d3' : '#eba0a0'; g.lineWidth = i % 5 ? 0.5 : 1
      g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, h); g.stroke()
    }
    for (let y = 0, i = 0; y <= h; y += mm, i++) {
      g.strokeStyle = i % 5 ? '#f6d3d3' : '#eba0a0'; g.lineWidth = i % 5 ? 0.5 : 1
      g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(width, y + 0.5); g.stroke()
    }
    const pxPerSample = (25 * mm) / hz
    const pxPerUv = (10 * mm) / 1000
    const peakSet = new Set(peaks)
    g.strokeStyle = '#1b1b1f'; g.lineWidth = 1.3; g.lineJoin = 'round'
    for (let r = 0; r < rows; r++) {
      // The baseline low in the row: an ECG goes up more than down
      const mid = r * rowMm * mm + rowMm * mm * 0.62
      g.beginPath()
      for (let i = r * perRow, k = 0; i < Math.min(clean.length, (r + 1) * perRow); i++, k++) {
        const x = k * pxPerSample, y = mid - clean[i] * pxPerUv
        if (k === 0) g.moveTo(x, y); else g.lineTo(x, y)
      }
      g.stroke()
      // The beats found, a small mark above each
      g.fillStyle = '#d12f2f'
      for (let i = r * perRow; i < Math.min(clean.length, (r + 1) * perRow); i++) {
        if (!peakSet.has(i)) continue
        const x = (i - r * perRow) * pxPerSample
        g.beginPath(); g.moveTo(x - 3, r * rowMm * mm + 6); g.lineTo(x + 3, r * rowMm * mm + 6); g.lineTo(x, r * rowMm * mm + 11); g.fill()
      }
      // Where the row starts in the strip, at its top left
      g.fillStyle = '#9b5b5b'; g.font = '10px system-ui, sans-serif'
      g.fillText(`${num(r * secPerRow, secPerRow % 1 ? 1 : 0)} s`, 3, r * rowMm * mm + 12)
    }
  }, [clean, hz, peaks, width])
  return <div ref={box} className="ecg-paper"><canvas ref={canvas} role="img" aria-label={t('The ECG strip on paper')} /></div>
}
