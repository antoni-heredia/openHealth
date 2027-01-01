// Lab tests: the reports (read from a lab's PDF and checked, or typed in), each with its results by section and the ones
// out of range marked, and each marker over the years against its range. core/labs.ts reads and checks; the PDF is
// read on the server and dropped.

import { useEffect, useRef, useState } from 'react'
import { api, ApiError, type LabReport, type LabResult } from '../api.ts'
import { lang, num, t, tn } from '../i18n.ts'
import { goBack, linkTo, navigate } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { Card, Empty, Group, Row, Screen, Sheet, Spinner, useData } from '../components/ui.tsx'
import { TrendChart } from '../components/TrendChart.tsx'
import { NeedsServer, orNeedsServer } from '../components/SyncBar.tsx'
import { flagOf, markerName, markerOf, type LabFlag } from '../../../core/labs.ts'
import { FLAG_NAMES, READ_ERRORS } from '../lib/labText.ts'

const dayText = (d: string, long = false) => new Date(d + 'T12:00:00').toLocaleDateString(lang, long ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short', year: 'numeric' })
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const FLAG_COLORS: Record<Exclude<LabFlag, null>, string> = { high: 'var(--pill-high)', low: 'var(--pill-low)', text: 'var(--pill-high)' }

/** As many decimals as the lab gave (1.025 stays 1,025), three at most. */
const decimals = (v: number) => Math.min(3, (String(v).split('.')[1] ?? '').length)
const valueText = (r: LabResult) => (r.value !== null ? `${num(r.value, decimals(r.value))}${r.unit ? ' ' + r.unit : ''}` : r.text ?? '—')
export function rangeText(r: Pick<LabResult, 'refLow' | 'refHigh'>) {
  if (r.refLow !== null && r.refHigh !== null) return `${num(r.refLow, decimals(r.refLow))}–${num(r.refHigh, decimals(r.refHigh))}`
  if (r.refHigh !== null) return `< ${num(r.refHigh, decimals(r.refHigh))}`
  if (r.refLow !== null) return `> ${num(r.refLow, decimals(r.refLow))}`
  return ''
}
const nameOf = (r: LabResult) => markerName(r.marker, lang, cap(r.name.toLowerCase()))

function FlagPill({ f }: { f: LabFlag }) {
  if (!f) return null
  return <span className="pill" style={{ background: FLAG_COLORS[f] }}>{t(FLAG_NAMES[f])}</span>
}

const toBase64 = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
  r.onerror = () => reject(r.error)
  r.readAsDataURL(f)
})


// ---------- The list ----------

export function Labs() {
  const data = useData(() => api.labs())
  const [draft, setDraft] = useState<Draft | null>(null)
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const reports = data.data?.reports ?? []

  const read = async (f: File | undefined) => {
    if (!f) return
    setProblem(null); setReading(true)
    try {
      const d = await api.readLabPdf(await toBase64(f))
      setDraft({ date: d.date ?? new Date().toISOString().slice(0, 10), title: '', note: '', source: 'pdf', results: d.results })
    } catch (e) {
      setProblem(orNeedsServer(e, t(READ_ERRORS[e instanceof ApiError ? e.code : ''] ?? 'That PDF could not be read.')))
    } finally { setReading(false) }
  }

  // The markers, each by its latest value: out of range first
  const latest = new Map<string, { r: LabResult; date: string; n: number }>()
  for (const rep of [...reports].reverse()) for (const r of rep.results) latest.set(r.marker, { r, date: rep.date, n: (latest.get(r.marker)?.n ?? 0) + 1 })
  const markers = [...latest.entries()].sort(([, a], [, b]) => Number(flagOf(b.r) !== null) - Number(flagOf(a.r) !== null))

  return (
    <Screen title={t('Lab tests')} back={() => goBack('/health')}>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn" disabled={reading} onClick={() => pick.current?.click()}><Icon.download />{reading ? t('Reading…') : t('Import a PDF')}</button>
        <button className="btn secondary" onClick={() => setDraft({ date: new Date().toISOString().slice(0, 10), title: '', note: '', source: 'manual', results: [blankRow()] })}><Icon.plus />{t('Type in')}</button>
      </div>
      <input ref={pick} type="file" accept="application/pdf" hidden onChange={e => { read(e.target.files?.[0]); e.target.value = '' }} />
      {problem && <Card><div className="error">{problem}</div></Card>}
      {!data.data && !data.error && <Spinner />}
      {data.data && !reports.length && (
        <Empty icon={<Icon.tube />} title={t('No lab tests yet')} text={t('Import the PDF the lab gave you: you check what was read before it is saved, and the file is not kept.')} />
      )}
      {reports.length > 0 && (
        <Group title={t('Reports')}>
          {reports.map(r => {
            const out = r.results.filter(x => flagOf(x) !== null).length
            return (
              <Row key={r.id} icon={<Icon.tube />} color="var(--d-labs)" title={cap(dayText(r.date))} href={linkTo(`/labs/${r.id}`)}
                sub={[r.title, tn(r.results.length, '{n} result', '{n} results')].filter(Boolean).join(' · ')}
                right={out ? <span className="pill" style={{ background: 'var(--pill-high)' }}>{tn(out, '{n} out of range', '{n} out of range')}</span> : undefined} />
            )
          })}
        </Group>
      )}
      {markers.length > 0 && (
        <Group title={t('Markers')}>
          {markers.map(([key, { r, date, n }]) => (
            <Row key={key} title={nameOf(r)} sub={`${dayText(date)}${n > 1 ? ' · ' + tn(n, '{n} test', '{n} tests') : ''}`} href={linkTo(`/labs/marker/${encodeURIComponent(key)}`)}
              right={<span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><span className="num">{valueText(r)}</span><FlagPill f={flagOf(r)} /></span>} />
          ))}
        </Group>
      )}
      {draft && <LabEditor draft={draft} onClose={() => setDraft(null)} onSaved={r => { setDraft(null); data.reload(); navigate(`/labs/${r.id}`) }} />}
    </Screen>
  )
}

// ---------- One report ----------

export function LabReportView({ id }: { id: string }) {
  const data = useData(() => api.lab(id), [id])
  // As it was when it was opened: what the server brings meanwhile does not change what is being typed
  const [editing, setEditing] = useState<Draft | null>(null)
  const r = data.data
  if (data.error) return <Screen title={t('Lab tests')} back={() => goBack('/labs')}><Card><div className="error">{t('Could not load. Try again.')}</div></Card></Screen>
  if (!r) return <Spinner />
  const sections = [...new Set(r.results.map(x => x.section || ''))]
  const out = r.results.filter(x => flagOf(x) !== null)
  const remove = async () => {
    if (!confirm(t('Delete this lab test?'))) return
    await api.deleteLabs([r.id])
    navigate('/labs')
  }
  return (
    <Screen title={cap(dayText(r.date))} subtitle={r.title || undefined} back={() => goBack('/labs')}
      actions={<button className="icon-btn" aria-label={t('Edit')} onClick={() => setEditing({ id: r.id, date: r.date, title: r.title, note: r.note, source: r.source, results: r.results })}><Icon.edit /></button>}>
      {out.length > 0 && (
        <Card>
          <div className="card-head"><span className="kicker">{tn(out.length, '{n} out of range', '{n} out of range')}</span></div>
          <div className="small">{out.map(x => nameOf(x)).join(' · ')}</div>
        </Card>
      )}
      {sections.map(sec => (
        <Group key={sec} title={sec ? (sec === sec.toUpperCase() ? cap(sec.toLowerCase()) : sec) : t('Results')}>
          {r.results.filter(x => (x.section || '') === sec).map((x, i) => (
            <Row key={i} title={nameOf(x)} sub={[rangeText(x) && `${t('Range')} ${rangeText(x)}`, x.refNote.length > 70 ? x.refNote.slice(0, 68).trimEnd() + '…' : x.refNote].filter(Boolean).join(' · ') || undefined}
              href={linkTo(`/labs/marker/${encodeURIComponent(x.marker)}`)}
              right={<span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><span className="num" style={{ fontWeight: flagOf(x) ? 700 : undefined }}>{valueText(x)}</span><FlagPill f={flagOf(x)} /></span>} />
          ))}
        </Group>
      ))}
      {r.note && <div className="note">{r.note}</div>}
      <button className="btn danger" onClick={remove}><Icon.trash />{t('Delete')}</button>
      {editing && <LabEditor draft={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); data.reload() }} />}
    </Screen>
  )
}

// ---------- One marker over time ----------

export function LabMarker({ marker }: { marker: string }) {
  const data = useData(() => api.labs())
  const points = (data.data?.reports ?? []).flatMap(rep => rep.results.filter(x => x.marker === marker).map(x => ({ rep, x }))).sort((a, b) => a.rep.date.localeCompare(b.rep.date))
  const first = points.at(-1)?.x
  const title = first ? nameOf(first) : markerName(marker, lang)
  const numeric = points.filter(p => p.x.value !== null)
  const last = points.at(-1)?.x
  const refs = last ? [
    ...(last.refHigh !== null ? [{ y: last.refHigh, label: `${t('up to')} ${num(last.refHigh, last.refHigh % 1 ? 2 : 0)}`, color: 'var(--orange)' }] : []),
    ...(last.refLow !== null ? [{ y: last.refLow, label: `${t('from')} ${num(last.refLow, last.refLow % 1 ? 2 : 0)}`, color: 'var(--blue)' }] : []),
  ] : []
  return (
    <Screen title={title} back={() => goBack('/labs')}>
      {!data.data && (data.error ? <NeedsServer error={data.error} /> : <Spinner />)}
      {numeric.length > 1 && (
        <Card>
          <TrendChart height={200} unit={last?.unit ?? ''} refs={refs}
            series={[{ name: title, color: 'var(--d-labs)', dots: true, line: true, digits: 2, points: numeric.map(p => ({ x: new Date(p.rep.date + 'T12:00:00').getTime(), y: p.x.value! })) }]} />
        </Card>
      )}
      {points.length > 0 && (
        <Group title={t('Results')}>
          {[...points].reverse().map(({ rep, x }) => (
            <Row key={rep.id} title={cap(dayText(rep.date))} sub={rangeText(x) ? `${t('Range')} ${rangeText(x)}` : undefined} href={linkTo(`/labs/${rep.id}`)}
              right={<span style={{ display: 'flex', gap: 8, alignItems: 'center' }}><span className="num">{valueText(x)}</span><FlagPill f={flagOf(x)} /></span>} />
          ))}
        </Group>
      )}
    </Screen>
  )
}

// ---------- Checking a draft, or fixing a report ----------

interface Draft { id?: string; date: string; title: string; note: string; source: 'pdf' | 'manual'; results: LabResult[] }

const blankRow = (): LabResult => ({ marker: '', name: '', section: '', value: null, text: null, unit: '', refLow: null, refHigh: null, refNote: '', marked: false })

/** Every row as it was read, to fix or remove; a row more for what was missed. Saved only on Save. */
function LabEditor({ draft, onClose, onSaved }: { draft: Draft; onClose: () => void; onSaved: (r: LabReport) => void }) {
  const [d, setD] = useState(draft)
  // A key per row that stays with it when another is removed (the inputs keep what was typed)
  const [keys, setKeys] = useState(() => draft.results.map(() => crypto.randomUUID()))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { setD(draft); setKeys(draft.results.map(() => crypto.randomUUID())) }, [draft])
  const set = (i: number, patch: Partial<LabResult>) => setD(x => ({ ...x, results: x.results.map((r, k) => (k === i ? { ...r, ...patch } : r)) }))
  const numOrNull = (s: string) => { const v = s.trim() === '' ? null : Number(s.replace(',', '.')); return v === null || Number.isFinite(v) ? v : undefined }
  const save = async () => {
    const results = d.results.filter(r => r.name.trim() && (r.value !== null || r.text))
      .map(r => ({ ...r, marker: r.marker || markerOf(r.name, r.section) }))
    if (!results.length) { setProblem(t('Add at least one result.')); return }
    setBusy(true); setProblem(null)
    try {
      const out = d.id ? await api.saveLab(d.id, { date: d.date, title: d.title, note: d.note, results }) : await api.addLab({ date: d.date, title: d.title, note: d.note, source: d.source, results })
      onSaved(out)
    } catch { setProblem(t('Could not save. Try again.')) } finally { setBusy(false) }
  }
  return (
    <Sheet label={t('Lab test')} onClose={onClose} className="lab-editor">
      <h3 style={{ margin: 0 }}>{d.source === 'pdf' && !d.id ? t('Check what was read') : t('Lab test')}</h3>
      {d.source === 'pdf' && !d.id && <div className="small muted">{t('Compare it with the PDF: fix what was read wrong and remove what is not a result. Nothing is saved until you save.')}</div>}
      <div className="row2">
        <label className="field"><span>{t('Date')}</span><input className="input" type="date" value={d.date} onChange={e => e.target.value && setD({ ...d, date: e.target.value })} /></label>
        <label className="field"><span>{t('Title')}</span><input className="input" value={d.title} maxLength={80} placeholder={t('Optional')} onChange={e => setD({ ...d, title: e.target.value })} /></label>
      </div>
      <div className="lab-rows">
        <div className="lab-row head small muted"><span>{t('Result')}</span><span>{t('Value')}</span><span>{t('Unit')}</span><span>{t('Range')}</span><span /></div>
        {d.results.map((r, i) => (
          <div key={keys[i]} className={'lab-row' + (flagOf(r) ? ' out' : '')}>
            <input className="input" value={r.name} aria-label={t('Result')} onChange={e => set(i, { name: e.target.value, marker: '' })} />
            <input className="input num" inputMode="decimal" aria-label={t('Value')} defaultValue={r.value !== null ? String(r.value) : r.text ?? ''}
              onBlur={e => { const v = numOrNull(e.target.value); if (v === undefined) set(i, { value: null, text: e.target.value.trim() || null }); else set(i, { value: v, text: null }) }} />
            <input className="input" value={r.unit} aria-label={t('Unit')} onChange={e => set(i, { unit: e.target.value })} />
            <span className="lab-range">
              <input className="input num" inputMode="decimal" aria-label={t('From')} defaultValue={r.refLow ?? ''} onBlur={e => { const v = numOrNull(e.target.value); if (v !== undefined) set(i, { refLow: v }) }} />
              <input className="input num" inputMode="decimal" aria-label={t('To')} defaultValue={r.refHigh ?? ''} onBlur={e => { const v = numOrNull(e.target.value); if (v !== undefined) set(i, { refHigh: v }) }} />
            </span>
            <button className="icon-btn small plain" aria-label={t('Remove')} onClick={() => { setD(x => ({ ...x, results: x.results.filter((_, k) => k !== i) })); setKeys(ks => ks.filter((_, k) => k !== i)) }}><Icon.x /></button>
          </div>
        ))}
      </div>
      <button className="add-row" onClick={() => { setD(x => ({ ...x, results: [...x.results, blankRow()] })); setKeys(ks => [...ks, crypto.randomUUID()]) }}><Icon.plus />{t('Add a result')}</button>
      <label className="field"><span>{t('Note')}</span><input className="input" value={d.note} maxLength={1000} placeholder={t('Optional')} onChange={e => setD({ ...d, note: e.target.value })} /></label>
      {problem && <div className="error">{problem}</div>}
      <button className="btn" disabled={busy} onClick={save}><Icon.check />{t('Save')}</button>
      <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
    </Sheet>
  )
}
