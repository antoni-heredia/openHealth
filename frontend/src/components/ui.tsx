// The shared pieces: the screen with its large title, cards, grouped lists, buttons, segmented
// control, chips, empty states. docs/dev/DESIGN_SYSTEM.md.

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { replica } from '../api.ts'
import { Icon } from './icons.tsx'
import { t } from '../i18n.ts'
import { sheetOpen } from '../router.ts'

export function Screen({ title, subtitle, back, actions, children }: {
  title: string
  subtitle?: ReactNode
  back?: () => void
  actions?: ReactNode
  children: ReactNode
}) {
  const [solid, setSolid] = useState(false)
  useEffect(() => {
    const on = () => setSolid(window.scrollY > 40)
    on()
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])
  return (
    <div className="screen">
      <div className={'bar' + (solid ? ' solid' : '')}>
        <div className="side">{back && <button className="icon-btn" onClick={back} aria-label={t('Back')}><Icon.back /></button>}</div>
        <div className="bar-title">{title}</div>
        <div className="side">{actions}</div>
      </div>
      <div className="head appear">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="stack">{children}</div>
    </div>
  )
}

export const Card = ({ children, onClick, className = '', style }: { children: ReactNode; onClick?: () => void; className?: string; style?: CSSProperties }) => (
  <div className={`card ${onClick ? 'tap' : ''} ${className}`} onClick={onClick} style={style} role={onClick ? 'button' : undefined}
    tabIndex={onClick ? 0 : undefined} onKeyDown={onClick ? e => { if (e.key === 'Enter') onClick() } : undefined}>
    {children}
  </div>
)

/** The colour of what a card, a row or a sheet is about: --c, for the styles that shine in it. */
export const lit = (color: string) => ({ '--c': color }) as CSSProperties

let opener: HTMLElement | null = null
/**
 * What opens over a screen: from below on a phone, in the middle on a computer. A tap outside, Escape and the phone's back
 * button close it (router.ts).
 */
export function Sheet({ label, onClose, className = '', children }: { label: string; onClose: () => void; className?: string; children: ReactNode }) {
  const close = useRef(onClose)
  close.current = onClose
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const now = document.activeElement as HTMLElement | null
    if (!now?.closest('.sheet')) opener = now
    if (!box.current?.contains(now)) box.current?.focus({ preventScroll: true })
    const gone = sheetOpen(() => close.current())
    // Back to the button that opened it, unless another sheet has taken its place
    return () => { gone(); if (!document.activeElement || document.activeElement === document.body) opener?.focus({ preventScroll: true }) }
  }, [])
  return createPortal(
    <div className="sheet-back" onClick={e => { e.stopPropagation(); onClose() }}>
      <div ref={box} className={`sheet appear ${className}`} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        <div className="stack">{children}</div>
      </div>
    </div>, document.body)
}

export const Group = ({ title, foot, children }: { title?: ReactNode; foot?: ReactNode; children: ReactNode }) => (
  <div className="group-box">
    {title && <div className="group-title">{title}</div>}
    <div className="group">{children}</div>
    {foot && <div className="group-foot">{foot}</div>}
  </div>
)

/** [color]: only for a measure, its own; what is not one goes in ink (docs/dev/DESIGN_SYSTEM.md). */
export function Row({ icon, color, title, sub, value, onClick, href, chevron, right, plain }: {
  icon?: ReactNode; color?: string; title: ReactNode; sub?: ReactNode; value?: ReactNode
  onClick?: () => void; href?: { href: string; onClick?: ReturnType<typeof import('../router.ts').linkTo>['onClick'] }; chevron?: boolean; right?: ReactNode; plain?: boolean
}) {
  const body = (
    <>
      {icon && <span className="icon-sq" style={color ? lit(color) : undefined}>{icon}</span>}
      <span className="main"><div className="title">{title}</div>{sub && <div className="sub">{sub}</div>}</span>
      {value !== undefined && <span className="value num">{value}</span>}
      {right}
      {(chevron ?? !!(onClick || href)) && <span className="chev"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M9 5l7 7-7 7" /></svg></span>}
    </>
  )
  const cls = `row ${onClick || href ? 'tap' : ''} ${plain ? 'plain' : ''}`
  if (href) return <a className={cls} {...href}>{body}</a>
  if (onClick) return <button className={cls} onClick={onClick}>{body}</button>
  return <div className={cls}>{body}</div>
}

/** A figure with its label. With [onClick] it is a button (say, to explain what it means), [active] while it does. */
export const Tile = ({ label, icon, value, unit, note, onClick, active }: { label: string; icon?: ReactNode; value: ReactNode; unit?: string; note?: ReactNode; onClick?: () => void; active?: boolean }) => {
  const body = (
    <>
      <div className="label">{icon}{label}{onClick && <span className="tile-info" aria-hidden>i</span>}</div>
      <div className="big">{value}{unit && <span className="unit">{unit}</span>}</div>
      {note && <div className="caption muted">{note}</div>}
    </>
  )
  return onClick
    ? <button type="button" className={`tile tappable${active ? ' active' : ''}`} onClick={onClick} aria-expanded={!!active}>{body}</button>
    : <div className="tile">{body}</div>
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const i = Math.max(0, options.findIndex(o => o.value === value))
  return (
    <div className="seg" role="tablist">
      <div className="thumb" style={{ width: `calc((100% - 4px) / ${options.length})`, transform: `translateX(${i * 100}%)` }} />
      {options.map(o => (
        <button key={o.value} role="tab" aria-selected={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  )
}

export function Chips<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="chips">
      {options.map(o => <button key={o.value} className={'chip' + (o.value === value ? ' on' : '')} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  )
}

export const Empty = ({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) => (
  <div className="empty appear">
    <div className="halo">{icon}</div>
    <h3>{title}</h3>
    <p>{text}</p>
    {action}
  </div>
)

export const Spinner = () => <div className="spinner" role="status" aria-label={t('Loading')} />

export function Stepper({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <span className="stepper">
      <button className="icon-btn small" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={t('Fewer')}>−</button>
      <span className="n">{value}</span>
      <button className="icon-btn small" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={t('More')}><Icon.plus /></button>
    </span>
  )
}

/** A short message at the bottom for two seconds. */
export function useToast(): [ReactNode, (text: string) => void] {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (!text) return
    const id = setTimeout(() => setText(null), 2200)
    return () => clearTimeout(id)
  }, [text])
  return [text ? <div className="toast" role="status">{text}</div> : null, setText]
}

let round = 0
const waiting = new Set<() => void>()
/** Everything on screen, fetched again; what there is stays until the new comes. */
export function reloadAll() { round++; waiting.forEach(f => f()) }
// What the server brings to the account's copy shows by itself
replica.onData(reloadAll)

/** What the main screens last showed, so coming back to one shows it at once, where it was, while the new comes. In memory
    only, and forgotten on leaving the account. */
let kept = new Map<string, unknown>()
export function forgetKept() { kept = new Map() }

/** Data from the api with loading and error states; reload() fetches again. [keep]: the name it is kept under. */
export function useData<T>(load: () => Promise<T>, deps: unknown[] = [], keep?: string): { data: T | null; error: Error | null; reload: () => void; set: (v: T) => void } {
  const [data, setData] = useState<T | null>(() => (keep ? kept.get(keep) as T | undefined : undefined) ?? null)
  const [error, setError] = useState<Error | null>(null)
  const [n, setN] = useState(0)
  const all = useSyncExternalStore(f => { waiting.add(f); return () => { waiting.delete(f) } }, () => round)
  useEffect(() => {
    let live = true
    const mine = kept
    load().then(d => { if (keep) mine.set(keep, d); if (live) { setData(d); setError(null) } }, e => { if (live) setError(e) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n, all])
  return { data, error, reload: () => setN(x => x + 1), set: setData }
}
