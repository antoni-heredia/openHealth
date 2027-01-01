// The phone app's way to a server: its address and a one-time code from the web (You → Phone app). Passkeys belong
// to the server's own address, so the app pairs instead of signing in (docs/SELF_HOSTING.md). What the phone kept
// on its own (standalone mode) joins the account first (lib/sync.ts), then the phone works with the server.

import { useState } from 'react'
import { accountApi, ApiError, forgetCache, fromServer, lastAnswer, local, localApi, replica, serverApi, whileMoving, type User } from '../api.ts'
import { t } from '../i18n.ts'
import { Icon } from '../components/icons.tsx'
import { LangPicker } from '../components/LangPicker.tsx'
import { mode, normaliseServer, readPairingQr, scanQr, server, setMode, setPairing, token } from '../lib/native.ts'
import { joinAccount, type CopyProgress } from '../lib/sync.ts'
import { sendAgainFrom } from '../lib/healthSent.ts'

/** What the phone kept on its own joins the account; then the phone is the server's. */
export const moveToServer = (user: User, onProgress: (p: CopyProgress) => void) => whileMoving(async () => {
  if (await local.hasData()) {
    try { await joinAccount({ api: localApi, local }, { api: accountApi, replica, userId: user.id }, onProgress) } catch (e) {
      if (mode() !== 'server') replica.close()
      throw e
    }
    // What the account was given elsewhere while the phone was on its own goes to Health Connect too
    const from = await lastAnswer().catch(() => null)
    if (from !== null) sendAgainFrom({ measurements: from, curves: from, sleeps: from })
  }
  await forgetCache()
  setMode('server')
})

export function Pair({ onUser, onBack }: { onUser: (u: User) => void; onBack?: () => void }) {
  const [url, setUrl] = useState(server() ?? '')
  const [code, setCode] = useState('')
  // How: a code from the web, a name and password, or a new account made here
  const [how, setHow] = useState<'code' | 'password' | 'create'>('code')
  const [handle, setHandle] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [invite, setInvite] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copying, setCopying] = useState<CopyProgress | null>(null)
  // Paired, but the copy to the server stopped half way: it carries on without a new code
  const [paired, setPaired] = useState<User | null>(null)

  async function finish(user: User) {
    setBusy(true); setError('')
    try {
      await moveToServer(user, setCopying)
      onUser(user)
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'old-server'
        ? t('The server is an older version, with no room for what your band measured. Update it and try again: nothing is lost.')
        : t('Could not copy everything to the server. Nothing is lost: try again.'))
    } finally { setBusy(false); setCopying(null) }
  }

  // The QR the web shows (You → Phone app): the server and the code, and it pairs at once
  async function scan() {
    setError('')
    const text = await scanQr()
    if (text === null) return
    const q = readPairingQr(text)
    // The download QR (You → Phone app) is the other one on that page: say which to scan
    if (!q && /github\.com\/[^/]+\/openHealth\/releases/i.test(text)) { setError(t('That QR code downloads the app. To connect, tap Connect the phone app on the web and scan the code it shows.')); return }
    if (!q) { setError(t('That QR code is not from openHealth.')); return }
    setUrl(q.server); setCode(q.code); setHow('code')
    await pair({ server: q.server, code: q.code })
  }

  async function pair(scanned?: { server: string; code: string }) {
    setBusy(true); setError('')
    const base = normaliseServer(scanned?.server ?? url)
    const before = { server: server(), token: token() }
    try {
      setPairing(base, '')
      const r = how === 'code'
        ? await serverApi.pairRedeem((scanned?.code ?? code).replace(/\s/g, ''), navigator.userAgent.match(/Android[^;)]*;\s*([^;)]+)/)?.[1]?.trim() || 'Android')
        : how === 'password' ? await serverApi.deviceLogin(handle.trim(), password)
        : await serverApi.deviceRegister(handle.trim(), name.trim() || handle.trim(), invite.trim(), password)
      setPairing(base, r.token)
      setPaired(r.user)
      await finish(r.user)
    } catch (e) {
      setPairing(before.server ?? '', before.token ?? '')
      setBusy(false)
      // Whatever is in front of the server while it is down answers too: that is not its answer
      const answered = fromServer(e) || (e instanceof ApiError && [404, 405].includes(e.status))
      setError(e instanceof ApiError && answered
        ? (how !== 'code'
          ? (e.status === 404 ? t('This server does not allow passwords.')
            : e.status === 401 ? t('Wrong name or password.')
            : e.status === 403 ? t('A valid invite code is required.')
            : e.status === 409 ? t('That name is taken.')
            : e.status === 429 ? t('Too many tries. Wait a little.')
            : e.status === 400 ? t('Use 2 to 30 letters, digits, dots, dashes or underscores for the name, and a password of 10 or more that is not a common one.')
            : t('The server did not take it ({status}).', { status: e.status }))
          : e.status === 401 ? t('Wrong or expired code: ask for another one on the web (You → Phone app).') : t('The server did not take the code ({status}).', { status: e.status }))
        : t('The server cannot be reached. Is the address right?'))
    }
  }

  return (
    <div className="signin appear">
      {onBack && <button className="icon-btn plain" onClick={onBack} aria-label={t('Back')} style={{ alignSelf: 'flex-start' }}><Icon.back /></button>}
      <img className="logo" src="icon.svg" alt="" />
      <h1>openHealth</h1>
      <p className="muted" style={{ margin: 0 }}>{how === 'code' ? t('On the web: You → Phone app → Connect. Scan the QR code it shows, or type the server’s address and the code.') : t('Type the server’s address and your name and password. Add a passkey later on the web (You → Ways to sign in).')}</p>
      {paired ? (
        <button className="btn" disabled={busy} onClick={() => finish(paired)}>
          <Icon.server />{copying ? t('Copying to the server: {done} of {total}…', { done: copying.done, total: copying.total }) : busy ? t('Connecting…') : t('Try again')}
        </button>
      ) : (
        <form className="stack" onSubmit={e => { e.preventDefault(); pair() }}>
          <button type="button" className="btn" disabled={busy} onClick={scan}><Icon.qr />{t('Scan the QR code')}</button>
          <label className="field"><span>{t('Server')}</span>
            <input className="input" value={url} onChange={e => setUrl(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" placeholder="health.example.org" required />
          </label>
          {how === 'code' ? (
            <label className="field"><span>{t('Code')}</span>
              <input className="input num" value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9 ]/g, ''))} autoCapitalize="characters" autoCorrect="off" maxLength={9} required />
            </label>
          ) : (
            <>
              <label className="field"><span>{t('User name')}</span>
                <input className="input" value={handle} onChange={e => setHandle(e.target.value)} autoCapitalize="none" autoCorrect="off" autoComplete="username" required />
              </label>
              {how === 'create' && (
                <label className="field"><span>{t('Your name (optional)')}</span>
                  <input className="input" value={name} onChange={e => setName(e.target.value)} autoComplete="name" />
                </label>
              )}
              <label className="field"><span>{t('Password')}</span>
                <input className="input" type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete={how === 'create' ? 'new-password' : 'current-password'} minLength={how === 'create' ? 10 : 1} required />
              </label>
              {how === 'create' && (
                <label className="field"><span>{t('Invite code')}</span>
                  <input className="input num" value={invite} onChange={e => setInvite(e.target.value.toUpperCase())} autoCapitalize="characters" autoCorrect="off" />
                </label>
              )}
            </>
          )}
          <button className="btn" disabled={busy || !url.trim() || (how === 'code' ? code.replace(/\s/g, '').length !== 8 : !handle.trim() || (how === 'create' ? password.length < 10 : !password))}>
            <Icon.key />{busy ? t('Connecting…') : how === 'create' ? t('Create the account') : t('Connect')}
          </button>
          <div style={{ display: 'flex', gap: 16, justifyContent: 'center', flexWrap: 'wrap' }}>
            {how !== 'code' && <button type="button" className="linklike" onClick={() => setHow('code')}>{t('Use a code from the web')}</button>}
            {how !== 'password' && <button type="button" className="linklike" onClick={() => setHow('password')}>{t('Sign in with a password')}</button>}
            {how !== 'create' && <button type="button" className="linklike" onClick={() => setHow('create')}>{t('Create an account here')}</button>}
          </div>
        </form>
      )}
      {error && <div className="error" role="alert">{error}</div>}
      {!onBack && <div style={{ marginTop: 24 }}><LangPicker /></div>}
    </div>
  )
}

/** The first launch: on this phone only, or with a server. */
export function Welcome({ onLocal, onUser }: { onLocal: () => void; onUser: (u: User) => void }) {
  const [connect, setConnect] = useState(false)
  if (connect) return <Pair onUser={onUser} onBack={() => setConnect(false)} />
  return (
    <div className="signin appear">
      <img className="logo" src="icon.svg" alt="" />
      <h1>openHealth</h1>
      <p className="muted" style={{ margin: 0 }}>{t('Everything stays on this phone. Connect a server whenever you like and it all goes there.')}</p>
      <div className="stack" style={{ marginTop: 8 }}>
        <button className="btn" onClick={() => { setMode('local'); onLocal() }}><Icon.health />{t('Start on this phone')}</button>
        <button className="btn secondary" onClick={() => setConnect(true)}><Icon.server />{t('Connect to my server')}</button>
      </div>
      <div style={{ marginTop: 24 }}><LangPicker /></div>
    </div>
  )
}
