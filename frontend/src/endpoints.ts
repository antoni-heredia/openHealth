// What the api offers, typed. Errors come back as ApiError with the server's code. The phone's standalone mode will
// answer the same routes (ROADMAP.md, v0.2).

import type { Proof } from './lib/proof.ts'
import type { Measurement, MeasurementInput, MeasurementType, Value } from '../../core/measurements.ts'
import type { Summary } from '../../core/summary.ts'
import type { ProfileFields } from '../../core/profile.ts'
import type { ActivitySummary, DailyActivity, Session, SessionInput, Sport } from '../../core/sessions.ts'
import type { DayEnergy } from '../../core/energy.ts'
import type { LabReport, LabResult } from '../../core/labs.ts'
import type { EcgSource, EcgSummary } from '../../core/ecg.ts'
import type { Curve, CurveInput } from '../../core/curves.ts'
import type { Night, OwnTimes, ShownSleep, Sleep, SleepInput } from '../../core/sleep.ts'
import type { Vitals } from '../../core/vitals.ts'

export type { Measurement, MeasurementInput, MeasurementType, Summary, ActivitySummary, DailyActivity, Session, SessionInput, Sport, LabReport, LabResult, EcgSummary, Curve, CurveInput, Night, OwnTimes, ShownSleep, Sleep, SleepInput, Vitals }

/** An ECG strip as the api answers it (api/ecg.js): with its samples (base64 int16) only when asked for one. */
export interface EcgStrip {
  id: string; start: number; durationMs: number; hz: number; unitUv: number; lead: string; source: EcgSource; device: string | null
  note: string; leadOff: number; summary: EcgSummary; createdAt: number; updatedAt: number; samples?: string
}
export interface EcgInput { id?: string; start: number; hz: number; unitUv: number; lead?: string; source: EcgSource; device?: string | null; note?: string; leadOff?: number; samples: string }

export interface User { id: string; handle: string; displayName: string; role: 'admin' | 'member'; owner?: boolean }

export interface AdminUser {
  id: string; handle: string; displayName: string; role: 'admin' | 'member'; passkeys: number; hasPassword: boolean
  createdAt: number; disabled: boolean; owner: boolean
}

export interface AdminUserDetail {
  user: AdminUser; devices: number; lastSeenAt: number | null; recoveryUntil: number | null; invitedBy: string | null; storageBytes: number
}

export interface AuditEntry { id: number; at: number; action: string; detail: string | null; ip: string | null; user: string | null }

export type Profile = ProfileFields & { age: number | null }

export interface Link { app: 'opengym' | 'openrunning' | 'openslope' | 'opennutrition'; url: string; createdAt: number; lastSyncAt: number | null; lastError: string | null }

export class ApiError extends Error {
  status: number
  code: string
  field?: string
  constructor(status: number, code: string, message: string, field?: string) {
    super(message)
    this.status = status
    this.code = code
    this.field = field
  }
}

/** There was no answer at all: no network, the server off, or too long a wait. */
export class NoAnswer extends Error {}

/** The server itself said no: not a proxy's page while it is down, nor a failure of its own. */
export const fromServer = (e: unknown): e is ApiError => e instanceof ApiError && e.status < 500 && e.code !== 'bad-response'

/** The server was not there to answer: what only it can do waits for it (components/SyncBar.tsx NeedsServer). */
export const noServer = (e: unknown) => e instanceof NoAnswer || (e instanceof ApiError && !fromServer(e))

/** One request: method, path (with its query) and body → the answer's JSON, or an ApiError. */
export type Call = <T>(method: string, path: string, body?: unknown) => Promise<T>

export function makeApi(call: Call) {
  return {
    config: () => call<{ inviteOnly: boolean; passwordLogin?: boolean }>('GET', '/api/config'),
    me: () => call<{ user: User }>('GET', '/api/me'),
    registerOptions: (handle: string, displayName: string, invite: string) =>
      call<{ cid: string; options: any }>('POST', '/api/register/options', { handle, displayName, invite }),
    registerVerify: (cid: string, credential: unknown) => call<{ user: User }>('POST', '/api/register/verify', { cid, credential }),
    loginOptions: () => call<{ cid: string; options: any }>('POST', '/api/login/options'),
    loginVerify: (cid: string, credential: unknown) => call<{ user: User }>('POST', '/api/login/verify', { cid, credential }),
    logout: () => call('POST', '/api/logout'),
    logoutAll: () => call('POST', '/api/logout/all'),
    adminUsers: () => call<{ users: AdminUser[] }>('GET', '/api/admin/users'),
    adminUser: (id: string) => call<AdminUserDetail>('GET', `/api/admin/users/${encodeURIComponent(id)}`),
    disableUser: (id: string) => call('POST', `/api/admin/users/${encodeURIComponent(id)}/disable`),
    enableUser: (id: string) => call('POST', `/api/admin/users/${encodeURIComponent(id)}/enable`),
    setRole: (id: string, role: 'admin' | 'member') => call('PUT', `/api/admin/users/${encodeURIComponent(id)}/role`, { role }),
    deleteUser: (id: string, confirm: string) => call('DELETE', `/api/admin/users/${encodeURIComponent(id)}`, { confirm }),
    transferOwner: (id: string) => call('POST', '/api/admin/owner', { id }),
    auditLog: (before?: number) => call<{ entries: AuditEntry[]; more: boolean }>('GET', `/api/admin/audit?limit=30${before ? `&before=${before}` : ''}`),
    clearAudit: (olderThanDays: number) => call<{ removed: number }>('POST', '/api/admin/audit/clear', { olderThanDays }),
    recoveryCode: (userId: string) => call<{ code: string; expiresAt: number }>('POST', `/api/admin/users/${encodeURIComponent(userId)}/recovery`),
    recoverOptions: (handle: string, code: string) => call<{ cid: string; options: any }>('POST', '/api/recover/options', { handle, code }),
    loginPassword: (handle: string, password: string) => call<{ user: User }>('POST', '/api/login/password', { handle, password }),
    registerPassword: (handle: string, displayName: string, invite: string, password: string) =>
      call<{ user: User }>('POST', '/api/register/password', { handle, displayName, invite, password }),
    // The phone app: the same two, answered with a token to keep
    deviceLogin: (handle: string, password: string) => call<{ token: string; user: User }>('POST', '/api/login/password', { handle, password, device: true }),
    deviceRegister: (handle: string, displayName: string, invite: string, password: string) =>
      call<{ token: string; user: User }>('POST', '/api/register/password', { handle, displayName, invite, password, device: true }),
    setPassword: (password: string, proof?: Proof) => call<{ ok: boolean; user: User }>('PUT', '/api/account/password', { password, ...(proof ? { proof } : {}) }),
    removePassword: (proof?: Proof) => call<{ ok: boolean }>('DELETE', '/api/account/password', proof ? { proof } : {}),
    recoverPassword: (handle: string, code: string, password: string) => call<{ user: User }>('POST', '/api/recover/password', { handle, code, password }),
    recoverVerify: (cid: string, credential: unknown) => call<{ user: User }>('POST', '/api/recover/verify', { cid, credential }),
    proofOptions: () => call<{ cid: string | null; options: any | null; password: boolean }>('POST', '/api/proof/options'),
    pairCode: (proof?: Proof) => call<{ code: string; expiresAt: number }>('POST', '/api/pair/create', proof ? { proof } : {}),
    passkeys: () => call<{ passkeys: { id: string; name: string | null; createdAt: number; lastUsedAt: number | null }[]; password: { enabled: boolean; set: boolean } }>('GET', '/api/passkeys'),
    addPasskeyOptions: (proof?: Proof) => call<{ cid: string; options: any }>('POST', '/api/passkeys/options', proof ? { proof } : {}),
    addPasskeyVerify: (cid: string, credential: unknown) => call('POST', '/api/passkeys/verify', { cid, credential }),
    removePasskey: (id: string, proof?: Proof) => call('DELETE', `/api/passkeys/${encodeURIComponent(id)}`, proof ? { proof } : {}),
    invites: () => call<{ invites: { code: string; createdAt: number; expiresAt: number | null; usedAt: number | null; usedBy: string | null }[] }>('GET', '/api/admin/invites'),
    newInvite: () => call<{ code: string; expiresAt: number }>('POST', '/api/admin/invites'),
    dropInvite: (code: string) => call('DELETE', `/api/admin/invites/${encodeURIComponent(code)}`),
    profile: () => call<Profile>('GET', '/api/v1/profile'),
    saveProfile: (p: Partial<ProfileFields>) => call<Profile>('PUT', '/api/v1/profile', p),
    summary: () => call<Summary>('GET', '/api/v1/summary'),
    measurements: (q: { type?: MeasurementType; from?: number; to?: number; before?: number; limit?: number } = {}) => {
      const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))
      return call<{ measurements: Measurement[]; more: boolean }>('GET', `/api/v1/measurements${s.size ? '?' + s : ''}`)
    },
    addMeasurement: (m: MeasurementInput) => call<Measurement>('POST', '/api/v1/measurements', m),
    addMeasurements: (list: MeasurementInput[]) =>
      call<{ measurements: Measurement[]; created: number; existing: number }>('POST', '/api/v1/measurements', { measurements: list }),
    updateMeasurement: (id: string, p: { at?: number; value?: Value; note?: string }) => call<Measurement>('PATCH', `/api/v1/measurements/${encodeURIComponent(id)}`, p),
    deleteMeasurement: (id: string) => call('DELETE', `/api/v1/measurements/${encodeURIComponent(id)}`),
    deleteMeasurements: (what: { ids: string[] } | { type?: MeasurementType; from: number; to: number }) =>
      call<{ deleted: string[] }>('POST', '/api/v1/measurements/delete', what),
    restoreMeasurements: (ids: string[]) => call<{ restored: number }>('POST', '/api/v1/measurements/restore', { ids }),
    sessions: (q: { sport?: Sport; from?: number; to?: number; before?: number; limit?: number } = {}) => {
      const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))
      return call<{ sessions: Session[]; more: boolean }>('GET', `/api/v1/sessions${s.size ? '?' + s : ''}`)
    },
    session: (id: string) => call<Session>('GET', `/api/v1/sessions/${encodeURIComponent(id)}`),
    addSessions: (list: SessionInput[], prune?: { source: 'healthconnect'; from: number; to: number }) =>
      call<{ sessions: Session[]; created: number; existing: number; pruned: number }>('POST', '/api/v1/sessions', { sessions: list, ...(prune ? { prune } : {}) }),
    deleteSessions: (ids: string[]) => call<{ deleted: string[] }>('POST', '/api/v1/sessions/delete', { ids }),
    restoreSessions: (ids: string[]) => call<{ restored: number }>('POST', '/api/v1/sessions/restore', { ids }),
    daily: (from?: string, to?: string) => {
      const s = new URLSearchParams([...(from ? [['from', from]] : []), ...(to ? [['to', to]] : [])])
      return call<{ days: DailyActivity[] }>('GET', `/api/v1/daily${s.size ? '?' + s : ''}`)
    },
    /** Each day with its energy: Health Connect's total, or the estimate (core/energy.ts). */
    energy: (tz: string, from?: string, to?: string) => {
      const s = new URLSearchParams([['tz', tz], ...(from ? [['from', from]] : []), ...(to ? [['to', to]] : [])])
      return call<{ days: DayEnergy[] }>('GET', `/api/v1/daily?${s}`)
    },
    saveDaily: (days: DailyActivity[]) => call<{ saved: number }>('PUT', '/api/v1/daily', { days }),
    activity: (tz: string) => call<ActivitySummary>('GET', `/api/v1/activity?tz=${encodeURIComponent(tz)}`),
    labs: () => call<{ reports: LabReport[] }>('GET', '/api/v1/labs'),
    lab: (id: string) => call<LabReport>('GET', `/api/v1/labs/${encodeURIComponent(id)}`),
    /** A lab's PDF, as base64, read into a draft to check (nothing saved). */
    readLabPdf: (pdf: string) => call<{ date: string | null; results: LabResult[] }>('POST', '/api/v1/labs/read', { pdf }),
    addLab: (r: { id?: string; date: string; title?: string; note?: string; source: 'pdf' | 'manual'; results: LabResult[] }) => call<LabReport>('POST', '/api/v1/labs', r),
    saveLab: (id: string, r: { date: string; title?: string; note?: string; results: LabResult[] }) => call<LabReport>('PUT', `/api/v1/labs/${encodeURIComponent(id)}`, r),
    deleteLabs: (ids: string[]) => call<{ deleted: string[] }>('POST', '/api/v1/labs/delete', { ids }),
    restoreLabs: (ids: string[]) => call<{ restored: number }>('POST', '/api/v1/labs/restore', { ids }),
    ecgStrips: () => call<{ strips: EcgStrip[] }>('GET', '/api/v1/ecg?limit=1000'),
    ecgStrip: (id: string) => call<EcgStrip & { samples: string }>('GET', `/api/v1/ecg/${encodeURIComponent(id)}`),
    addEcg: (e: EcgInput) => call<EcgStrip>('POST', '/api/v1/ecg', e),
    noteEcg: (id: string, note: string) => call<EcgStrip>('PATCH', `/api/v1/ecg/${encodeURIComponent(id)}`, { note }),
    deleteEcg: (ids: string[]) => call<{ deleted: string[] }>('POST', '/api/v1/ecg/delete', { ids }),
    restoreEcg: (ids: string[]) => call<{ restored: number }>('POST', '/api/v1/ecg/restore', { ids }),
    /** What a band measures: its curves by day (points: false, only their numbers), its nights, the latest of each. */
    curves: (q: { metric?: string; from?: string; to?: string; points?: boolean; all?: boolean } = {}) => {
      const s = new URLSearchParams([...(q.metric ? [['metric', q.metric]] : []), ...(q.from ? [['from', q.from]] : []), ...(q.to ? [['to', q.to]] : []),
        ...(q.points === false ? [['points', '0']] : []), ...(q.all ? [['all', '1']] : [])])
      return call<{ curves: Curve[] }>('GET', `/api/v1/curves${s.size ? '?' + s : ''}`)
    },
    saveCurves: (curves: CurveInput[]) => call<{ changed: number }>('PUT', '/api/v1/curves', { curves }),
    nights: (from?: string, to?: string) => {
      const s = new URLSearchParams([...(from ? [['from', from]] : []), ...(to ? [['to', to]] : [])])
      return call<{ nights: Night[] }>('GET', `/api/v1/sleeps${s.size ? '?' + s : ''}`)
    },
    /** Every sleep of every device, to copy them. */
    allSleeps: () => call<{ sleeps: Sleep[] }>('GET', '/api/v1/sleeps?all=1'),
    addSleeps: (sleeps: SleepInput[]) => call<{ created: number; updated: number; existing: number; ids?: (string | null)[] }>('POST', '/api/v1/sleeps', { sleeps }),
    deleteSleeps: (ids: string[]) => call<{ deleted: string[] }>('POST', '/api/v1/sleeps/delete', { ids }),
    restoreSleeps: (ids: string[]) => call<{ restored: number }>('POST', '/api/v1/sleeps/restore', { ids }),
    setSleepTimes: (ids: string[], own: OwnTimes | null) => call<{ changed: number }>('POST', '/api/v1/sleeps/times', { ids, own }),
    vitals: () => call<Vitals>('GET', '/api/v1/vitals'),
    deleteBandData: (device: string) => call<{ curves: number; sleeps: number }>('POST', '/api/v1/bands/delete', { device }),
    importZepp: (csv: string, tz: string) => call<{ found: number; created: number; merged: number; skipped: number }>('POST', '/api/v1/import/zepp', { csv, tz }),
    links: () => call<{ links: Link[] }>('GET', '/api/v1/links'),
    linkOpenGym: (url: string, token: string, tz: string) =>
      call<{ link: Link; found?: number; created?: number; error?: string }>('PUT', '/api/v1/links/opengym', { url, token, tz }),
    syncOpenGym: (tz: string) => call<{ found: number; created: number }>('POST', '/api/v1/links/opengym/sync', { tz }),
    unlinkOpenGym: () => call('DELETE', '/api/v1/links/opengym'),
    pairRedeem: (code: string, device: string) => call<{ token: string; user: User }>('POST', '/api/pair/redeem', { code, device }),
  }
}

export type Api = ReturnType<typeof makeApi>
