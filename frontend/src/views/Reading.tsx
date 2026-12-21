// One reading: everything it holds, where it came from, its note; delete it. And a row for the lists.

import { useState } from 'react'
import { api, type Measurement } from '../api.ts'
import { useSession } from '../context.ts'
import { num, t } from '../i18n.ts'
import { Row } from '../components/ui.tsx'
import { Icon } from '../components/icons.tsx'
import { bpCategory } from '../../../core/health.ts'
import type { BpValue, WeightValue } from '../../../core/measurements.ts'
import { BP_NAMES, bpColor, SOURCE_NAMES, TYPE_NAMES, weightText, whenText } from '../lib/describe.ts'
import { CompositionCard } from '../components/Composition.tsx'
import { METHOD_NAMES } from '../lib/compositionText.ts'

/** The headline of a reading: "80.4 kg", "128/82", "52 bpm", "97 %". */
export function readingText(m: Measurement, imperial: boolean): string {
  if (m.type === 'weight') return weightText((m.value as WeightValue).kg, imperial)
  if (m.type === 'bp') { const v = m.value as BpValue; return `${v.sys}/${v.dia}` }
  if (m.type === 'resting_hr') return `${(m.value as { bpm: number }).bpm} ${t('bpm')}`
  return `${num((m.value as { pct: number }).pct, 0)} %`
}

const ICONS = { weight: Icon.scale, bp: Icon.pressure, resting_hr: Icon.pulse, spo2: Icon.drop }
const COLORS = { weight: 'var(--d-weight)', bp: 'var(--d-sys)', resting_hr: 'var(--d-hr)', spo2: 'var(--blue)' }

/** A round tick, for choosing readings to delete. */
export const Tick = ({ on }: { on: boolean }) => <span className={'check' + (on ? ' on' : '')} aria-hidden="true">{on && <Icon.check />}</span>

export function ReadingRow({ m, onOpen, selecting = false, selected = false }: { m: Measurement; onOpen: () => void; selecting?: boolean; selected?: boolean }) {
  const { imperial } = useSession()
  const I = ICONS[m.type]
  let sub = whenText(m.at)
  if (m.type === 'bp') {
    const v = m.value as BpValue
    sub += `${v.pulse ? ` · ${v.pulse} ${t('bpm')}` : ''}${v.irregular ? ` · ${t('irregular pulse')}` : ''}`
  }
  if (m.type === 'weight') {
    const v = m.value as WeightValue
    if (v.fatPct !== undefined) sub += ` · ${t('{n} % fat', { n: num(v.fatPct, 1) })}`
  }
  const right = m.type === 'bp'
    ? (() => { const c = bpCategory((m.value as BpValue).sys, (m.value as BpValue).dia).category; return <span className="pill" style={{ background: bpColor(c) }}>{t(BP_NAMES[c])}</span> })()
    : undefined
  if (selecting) return <Row icon={<Tick on={selected} />} color="transparent" title={<span className="num">{readingText(m, imperial)}</span>} sub={sub} right={right} onClick={onOpen} chevron={false} />
  return <Row icon={<I />} color={COLORS[m.type]} title={<span className="num">{readingText(m, imperial)}</span>} sub={sub} right={right} onClick={onOpen} />
}

export function ReadingSheet({ m, onClose, onChanged }: { m: Measurement; onClose: () => void; onChanged: () => void }) {
  const { imperial, profile } = useSession()
  const [note, setNote] = useState(m.note)
  const [busy, setBusy] = useState(false)
  const lines: [string, string][] = []
  const composed = m.type === 'weight' && (m.value as WeightValue).fatPct !== undefined
  if (m.type === 'weight') {
    const v = m.value as WeightValue
    if (v.bmrKcal !== undefined) lines.push([t('Basal metabolism'), `${v.bmrKcal} kcal`])
    if (v.impedance !== undefined) lines.push([t('Impedance'), `${v.impedance} Ω`])
    if (v.method) lines.push([t('Composition by'), t(METHOD_NAMES[v.method])])
  }
  if (m.type === 'bp') {
    const v = m.value as BpValue
    const c = bpCategory(v.sys, v.dia)
    lines.push([t('Category'), t(BP_NAMES[c.category]) + (c.isolatedSystolic ? ` · ${t('isolated systolic')}` : '')])
    if (v.pulse) lines.push([t('Pulse'), `${v.pulse} ${t('bpm')}`])
    if (v.irregular) lines.push([t('Irregular pulse'), t('Yes')])
    if (v.movement) lines.push([t('Moved during the reading'), t('Yes')])
    if (v.arm) lines.push([t('Arm'), v.arm === 'left' ? t('Left') : t('Right')])
  }
  lines.push([t('Source'), t(SOURCE_NAMES[m.source]) + (m.device ? ` · ${m.device}` : '')])

  const saveNote = async () => {
    if (note.trim() === m.note) return
    await api.updateMeasurement(m.id, { note: note.trim() }).then(onChanged, () => {})
  }
  const remove = async () => {
    if (!confirm(t('Delete this reading?'))) return
    setBusy(true)
    try { await api.deleteMeasurement(m.id); onChanged(); onClose() } finally { setBusy(false) }
  }
  return (
    <div className="sheet-back" onClick={() => { saveNote(); onClose() }}>
      <div className="sheet appear" onClick={e => e.stopPropagation()} role="dialog" aria-label={t(TYPE_NAMES[m.type])}>
        <div className="stack">
          <div>
            <div className="small muted">{t(TYPE_NAMES[m.type])} · {whenText(m.at)}</div>
            <div className="reading"><span className="big">{readingText(m, imperial)}</span>{m.type === 'bp' && <span className="unit">mmHg</span>}</div>
          </div>
          {composed && <CompositionCard bare list={[m]} profile={profile} imperial={imperial} />}
          <div className="group">
            {lines.map(([k, v]) => <Row key={k} plain title={k} value={v} />)}
          </div>
          <label className="field"><span>{t('Note')}</span>
            <input className="input" value={note} maxLength={500} onChange={e => setNote(e.target.value)} onBlur={saveNote} placeholder={t('Optional')} />
          </label>
          <button className="btn danger" disabled={busy} onClick={remove}><Icon.trash />{t('Delete')}</button>
          <button className="linklike" onClick={() => { saveNote(); onClose() }}>{t('Done')}</button>
        </div>
      </div>
    </div>
  )
}
