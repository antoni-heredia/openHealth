// A password asked for in a small sheet, from anywhere: `askPassword()` resolves with what was typed, or null when
// cancelled. For the current password as a proof (lib/proof.ts) and for a new one (twice, so a typo does not lock
// anyone out).

import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { t } from '../i18n.ts'
import { Icon } from './icons.tsx'

function Sheet({ title, hint, again, done }: { title: string; hint?: string; again: boolean; done: (v: string | null) => void }) {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const mismatch = again && b.length > 0 && a !== b
  return (
    <div className="sheet-back" onClick={() => done(null)}>
      <form className="sheet appear" onClick={e => e.stopPropagation()} role="dialog" aria-label={title}
        onSubmit={e => { e.preventDefault(); if (a && (!again || a === b)) done(a) }}>
        <div className="stack">
          <h3 style={{ margin: 0 }}>{title}</h3>
          {hint && <div className="small muted">{hint}</div>}
          <input className="input" type="password" value={a} onChange={e => setA(e.target.value)} autoFocus required
            autoComplete={again ? 'new-password' : 'current-password'} aria-label={title} />
          {again && (
            <input className="input" type="password" value={b} onChange={e => setB(e.target.value)} required autoComplete="new-password" aria-label={t('Repeat it')} placeholder={t('Repeat it')} />
          )}
          {mismatch && <div className="error" role="alert">{t('They are not the same.')}</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn secondary" onClick={() => done(null)}>{t('Cancel')}</button>
            <button className="btn" disabled={!a || (again && a !== b)}><Icon.check />{t('Continue')}</button>
          </div>
        </div>
      </form>
    </div>
  )
}

export function askPassword(o: { title: string; hint?: string; again?: boolean }): Promise<string | null> {
  return new Promise(resolve => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (v: string | null) => { root.unmount(); host.remove(); resolve(v) }
    root.render(<Sheet title={o.title} hint={o.hint} again={!!o.again} done={done} />)
  })
}
