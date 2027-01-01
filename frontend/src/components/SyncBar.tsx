// How things stand with the server, as openGym's bar: a line on top of every screen while the app works without it, and
// the words You → Server says it with. Everything done meanwhile is kept on the device (lib/replica.ts).

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { noServer, replica } from '../api.ts'
import { t, tn } from '../i18n.ts'
import { isNative } from '../lib/native.ts'
import type { SyncStatus } from '../lib/replica.ts'
import { Icon } from './icons.tsx'
import { Card } from './ui.tsx'

export const useSyncStatus = () => useSyncExternalStore(replica.onStatus, replica.status)

/** In a few words, for You → Server. */
export function syncLine(s: SyncStatus): string {
  if (s.state === 'refused') return isNative ? t('The server does not accept this phone') : t('Your session ended')
  if (s.state === 'error') return t('Server error (HTTP {n})', { n: s.http ?? 0 })
  const waits = s.waiting ? tn(s.waiting, '{n} change to send', '{n} changes to send') : ''
  if (s.state === 'offline') return [t('The server cannot be reached'), waits].filter(Boolean).join(' · ')
  return waits || t('Up to date')
}

function sentence(s: SyncStatus): string {
  if (s.state === 'refused') return isNative ? t('Your server no longer accepts this phone. Everything is kept here.') : t('Your session ended. Everything is kept in this browser.')
  if (s.state === 'error') return t('Your server answered with an error (HTTP {n}). Everything is kept here.', { n: s.http ?? 0 })
  if (s.state === 'waiting') return t('Not sent to the server yet. Tap to try again.')
  return s.waiting ? t('No connection with the server. Your changes are kept here and go up when it is back.') : t('No connection with the server. This is the copy kept here.')
}

/** A change that takes longer than this to go up is worth a word. */
const PATIENCE_MS = 5000

export function SyncBar({ onSignIn }: { onSignIn: () => void }) {
  const s = useSyncStatus()
  const box = useRef<HTMLDivElement>(null)
  const [late, setLate] = useState(false)
  useEffect(() => {
    setLate(false)
    if (s.state !== 'waiting') return
    const id = setTimeout(() => setLate(true), PATIENCE_MS)
    return () => clearTimeout(id)
  }, [s.state])
  const show = s.state === 'offline' || s.state === 'error' || s.state === 'refused' || late

  // The title bar of each screen sticks below it (styles.css)
  useLayoutEffect(() => {
    const el = box.current
    if (!show || !el) return
    const root = document.documentElement
    const fit = new ResizeObserver(() => root.style.setProperty('--sync-h', el.offsetHeight + 'px'))
    fit.observe(el)
    return () => { fit.disconnect(); root.style.removeProperty('--sync-h') }
  }, [show])

  if (!show) return null
  const refused = s.state === 'refused'
  return (
    <div className={'sync-bar' + (refused || s.state === 'error' ? ' bad' : '')} ref={box} role="status">
      <button onClick={() => { if (refused) onSignIn(); else replica.retry().catch(() => {}) }}>
        <Icon.server />
        <span>{sentence(s)}</span>
        <b>{!refused ? t('Try again') : isNative ? t('Connect again') : t('Sign in')}</b>
      </button>
    </div>
  )
}

/** What only the server can do, said where it is asked for while it cannot be reached. */
export const needsServer = () => t('This needs your server, and it cannot be reached now.')
/** What failed, in words: that there is no server, or [else_]. */
export const orNeedsServer = (e: unknown, else_: string) => (noServer(e) ? needsServer() : else_)
/** In the place of what could not be asked for. */
export function NeedsServer({ error }: { error: unknown }) {
  return <Card><div className="small muted" role="status">{orNeedsServer(error, t('Something went wrong. Try again.'))}</div></Card>
}
