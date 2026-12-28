// The phone's band: finding one, what it says of itself, its alarms, making it buzz, forgetting it. And what is around by
// Bluetooth, for a band openHealth does not know yet (docs/BANDS.md).

import { useEffect, useRef, useState } from 'react'
import { lang, num, t, tn } from '../i18n.ts'
import { goBack, linkTo, navigate } from '../router.ts'
import { Icon, VITAL_ICONS } from '../components/icons.tsx'
import { Card, Group, Row, Screen, Sheet, Spinner, useData, useToast } from '../components/ui.tsx'
import { kv } from '../api.ts'
import { MeasureSheet } from '../components/MeasureSheet.tsx'
import { BAND_PROBLEMS, VITAL_COLORS, VITAL_NAMES, VITALS, WARNING_NAMES, type VitalMetric } from '../lib/bandText.ts'
import { addBand, findBand, forgetBand, lookAround, modelOf, readNow, saveAlarms, saveByItself, saveWarnings, servicesOf, talkSize, talkText, useBand } from '../lib/bands.ts'
import { durationText } from '../lib/activityText.tsx'
import { whenText } from '../lib/describe.ts'
import { bluetoothReady, phoneSettings, type Connected, type Nearby, type PhoneBand } from '../lib/native.ts'
import { recognise } from '../../../core/bands/index.ts'
import { WARNING_LIMITS, WARNINGS, type BandAlarm, type BandWarnings, type Warning } from '../../../core/bands/driver.ts'

const FirstRead = () => (
  <Card>
    <div className="small muted" style={{ textAlign: 'center' }}>{t('Reading what it has kept: about a minute. Leave the app open.')}</div>
    <Spinner />
  </Card>
)

const problemText = (code: string) => t(BAND_PROBLEMS[code] ?? 'Something went wrong. Try again.')

/** What is around, as it is heard, until the screen goes. */
function useNearby() {
  const [list, setList] = useState<Nearby[]>([])
  const [looking, setLooking] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const stop = useRef<() => void>(() => {})
  const live = useRef(true)
  const start = async () => {
    setProblem(null); setLooking(true); setList([])
    const missing = await bluetoothReady().catch(() => 'none' as const)
    if (missing) { setProblem(missing); setLooking(false); return }
    try {
      const s = await lookAround(
        n => setList(l => [...l.filter(x => x.address !== n.address), n]),
        p => { setLooking(false); if (p) setProblem(p) }, 20)
      if (live.current) stop.current = s; else s()
    } catch (e) { setProblem((e as { code?: string }).code ?? 'scan-failed'); setLooking(false) }
  }
  useEffect(() => { live.current = true; start(); return () => { live.current = false; stop.current() } }, [])
  return { list, looking, problem, start, stop: () => { stop.current(); setLooking(false) } }
}

function Search() {
  const { list, looking, problem, start, stop } = useNearby()
  const band = useBand()
  const [adding, setAdding] = useState(false)
  const known = list.flatMap(n => { const r = recognise(n.name)[0]; return r ? [{ n, label: r.model.label }] : [] })
  const add = async (n: Nearby) => { stop(); setAdding(true); await addBand(n); setAdding(false) }
  const busy = adding || band.phase !== 'idle'
  const wrong = problem ?? band.problem
  return (
    <>
      {busy ? band.phase === 'reading' ? <FirstRead /> : <Card><div className="small muted" style={{ textAlign: 'center' }}>{t('Connecting…')}</div><Spinner /></Card> : (
        <Group title={looking ? t('Looking for bands…') : t('Bands nearby')} foot={t('Close its maker’s app first (or remove the band from it): it talks to one app at a time.')}>
          {known.map(({ n, label }) => <Row key={n.address} icon={<Icon.band />} title={label} sub={n.name} onClick={() => add(n)} />)}
          {looking && !known.length && <div style={{ padding: 16 }}><Spinner /></div>}
          {!looking && !known.length && <Row plain title={t('None found')} />}
          {!looking && <Row icon={<Icon.repeat />} title={t('Look again')} chevron={false} onClick={start} />}
        </Group>
      )}
      {!busy && wrong && <Card><div className="error">{problemText(wrong)}</div></Card>}
      {!busy && <Group><Row icon={<Icon.bluetooth />} title={t('My band is not in the list')} href={linkTo('/you/band/nearby')} /></Group>}
    </>
  )
}

/** Monday first, in the person's language. 1 January 2024 was a Monday. */
const weekday = (d: number, weekday: 'narrow' | 'short' | 'long') => new Date(2024, 0, 1 + d).toLocaleDateString(lang, { weekday })
const clockText = (a: { hour: number; minute: number }) => new Date(2024, 0, 1, a.hour, a.minute).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
function daysText(days: number[]) {
  const s = [...days].sort()
  if (s.length === 7) return t('Every day')
  if (s.join() === '0,1,2,3,4') return t('Monday to Friday')
  if (s.join() === '5,6') return t('Weekends')
  return s.map(d => weekday(d, 'short')).join(', ')
}

function AlarmSheet({ alarm, onClose, onSave, onDelete }: { alarm: BandAlarm; onClose: () => void; onSave: (a: BandAlarm) => void; onDelete?: () => void }) {
  const two = (n: number) => String(n).padStart(2, '0')
  const [time, setTime] = useState(`${two(alarm.hour)}:${two(alarm.minute)}`)
  const [days, setDays] = useState(alarm.days)
  const ok = /^\d\d:\d\d/.test(time) && days.length > 0
  return (
    <Sheet label={t('Alarm')} onClose={onClose}>
      <div className="big-input"><input type="time" value={time} onChange={e => setTime(e.target.value)} aria-label={t('Time')} style={{ width: 'auto' }} /></div>
      <div className="day-picks">
        {[0, 1, 2, 3, 4, 5, 6].map(d => (
          <button key={d} className={'chip' + (days.includes(d) ? ' on' : '')} aria-pressed={days.includes(d)} aria-label={weekday(d, 'long')}
            onClick={() => setDays(x => (x.includes(d) ? x.filter(y => y !== d) : [...x, d].sort()))}>{weekday(d, 'narrow')}</button>
        ))}
      </div>
      <button className="btn" disabled={!ok} onClick={() => onSave({ hour: Number(time.slice(0, 2)), minute: Number(time.slice(3, 5)), days, on: true })}>{t('Save')}</button>
      {onDelete && <button className="btn danger" onClick={onDelete}><Icon.trash />{t('Delete')}</button>}
      <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
    </Sheet>
  )
}

function Alarms({ band, room }: { band: PhoneBand; room: number }) {
  const [open, setOpen] = useState<number | 'new' | null>(null)
  const list = band.alarms
  const save = (next: BandAlarm[]) => { setOpen(null); saveAlarms([...next].sort((a, b) => a.hour * 60 + a.minute - b.hour * 60 - b.minute)) }
  return (
    <Group title={t('Alarms')} foot={band.alarmsPending ? t('Not on the band yet: they go to it as soon as it is near.') : t('The band vibrates, with the phone off too. Alarms made in another app are replaced.')}>
      {list.map((a, i) => (
        <Row key={i} icon={<Icon.alarm />} color={a.on ? undefined : 'var(--label-3)'} plain chevron={false}
          title={<button className="linklike plain-left" onClick={() => setOpen(i)}><span className="num alarm-time">{clockText(a)}</span></button>} sub={daysText(a.days)}
          right={<label className="switch"><input type="checkbox" checked={a.on} aria-label={clockText(a)} onChange={e => save(list.map((x, k) => (k === i ? { ...x, on: e.target.checked } : x)))} /><span /></label>} />
      ))}
      {list.length < room && <Row icon={<Icon.plus />} title={t('New alarm')} chevron={false} onClick={() => setOpen('new')} />}
      {open !== null && <AlarmSheet alarm={open === 'new' ? { hour: 7, minute: 30, days: [0, 1, 2, 3, 4], on: true } : list[open]} onClose={() => setOpen(null)}
        onSave={a => save(open === 'new' ? [...list, a] : list.map((x, k) => (k === open ? a : x)))}
        onDelete={open === 'new' ? undefined : () => save(list.filter((_, k) => k !== open))} />}
    </Group>
  )
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** "45 min", "1 h", "1 h 30". */
const everyText = (minutes: number) => durationText(minutes * 60_000).replace(/ 00$/, '')

function StillSheet({ still, onClose, onSave }: { still: BandWarnings['still']; onClose: () => void; onSave: (s: BandWarnings['still']) => void }) {
  const [every, setEvery] = useState(still.every)
  const [from, setFrom] = useState(timeOf(still.from))
  const [to, setTo] = useState(timeOf(still.to))
  const ok = [from, to].every(x => /^\d\d:\d\d/.test(x)) && minutesOf(from) < minutesOf(to)
  return (
    <Sheet label={t(WARNING_NAMES.still)} onClose={onClose}>
      <h2 className="sheet-title">{t(WARNING_NAMES.still)}</h2>
      <div className="group">
        <Row plain title={t('Warn after')} />
        <div className="every-picks">{[30, 45, 60, 90, 120].map(n => <button key={n} className={'chip' + (n === every ? ' on' : '')} aria-pressed={n === every} onClick={() => setEvery(n)}>{everyText(n)}</button>)}</div>
        <Row plain title={t('From')} right={<input className="input num" type="time" value={from} aria-label={t('From')} onChange={e => setFrom(e.target.value)} style={{ width: 'auto' }} />} />
        <Row plain title={t('To')} right={<input className="input num" type="time" value={to} aria-label={t('To')} onChange={e => setTo(e.target.value)} style={{ width: 'auto' }} />} />
      </div>
      <button className="btn" disabled={!ok} onClick={() => onSave({ on: true, every, from: minutesOf(from), to: minutesOf(to) })}>{t('Save')}</button>
      <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
    </Sheet>
  )
}

function RateSheet({ kind, bpm, onClose, onSave }: { kind: 'high' | 'low'; bpm: number; onClose: () => void; onSave: (bpm: number) => void }) {
  const [text, setText] = useState(String(bpm))
  const [least, most] = WARNING_LIMITS[kind]
  const n = Number(text)
  const ok = /^\d+$/.test(text) && n >= least && n <= most
  return (
    <Sheet label={t(WARNING_NAMES[kind])} onClose={onClose}>
      <h2 className="sheet-title">{t(WARNING_NAMES[kind])}</h2>
      <div className="big-input"><input inputMode="numeric" value={text} maxLength={3} onChange={e => setText(e.target.value.trim())} aria-label={t(WARNING_NAMES[kind])} /><span className="unit">{t('bpm')}</span></div>
      <div className={'small ' + (ok ? 'muted' : 'error')} style={{ textAlign: 'center' }}>{t('Between {a} and {b}', { a: least, b: most })}</div>
      <button className="btn" disabled={!ok} onClick={() => onSave(n)}>{t('Save')}</button>
      <button className="linklike" onClick={onClose}>{t('Cancel')}</button>
    </Sheet>
  )
}

function Warnings({ band, kinds }: { band: PhoneBand; kinds: Warning[] }) {
  const [open, setOpen] = useState<Warning | null>(null)
  const now = band.warnings ?? WARNINGS
  const save = (p: Partial<BandWarnings>) => { setOpen(null); saveWarnings({ ...now, ...p }) }
  const clock = (m: number) => clockText({ hour: Math.floor(m / 60), minute: m % 60 })
  const sub = (k: Warning) => (k === 'still' ? t('{time}, from {a} to {b}', { time: everyText(now.still.every), a: clock(now.still.from), b: clock(now.still.to) })
    : now[k].on && band.off?.includes('hr') ? t('Turn the heart rate on, above: without it, it cannot warn')
      : k === 'high' ? t('Above {n} bpm', { n: now[k].bpm }) : t('Below {n} bpm', { n: now[k].bpm }))
  return (
    <Group title={t('Warnings')} foot={band.warningsPending ? t('Not on the band yet: they go to it as soon as it is near.')
      : t('The band vibrates, with the phone off too. For the heart rate it goes by what it measures every ten minutes, sport included.')}>
      {kinds.map(k => {
        const on = now[k].on, I = k === 'still' ? Icon.walk : Icon.pulse
        return (
          <Row key={k} icon={<I />} color={on ? (k === 'still' ? 'var(--d-activity)' : VITAL_COLORS.hr) : 'var(--label-3)'} plain
            title={<button className="linklike plain-left row-name" onClick={() => setOpen(k)}>{t(WARNING_NAMES[k])}</button>} sub={sub(k)}
            right={<label className="switch"><input type="checkbox" checked={on} aria-label={t(WARNING_NAMES[k])} onChange={e => save({ [k]: { ...now[k], on: e.target.checked } })} /><span /></label>} />
        )
      })}
      {open === 'still' && <StillSheet still={now.still} onClose={() => setOpen(null)} onSave={still => save({ still })} />}
      {(open === 'high' || open === 'low') && <RateSheet kind={open} bpm={now[open].bpm} onClose={() => setOpen(null)} onSave={bpm => save({ [open]: { on: true, bpm } })} />}
    </Group>
  )
}

function Details({ band }: { band: PhoneBand }) {
  const state = useBand()
  const [forgetting, setForgetting] = useState(false)
  const [measuring, setMeasuring] = useState<VitalMetric | null>(null)
  const [toast, say] = useToast()
  const known = modelOf(band)
  const model = known?.model
  const waiting = useData(() => kv.keys('bandOutbox'), [state.news, state.phase])
  const busy = state.phase !== 'idle'
  const forget = async (data: boolean) => {
    if (data && !confirm(t('Delete every night and every curve this band measured?'))) return
    try { await forgetBand(data); setForgetting(false); navigate('/you') } catch { say(t('Could not delete it. Is there a connection?')) }
  }
  return (
    <>
      {busy && !band.lastRead && <FirstRead />}
      <Group>
        <Row plain title={t('Battery')} value={band.battery === null ? '—' : `${num(band.battery)} %${band.charging ? ` · ${t('charging')}` : ''}`} />
        <Row plain title={t('Last read')} value={band.lastRead ? whenText(band.lastRead) : '—'} />
        {band.driver && <Row plain title={t('Speaks like')} value={known?.driver.app} />}
        <Row icon={<Icon.repeat />} title={state.phase === 'connecting' ? t('Looking for the band…') : state.phase === 'reading' ? t('Reading the band…') : t('Read now')}
          chevron={false} onClick={busy ? undefined : () => readNow()} />
        {model?.finds && <Row icon={<Icon.vibrate />} title={t('Find it')} chevron={false} onClick={() => findBand()} />}
      </Group>
      {state.problem && !measuring && <Card><div className="error">{problemText(state.problem)}</div></Card>}
      {model?.measures && (
        <Group title={t('Measure now')}>
          {VITALS.filter(v => model.measures![v]).map(v => {
            const I = VITAL_ICONS[v]
            return <Row key={v} icon={<I />} color={VITAL_COLORS[v]} title={t(VITAL_NAMES[v])} chevron={false} onClick={() => setMeasuring(v)} />
          })}
        </Group>
      )}
      {measuring && <MeasureSheet metric={measuring} onClose={() => setMeasuring(null)} />}
      {!!waiting.data?.length && !busy && (
        <Card><div className="small muted">{state.oldServer ? t('Your server is older than the app and has no room for this yet. It waits on the phone until the server is updated.')
          : t('What the band gave is on the phone: it goes to the server when there is a connection.')}</div></Card>
      )}
      {!!model?.byItself?.length && (
        <Group title={t('Measures by itself')} foot={band.offPending?.length ? t('Not on the band yet: it goes to it as soon as it is near.') : model.measures ? t('What is off is measured only when you ask.') : undefined}>
          {VITALS.filter(v => model.byItself!.includes(v)).map(v => {
            const I = VITAL_ICONS[v], on = !band.off?.includes(v)
            return (
              <Row key={v} icon={<I />} color={on ? VITAL_COLORS[v] : 'var(--label-3)'} plain title={t(VITAL_NAMES[v])}
                right={<label className="switch"><input type="checkbox" checked={on} aria-label={t(VITAL_NAMES[v])} onChange={e => saveByItself(v, e.target.checked)} /><span /></label>} />
            )
          })}
        </Group>
      )}
      {!!model?.warns?.length && <Warnings band={band} kinds={model.warns} />}
      {!!model?.alarms && <Alarms band={band} room={model.alarms} />}
      <Group>
        <Row icon={<Icon.bluetooth />} title={t('Diagnostics')} href={linkTo('/you/band/nearby')} />
        <Row icon={<Icon.trash />} title={t('Forget this band')} chevron={false} onClick={() => setForgetting(true)} />
      </Group>
      {forgetting && (
        <Sheet label={t('Forget this band')} onClose={() => setForgetting(false)}>
          <button className="btn" onClick={() => forget(false)}>{t('Forget it and keep what it measured')}</button>
          <button className="btn danger" onClick={() => forget(true)}><Icon.trash />{t('Forget it and delete its data')}</button>
          <button className="linklike" onClick={() => setForgetting(false)}>{t('Cancel')}</button>
        </Sheet>
      )}
      {toast}
    </>
  )
}

export function Band() {
  useBand()
  const band = phoneSettings().band
  const model = band && modelOf(band)?.model
  return (
    <Screen title={band ? model?.label ?? band.name : t('Add a band')} subtitle={band ? [band.name, band.firmware].filter(Boolean).join(' · ') : undefined} back={() => goBack('/you')}>
      {band ? <Details band={band} /> : <Search />}
    </Screen>
  )
}

/** Everything around by Bluetooth, and the last conversation with the band: what is needed to write its driver. */
export function BandNearby() {
  const { list, looking, problem, start, stop } = useNearby()
  const [services, setServices] = useState<Record<string, Connected['services'] | string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, say] = useToast()
  const look = async (n: Nearby) => {
    stop(); setBusy(n.address)
    try { const s = await servicesOf(n.address); setServices(x => ({ ...x, [n.address]: s })) }
    catch (e) { setServices(x => ({ ...x, [n.address]: (e as { code?: string }).code ?? 'failed' })) } finally { setBusy(null) }
  }
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); say(t('Copied')) } catch { say(t('Could not copy')) } }
  const asText = (n: Nearby) => {
    const s = services[n.address]
    return [`${n.name || '?'} (${n.rssi} dBm)`, ...n.services.map(x => `  advertises ${x}`),
      ...(typeof s === 'string' ? [`  ${s}`] : (s ?? []).flatMap(x => [`  service ${x.uuid}`, ...x.chars.map(c => `    ${c}`)]))].join('\n')
  }
  const sorted = [...list].sort((a, b) => Number(!!b.name) - Number(!!a.name) || b.rssi - a.rssi)
  const packets = talkSize()
  return (
    <Screen title={t('Diagnostics')} back={() => goBack('/you/band')}>
      {problem && <Card><div className="error">{problemText(problem)}</div></Card>}
      <Group title={looking ? t('Looking around…') : t('By Bluetooth')} foot={t('Tap a device to ask which services it has. Copy the list to ask for a band to be added: openHealth’s code is public.')}>
        {sorted.map(n => {
          const s = services[n.address]
          return <Row key={n.address} plain title={n.name || t('No name')} chevron={false} onClick={busy ? undefined : () => look(n)}
            sub={busy === n.address ? t('Connecting…') : typeof s === 'string' ? t('It did not answer') : s ? <span className="uuids">{s.map(x => x.uuid).join('\n')}</span> : undefined} value={`${n.rssi} dBm`} />
        })}
        {!sorted.length && <div style={{ padding: 16 }}>{looking ? <Spinner /> : <span className="small muted">{t('None found')}</span>}</div>}
        {!looking && <Row icon={<Icon.repeat />} title={t('Look again')} chevron={false} onClick={start} />}
        {sorted.length > 0 && <Row icon={<Icon.copy />} title={t('Copy the list')} chevron={false} onClick={() => copy(sorted.map(asText).join('\n\n'))} />}
      </Group>
      {packets !== null && (
        <Group title={t('The last conversation with the band')} foot={t('Every packet as it came. It holds what the band measured: share it only with someone you trust.')}>
          <Row plain title={tn(packets, '{n} packet', '{n} packets')} />
          <Row icon={<Icon.copy />} title={t('Copy it')} chevron={false} onClick={() => copy(talkText())} />
        </Group>
      )}
      {toast}
    </Screen>
  )
}
