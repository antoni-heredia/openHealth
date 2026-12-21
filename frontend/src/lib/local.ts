// Standalone mode: the phone app without a server. It answers the api's own routes from the phone's storage
// (lib/kv.ts) with the server's checks and summary (core/), so every screen works the same. Connecting a server later
// moves everything there (lib/sync.ts).

import { ApiError, type Call, type User } from '../endpoints.ts'
import type { Kv } from './kv.ts'
import { router, type Params } from '../../../core/routes.ts'
import { BLANK_PROFILE, checkProfilePatch, COMPOSITION_FIELDS, profileView, type ProfileFields } from '../../../core/profile.ts'
import { withComposition } from '../../../core/composition.ts'
import type { WeightValue } from '../../../core/measurements.ts'
import { checkMeasurement, isType, TYPES, type Measurement } from '../../../core/measurements.ts'
import { summarise } from '../../../core/summary.ts'

/** Who uses a phone on its own: nobody to name. */
export const LOCAL_USER: User = { id: 'local', handle: '', displayName: '', role: 'member' }

/** A reading as the phone keeps it: the server's view plus its tombstone. */
type Stored = Measurement & { deletedAt: number | null }

type Handler = (p: Params, q: URLSearchParams, body: any) => Promise<unknown>

const fail = (status: number, code: string, message: string, field?: string) => new ApiError(status, code, message, field)
const notFound = () => fail(404, 'not-found', 'no such reading')
const DAY = 86400_000

export function createLocal(kv: Kv) {
  const fields = async (): Promise<ProfileFields> => ({ ...BLANK_PROFILE, ...(await kv.get<ProfileFields>('meta', 'profile')) })
  const view = ({ deletedAt: _, ...m }: Stored): Measurement => m
  const live = async () => (await kv.all<Stored>('measurements')).filter(m => !m.deletedAt)

  /** As api/measurements.js save(): the same id, or the same source and source id, is the same reading. */
  async function save(b: unknown, now: number, index?: number): Promise<[Stored, boolean]> {
    const r = checkMeasurement(b, now)
    if (!r.ok) throw fail(400, 'invalid', index === undefined ? r.problem : `measurement ${index}: ${r.problem}`, r.field)
    const m = r.m
    if (m.id) {
      const same = await kv.get<Stored>('measurements', m.id)
      if (same) return [same, false]
    }
    if (m.sourceRef) {
      const same = (await kv.all<Stored>('measurements')).find(x => x.source === m.source && x.sourceRef === m.sourceRef)
      if (same) return [same, false]
    }
    const s: Stored = { ...m, id: m.id ?? crypto.randomUUID(), createdAt: now, updatedAt: now, deletedAt: null }
    await kv.put('measurements', s.id, s)
    return [s, true]
  }

  const routes: Record<string, Handler> = {
    'GET /api/config': async () => ({ inviteOnly: false, passwordLogin: false, local: true }),
    'GET /api/me': async () => ({ user: LOCAL_USER }),
    'POST /api/logout': async () => undefined,

    'GET /api/v1/profile': async () => profileView(await fields()),
    'PUT /api/v1/profile': async (_p, _q, body) => {
      const r = checkProfilePatch(body ?? {})
      if (!r.ok) throw fail(400, 'invalid', r.problem, r.field)
      await kv.put('meta', 'profile', { ...(await fields()), ...r.patch, updatedAt: Date.now() })
      // As the server: weigh-ins with an impedance follow a new method or what its formulas need
      let recomputed = 0
      if (COMPOSITION_FIELDS.some(k => k in r.patch)) {
        const p = await fields()
        for (const m of await kv.all<Stored>('measurements')) {
          if (m.type !== 'weight' || (m.value as WeightValue).impedance === undefined) continue
          const value = withComposition(m.value as WeightValue, p, m.at)
          if (JSON.stringify(value) !== JSON.stringify(m.value)) { await kv.put('measurements', m.id, { ...m, value, updatedAt: Date.now() }); recomputed++ }
        }
      }
      return { ...profileView(await fields()), recomputed }
    },

    'GET /api/v1/measurements': async (_p, q) => {
      const type = q.get('type')
      if (type && !isType(type)) throw fail(400, 'invalid', `type must be one of ${TYPES.join(', ')}`)
      const n = (k: string) => (q.has(k) ? Number(q.get(k)) : null)
      const [from, to, before] = [n('from'), n('to'), n('before')]
      const limit = Math.min(1000, Math.max(1, n('limit') ?? 200))
      const list = (await live())
        .filter(m => (!type || m.type === type) && (from === null || m.at >= from) && (to === null || m.at <= to) && (before === null || m.at < before))
        .sort((a, b) => b.at - a.at)
      return { measurements: list.slice(0, limit).map(view), more: list.length > limit }
    },

    'POST /api/v1/measurements': async (_p, _q, body) => {
      const batch = Array.isArray(body?.measurements)
      const list: unknown[] = batch ? body.measurements : [body]
      if (!list.length || list.length > 500) throw fail(400, 'invalid', 'from 1 to 500 measurements')
      const now = Date.now()
      // Checked first, all of them, so a bad one saves nothing (as the server's transaction)
      list.forEach((b, i) => { const r = checkMeasurement(b, now); if (!r.ok) throw fail(400, 'invalid', batch ? `measurement ${i}: ${r.problem}` : r.problem, r.field) })
      const out: [Stored, boolean][] = []
      for (let i = 0; i < list.length; i++) out.push(await save(list[i], now, batch ? i : undefined))
      if (!batch) return view(out[0][0])
      const created = out.filter(([, c]) => c).length
      return { measurements: out.map(([m]) => view(m)), created, existing: out.length - created }
    },

    'GET /api/v1/measurements/:id': async ({ id }) => {
      const m = await kv.get<Stored>('measurements', id)
      if (!m || m.deletedAt) throw notFound()
      return view(m)
    },

    'PATCH /api/v1/measurements/:id': async ({ id }, _q, body) => {
      const m = await kv.get<Stored>('measurements', id)
      if (!m || m.deletedAt) throw notFound()
      const r = checkMeasurement({ type: m.type, at: body?.at ?? m.at, tz: body?.tz !== undefined ? body.tz : m.tz, value: body?.value ?? m.value, note: body?.note ?? m.note })
      if (!r.ok) throw fail(400, 'invalid', r.problem, r.field)
      const next: Stored = { ...m, at: r.m.at, tz: r.m.tz, value: r.m.value, note: r.m.note, updatedAt: Date.now() }
      await kv.put('measurements', id, next)
      return view(next)
    },

    'DELETE /api/v1/measurements/:id': async ({ id }) => {
      const m = await kv.get<Stored>('measurements', id)
      if (!m || m.deletedAt) throw notFound()
      await kv.put('measurements', id, { ...m, deletedAt: Date.now(), updatedAt: Date.now() })
    },

    'POST /api/v1/measurements/delete': async (_p, _q, body) => {
      const now = Date.now()
      let list: Stored[]
      if (Array.isArray(body?.ids)) {
        if (!body.ids.length || body.ids.length > 5000) throw fail(400, 'invalid', 'from 1 to 5000 ids')
        const ids = new Set<string>(body.ids)
        list = (await live()).filter(m => ids.has(m.id))
      } else {
        const { type = null, from, to } = body ?? {}
        if (type !== null && !isType(type)) throw fail(400, 'invalid', `type must be one of ${TYPES.join(', ')}`)
        if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) throw fail(400, 'invalid', 'from and to are epoch milliseconds, from before to')
        list = (await live()).filter(m => (type === null || m.type === type) && m.at >= from && m.at <= to)
      }
      for (const m of list) await kv.put('measurements', m.id, { ...m, deletedAt: now, updatedAt: now })
      return { deleted: list.map(m => m.id) }
    },

    'POST /api/v1/measurements/restore': async (_p, _q, body) => {
      if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 5000) throw fail(400, 'invalid', 'from 1 to 5000 ids')
      let restored = 0
      for (const id of body.ids) {
        const m = typeof id === 'string' ? await kv.get<Stored>('measurements', id) : undefined
        if (m?.deletedAt) { await kv.put('measurements', id, { ...m, deletedAt: null, updatedAt: Date.now() }); restored++ }
      }
      return { restored }
    },

    'GET /api/v1/summary': async () => {
      const now = Date.now()
      return summarise((await live()).filter(m => m.at >= now - 90 * DAY).map(view), await fields(), now)
    },
  }

  const match = router(routes)

  const call: Call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
    const url = new URL(path, 'http://local')
    const m = match(method, url.pathname)
    if (!m) throw fail(404, 'not-found', 'no such route')
    if ('methodNotAllowed' in m) throw fail(405, 'method', 'method not allowed')
    // As if it had gone over the network: nobody holds on to what is stored
    const out = await m.handler(m.params, url.searchParams, body === undefined ? undefined : structuredClone(body))
    return (out === undefined ? null : out) as T
  }

  return {
    call,
    routes: match.keys,
    /** Anything kept here that a server doesn't have yet. */
    async hasData() {
      if ((await kv.keys('measurements')).length) return true
      return !!(await kv.get<ProfileFields>('meta', 'profile'))?.updatedAt
    },
    /** Everything gone (it is on a server now). */
    async clear() {
      for (const s of ['meta', 'measurements'] as const) await kv.clear(s)
    },
  }
}

export type Local = ReturnType<typeof createLocal>
