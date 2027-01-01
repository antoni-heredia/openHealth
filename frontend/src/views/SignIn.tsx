// Sign in with a passkey, or create an account (the first one is the admin; later ones need an
// invite when the instance is invite-only).

import { useEffect, useState } from 'react'
import { startAuthentication, startRegistration } from '@simplewebauthn/browser'
import { api, ApiError, noServer, type User } from '../api.ts'
import { t } from '../i18n.ts'
import { Icon } from '../components/icons.tsx'
import { Segmented } from '../components/ui.tsx'
import { needsServer } from '../components/SyncBar.tsx'
import { SIGNIN_ERRORS } from '../lib/errors.ts'
import { LangPicker } from '../components/LangPicker.tsx'
import { APK_URL } from '../lib/update.ts'

const message = (e: unknown) => {
  if (noServer(e)) return needsServer()
  if (e instanceof ApiError) {
    return t(SIGNIN_ERRORS[e.code] ?? 'Something went wrong. Try again.')
  }
  if (e instanceof Error && e.name === 'NotAllowedError') return t('Cancelled.')
  return t('Something went wrong. Try again.')
}

export function SignIn({ onUser }: { onUser: (u: User) => void }) {
  const [mode, setMode] = useState<'in' | 'up' | 'lost'>('in')
  const [code, setCode] = useState('')
  // Password sign-in, when the server has it on (PASSWORD_LOGIN): next to the passkey, never instead of it
  const [passwordLogin, setPasswordLogin] = useState(false)
  const [withPassword, setWithPassword] = useState(false)
  const [password, setPassword] = useState('')
  const [inviteOnly, setInviteOnly] = useState(false)
  const [handle, setHandle] = useState('')
  const [name, setName] = useState('')
  const [invite, setInvite] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api.config().then(c => { setInviteOnly(c.inviteOnly); setPasswordLogin(!!c.passwordLogin); if (!c.inviteOnly) setMode('up') }).catch(() => {})
  }, [])

  async function signIn() {
    setBusy(true); setError('')
    try {
      const { cid, options } = await api.loginOptions()
      const credential = await startAuthentication({ optionsJSON: options })
      onUser((await api.loginVerify(cid, credential)).user)
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  async function signInWithPassword() {
    setBusy(true); setError('')
    try { onUser((await api.loginPassword(handle.trim(), password)).user) } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  async function signUpWithPassword() {
    setBusy(true); setError('')
    try { onUser((await api.registerPassword(handle.trim(), name.trim(), invite.trim(), password)).user) } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  async function recoverWithPassword() {
    setBusy(true); setError('')
    try { onUser((await api.recoverPassword(handle.trim(), code, password)).user) } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  const pwField = (autoComplete: 'current-password' | 'new-password') => (
    <label className="field"><span>{t('Password')}</span>
      <input className="input" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete={autoComplete} required minLength={autoComplete === 'new-password' ? 10 : 1} />
    </label>
  )
  const switchMethod = (on: boolean) => { setWithPassword(on); setPassword(''); setError('') }
  const methodLink = (to: boolean) => passwordLogin && (
    <button type="button" className="linklike" onClick={() => switchMethod(to)}>{to ? t('Use a password instead') : t('Use a passkey instead')}</button>
  )

  async function signUp() {
    setBusy(true); setError('')
    try {
      const { cid, options } = await api.registerOptions(handle.trim(), name.trim(), invite.trim())
      const credential = await startRegistration({ optionsJSON: options })
      onUser((await api.registerVerify(cid, credential)).user)
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  // Lost every passkey: a recovery code from an admin (or from the server) makes a new one and signs in
  async function recover() {
    setBusy(true); setError('')
    try {
      const { cid, options } = await api.recoverOptions(handle.trim(), code)
      const credential = await startRegistration({ optionsJSON: options })
      onUser((await api.recoverVerify(cid, credential)).user)
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  return (
    <div className="signin appear">
      <img className="logo" src="icon.svg" alt="" />
      <h1>openHealth</h1>
      <p className="muted" style={{ margin: 0 }}>{t('Your health, on your own server.')}</p>
      {mode !== 'lost' && <Segmented value={mode} onChange={v => { setMode(v); switchMethod(false) }}
        options={[{ value: 'in', label: t('Sign in') }, { value: 'up', label: t('Create account') }]} />}
      {mode === 'lost' ? (
        <form className="stack" onSubmit={e => { e.preventDefault(); withPassword ? recoverWithPassword() : recover() }}>
          <p className="small muted" style={{ margin: 0 }}>{t('Ask an admin for a recovery code (or make it on the server), then make a new passkey with it.')}</p>
          <label className="field"><span>{t('User name')}</span>
            <input className="input" value={handle} onChange={e => setHandle(e.target.value)} autoComplete="username" autoCapitalize="none" required />
          </label>
          <label className="field"><span>{t('Recovery code')}</span>
            <input className="input num" value={code} onChange={e => setCode(e.target.value.toUpperCase())} autoCapitalize="characters" autoCorrect="off" required />
          </label>
          {withPassword && pwField('new-password')}
          <button className="btn" disabled={busy || handle.trim().length < 2 || code.replace(/[^A-Za-z0-9]/g, '').length < 12 || (withPassword && password.length < 10)}>
            <Icon.key />{withPassword ? t('Set a new password') : t('Make a new passkey')}
          </button>
          {methodLink(!withPassword)}
          <button type="button" className="btn secondary" onClick={() => { setMode('in'); switchMethod(false) }}>{t('Back')}</button>
        </form>
      ) : mode === 'in' ? (
        withPassword ? (
          <form className="stack" onSubmit={e => { e.preventDefault(); signInWithPassword() }}>
            <label className="field"><span>{t('User name')}</span>
              <input className="input" value={handle} onChange={e => setHandle(e.target.value)} autoComplete="username" autoCapitalize="none" required />
            </label>
            {pwField('current-password')}
            <button className="btn" disabled={busy || !handle.trim() || !password}><Icon.key />{t('Sign in with a password')}</button>
            {methodLink(false)}
            <button type="button" className="linklike" onClick={() => { setMode('lost'); setError('') }}>{t('Lost access?')}</button>
          </form>
        ) : (
          <>
            <button className="btn" onClick={signIn} disabled={busy}><Icon.key />{t('Sign in with a passkey')}</button>
            {methodLink(true)}
            <button className="linklike" onClick={() => { setMode('lost'); setError('') }}>{t('Lost access?')}</button>
          </>
        )
      ) : (
        <form className="stack" onSubmit={e => { e.preventDefault(); withPassword ? signUpWithPassword() : signUp() }}>
          <label className="field"><span>{t('User name')}</span>
            <input className="input" value={handle} onChange={e => setHandle(e.target.value)} autoComplete="username" autoCapitalize="none" required minLength={2} maxLength={30} />
          </label>
          <label className="field"><span>{t('Your name (optional)')}</span>
            <input className="input" value={name} onChange={e => setName(e.target.value)} autoComplete="name" maxLength={60} />
          </label>
          {inviteOnly && (
            <label className="field"><span>{t('Invite code')}</span>
              <input className="input" value={invite} onChange={e => setInvite(e.target.value.toUpperCase())} autoCapitalize="characters" required />
            </label>
          )}
          {withPassword && pwField('new-password')}
          <button className="btn" disabled={busy || handle.trim().length < 2 || (withPassword && password.length < 10)}>
            <Icon.key />{withPassword ? t('Create with a password') : t('Create with a passkey')}
          </button>
          {methodLink(!withPassword)}
          {!withPassword && <p className="small muted" style={{ margin: 0 }}>{t('A passkey is your phone or computer unlocking with your face, fingerprint or PIN. No password to remember.')}</p>}
        </form>
      )}
      {error && <div className="error" role="alert">{error}</div>}
      <div style={{ marginTop: 24 }}><LangPicker /></div>
      <a className="linklike small" style={{ marginTop: 8 }} href={APK_URL}><Icon.download />{t('Android app')}</a>
    </div>
  )
}
