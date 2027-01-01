// The admin's side of You: the people on the instance (open one to lock, unlock, appoint, hand over, delete or give a
// recovery code) and the activity log. Three levels: member, admin, and the owner (who made the instance); admins look
// after members, only the owner touches another admin (api/admin.js says the same).

import { useEffect, useState } from 'react'
import { api, ApiError } from '../api.ts'
import { NeedsServer, orNeedsServer } from '../components/SyncBar.tsx'
import type { AdminUser, AdminUserDetail, AuditEntry } from '../endpoints.ts'
import { useSession } from '../context.ts'
import { t, tn } from '../i18n.ts'
import { Icon } from '../components/icons.tsx'
import { Group, Row, Sheet, useData, useToast } from '../components/ui.tsx'
import { clock } from '../../../core/format.ts'

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : '—')
const megabytes = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} kB` : `${(n / 1_000_000).toFixed(1)} MB`)

const REFUSED: Record<string, string> = {
  self: 'You cannot do that to yourself.',
  owner: 'The owner cannot be touched: hand the instance over first.',
  'owner-only': 'Only the owner can do that to an admin.',
  'last-admin': 'The last admin cannot be deleted.',
  disabled: 'Unlock the account first.',
  'not-admin': 'Make them an admin first.',
}
const refusal = (e: unknown) => (e instanceof ApiError && e.code && REFUSED[e.code] ? t(REFUSED[e.code]) : orNeedsServer(e, t('That did not work. Try again.')))

/** One person: what is known about them and what can be done, as far as the viewer is allowed. */
function PersonSheet({ id, onClose, onChanged, onRecovery }: {
  id: string; onClose: () => void; onChanged: () => void; onRecovery: (u: AdminUser) => void
}) {
  const { user: me } = useSession()
  const [d, setD] = useState<AdminUserDetail | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => api.adminUser(id).then(setD, e => setError(refusal(e)))
  useEffect(() => { load() }, [id])
  const u = d?.user
  const mine = !!me.owner
  // As api/admin.js reach(): never yourself or the owner; another admin only by the owner
  const reachable = !!u && u.id !== me.id && !u.owner && (u.role !== 'admin' || mine)
  const run = async (f: () => Promise<unknown>, after?: 'close') => {
    setBusy(true); setError('')
    try { await f(); onChanged(); if (after === 'close') onClose(); else await load() } catch (e) { setError(refusal(e)) } finally { setBusy(false) }
  }
  const remove = () => {
    if (!u) return
    const typed = prompt(t('This deletes {name} with every reading, and cannot be undone. Type their user name to confirm.', { name: u.displayName || u.handle }))
    if (typed === null) return
    if (typed.trim() !== u.handle) { setError(t('That is not their user name.')); return }
    run(() => api.deleteUser(u.id, u.handle), 'close')
  }
  return (
    <Sheet label={u?.displayName ?? t('People')} onClose={onClose} className="share-sheet">
      {!u ? <div className="muted">{error || t('Loading') + '…'}</div> : (
        <>
          <div>
            <h3 style={{ margin: 0 }}>{u.displayName || u.handle}</h3>
            <div className="small muted">@{u.handle} · {u.owner ? t('Owner') : u.role === 'admin' ? t('Admin') : t('Member')}{u.disabled ? ` · ${t('Locked')}` : ''}</div>
          </div>
          <Group>
            <Row plain title={t('Last seen')} value={when(d.lastSeenAt)} />
            <Row plain title={t('Signed in on')} value={tn(d.devices, '{n} phone or app', '{n} phones or apps')} />
            <Row plain title={t('Ways in')} value={`${tn(u.passkeys, '{n} passkey', '{n} passkeys')}${u.hasPassword ? ` · ${t('Password')}` : ''}`} />
            <Row plain title={t('Tracks on disk')} value={megabytes(d.storageBytes)} />
            <Row plain title={t('Joined')} value={new Date(u.createdAt).toLocaleDateString()} />
            {d.invitedBy && <Row plain title={t('Invited by')} value={d.invitedBy} />}
            {d.recoveryUntil && <Row plain title={t('Recovery code until')} value={when(d.recoveryUntil)} />}
          </Group>
          {error && <div className="error" role="alert">{error}</div>}
          {reachable && (
            <Group>
              {(u.role !== 'admin' || mine) && !u.owner && <Row icon={<Icon.key />} title={t('Recovery code')} onClick={() => { onRecovery(u); onClose() }} />}
              <Row icon={<Icon.logout />} title={u.disabled ? t('Unlock the account') : t('Lock the account')} chevron={false}
                onClick={() => !busy && (u.disabled || confirm(t('Lock {name}? They are signed out everywhere and cannot come back until you unlock them.', { name: u.handle }))) && run(() => u.disabled ? api.enableUser(u.id) : api.disableUser(u.id))} />
              {mine && <Row icon={<Icon.user />} title={u.role === 'admin' ? t('Remove as admin') : t('Make admin')} chevron={false}
                onClick={() => !busy && run(() => api.setRole(u.id, u.role === 'admin' ? 'member' : 'admin'))} />}
              {mine && u.role === 'admin' && !u.disabled && <Row icon={<Icon.crown />} title={t('Hand the instance to them')} chevron={false}
                onClick={() => !busy && confirm(t('Make {name} the owner? You stay an admin.', { name: u.handle })) && run(async () => { await api.transferOwner(u.id); location.reload() })} />}
              <Row icon={<Icon.trash />} color="var(--red)" title={t('Delete the account')} chevron={false} onClick={() => !busy && remove()} />
            </Group>
          )}
          {!reachable && u.id !== me.id && <p className="small muted" style={{ margin: 0 }}>{u.owner ? t('The owner made this instance. Their way back is the server command (recover.js).') : t('Only the owner looks after another admin.')}</p>}
          <button className="btn secondary" onClick={onClose}>{t('Close')}</button>
        </>
      )}
    </Sheet>
  )
}

/** The admin: everyone with an account; open one for the details and what can be done. */
export function People() {
  const list = useData(() => api.adminUsers())
  const [open, setOpen] = useState<string | null>(null)
  const [made, setMade] = useState<{ handle: string; code: string; expiresAt: number } | null>(null)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!made) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [made])
  const make = async (u: { id: string; handle: string }) => {
    if (!confirm(t('Make a recovery code for {name}? They are signed out everywhere.', { name: u.handle }))) return
    try { setMade({ handle: u.handle, ...(await api.recoveryCode(u.id)) }); list.reload() } catch (e) { setMade(null); alert(refusal(e)) }
  }
  const left = made ? Math.max(0, Math.round((made.expiresAt - now) / 1000)) : 0
  if (list.error && !list.data) return <NeedsServer error={list.error} />
  return (
    <Group title={t('People')} foot={t('Open someone to lock them, make them an admin or delete them. Someone who lost every passkey enters a recovery code under Sign in → Lost access: it works once, for 24 hours.')}>
      {made && left > 0 && (
        <div style={{ padding: '18px 16px', textAlign: 'center' }}>
          <div className="small muted">{made.handle}</div>
          <div className="num" style={{ fontSize: 28, fontWeight: 700, letterSpacing: '.1em' }}>{made.code.slice(0, 4)}-{made.code.slice(4, 8)}-{made.code.slice(8)}</div>
          <div className="small muted" style={{ marginTop: 4 }}>{t('valid for {time}', { time: clock(left) })}</div>
        </div>
      )}
      {list.data?.users.map(u => (
        <Row key={u.id} icon={<Icon.user />} color={u.disabled ? 'var(--red)' : undefined} title={u.displayName || u.handle}
          sub={`@${u.handle} · ${u.owner ? t('Owner') : u.role === 'admin' ? t('Admin') : t('Member')}${u.disabled ? ` · ${t('Locked')}` : ''}`}
          onClick={() => setOpen(u.id)} />
      ))}
      {open && <PersonSheet id={open} onClose={() => setOpen(null)} onChanged={list.reload} onRecovery={make} />}
    </Group>
  )
}

/** Who did what, newest first. The owner can clear the old entries. */
export function ActivityLog() {
  const { user: me } = useSession()
  const [entries, setEntries] = useState<AuditEntry[]>([])
  const [more, setMore] = useState(false)
  const [shown, setShown] = useState(false)
  const [toast, say] = useToast()
  const [error, setError] = useState<unknown>(null)
  const load = async (before?: number) => {
    const r = await api.auditLog(before)
    setEntries(e => (before ? [...e, ...r.entries] : r.entries)); setMore(r.more); setError(null)
  }
  useEffect(() => { if (shown) load().catch(setError) }, [shown])
  if (!shown) return <Group><Row icon={<Icon.list />} title={t('Activity log')} onClick={() => setShown(true)} /></Group>
  if (error && !entries.length) return <NeedsServer error={error} />
  return (
    <Group title={t('Activity log')} foot={t('Sign-ins, recovery codes, locks, roles and deletions, with who and from where.')}>
      {entries.map(e => (
        <Row key={e.id} plain title={<span className="num" style={{ fontSize: 14 }}>{e.action}</span>}
          sub={`${new Date(e.at).toLocaleString()}${e.user ? ` · ${e.user}` : ''}${e.detail ? ` · ${e.detail}` : ''}${e.ip ? ` · ${e.ip}` : ''}`} />
      ))}
      {entries.length === 0 && <Row plain title={<span className="muted">{t('Nothing yet.')}</span>} />}
      {more && <Row icon={<Icon.down />} title={t('Older')} chevron={false} onClick={() => load(entries.at(-1)?.id).catch(e => say(refusal(e)))} />}
      {me.owner && <Row icon={<Icon.trash />} color="var(--red)" title={t('Delete entries older than a month')} chevron={false}
        onClick={async () => { if (!confirm(t('Delete the log entries older than 30 days?'))) return; try { const r = await api.clearAudit(30); say(tn(r.removed, '{n} entry deleted', '{n} entries deleted')); load().catch(() => {}) } catch (e) { say(refusal(e)) } }} />}
      {toast}
    </Group>
  )
}
