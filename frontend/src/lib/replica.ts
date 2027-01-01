// The device's own copy of a server's account, as openRunning keeps it: every screen reads and writes here, with the
// server or without it, and what changes goes up as soon as the server answers. lib/local.ts answers the api's routes from
// it; here is what keeps it in step with the server. docs/ARCHITECTURE.md#without-the-server
//
// Each change is noted beside it, in the same write, with the thing as it was when it was last in step ([Mark.base]), so
// what goes up is only what changed here. openHealth's server, unlike openRunning's, decides what each thing is: the same
// weigh-in from two phones, a run from Health Connect and from its own app, a night read half way and then whole are one
// row, which may have another id than here, or none. So what is sent takes the row the server answers ([adopt]) instead of
// insisting; deletions are kept as tombstones on both sides, and an undo goes up as one.

import { ApiError, fromServer, NoAnswer, type Call, type Curve, type EcgStrip } from '../endpoints.ts'
import type { Kv, Op, StoreName } from './kv.ts'
import { draftOf, question, type Kept } from './kept.ts'
import { createLocal, DATA, type Local, type StoredCurve, type StoredSleep } from './local.ts'
import { curveKey, curveStats, mergeDay, METRICS, pointsTag, type Metric, type Point } from '../../../core/curves.ts'
import { BLANK_PROFILE, PROFILE_KEYS, type ProfileFields } from '../../../core/profile.ts'
import { dayOf } from '../../../core/measurements.ts'
import { shiftDay } from '../../../core/sessions.ts'
import { dayBefore } from '../../../core/sleep.ts'

/** What has a row of its own with an id and a tombstone. */
type Listed = 'measurements' | 'sessions' | 'labs' | 'ecg' | 'sleeps'
type Store = (typeof DATA)[number]
/** 'meta': the profile. 'bands': everything of a band, to be deleted ([Mark.key]: its name). */
type Sent = Store | 'meta' | 'bands'

/** Something changed here that the server doesn't have yet. [base]: as it was when in step; null when it is new. */
interface Mark { store: Sent; key: string; base: any; at: number }
interface Cursor { at: number; rev: string; syncedAt: number }

interface Kind { versions: Record<string, number>; dropped?: Record<string, number>; changed: any[] }
/** GET /api/v1/sync (api/sync.js). */
type Remote = { at: number; rev: string } & ({ same: true } | ({ same?: undefined; profile: ProfileFields | null } & Record<Store, Kind>))

export interface SyncStatus {
  /**
   * 'none': no account here. 'ok': in step. 'waiting': a change is still to go up. 'offline': no answer at all.
   * 'error': an answer that is a failure, the server's or a proxy's ([http]). 'refused': the server doesn't know this
   * device any more (its session ended).
   */
  state: 'none' | 'ok' | 'waiting' | 'offline' | 'error' | 'refused'
  http: number | null
  /** Changes still to go up. */
  waiting: number
  /** When the two last had the same. */
  syncedAt: number | null
}

const NONE: SyncStatus = { state: 'none', http: null, waiting: 0, syncedAt: null }
const NOTHING: Kind = { versions: {}, changed: [] }
/** Two clocks that say the same may be this far apart (ms): the time a request takes, and then some. */
const MARGIN = 2 * 60_000
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const nameOf = (m: { store: string; key: string }) => `${m.store} ${m.key}`
const keyOf = (store: Store, row: any): string => (store === 'curves' ? curveKey(row) : store === 'daily' ? row.day : row.id)
/** What a row says, without when it was saved nor what the copy keeps for itself. */
const said = ({ updatedAt: _u, createdAt: _c, stale: _s, points: _p, samples: _a, ...rest }: any) => Object.entries(rest).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))
const sameRow = (a: any, b: any) => same(said(a), said(b))
const live = (row: any) => !!row && !row.deletedAt
/** What was measured of a reading, without the composition worked out from it (each side does it with the profile). */
const measured = (v: any) => (v && typeof v === 'object' && v.impedance !== undefined ? { kg: v.kg, impedance: v.impedance } : v)

/** Only these can be kept when there is no whole copy yet and no server: they don't depend on what is not here. */
const ADDS = new Set(['measurements', 'sessions', 'labs', 'ecg', 'sleeps'].map(x => `POST /api/v1/${x}`).concat(['daily', 'curves', 'profile'].map(x => `PUT /api/v1/${x}`)))
/** local.ts has it to say no: reading a PDF is the server's. */
const NEEDS_SERVER = new Set(['POST /api/v1/labs/read'])

export interface ReplicaOptions {
  /** The storage of one account. */
  open: (userId: string) => Kv & { destroy?: () => Promise<void> }
  /** The server itself: an answer of its own, or an error. */
  remote: Call
  /** What answers the screens what the copy doesn't have (the account, the links). */
  before?: Call
  /** What answers them the rest until there is a whole copy: the server, whose answers are kept. */
  ask?: Call
  /** The server's last answers of this account, which the copy starts from until the server gives it whole. */
  kept?: (userId: string) => Promise<Kept[]>
  /** Whether to bring the points of every curve and the samples of every ECG, or only of what is opened. */
  everything: () => boolean
  /** Something is about to come that was saved on the server at [oldest], by store: lib/healthOut.ts had gone past it. */
  arriving?: (oldest: Partial<Record<Store, number>>) => void
  /** Runs [f] alone among those with the same name, in every tab. */
  alone?: <T>(name: string, f: () => Promise<T>) => Promise<T>
  /** How long after a change it goes up. */
  delayMs?: number
}

/** One at a time, in this tab. */
function queue() {
  const last = new Map<string, Promise<unknown>>()
  return <T>(name: string, f: () => Promise<T>): Promise<T> => {
    const run = (last.get(name) ?? Promise.resolve()).then(f, f)
    last.set(name, run.catch(() => {}))
    return run
  }
}

export function createReplica({ open: storage, remote, before = remote, ask: asked = before, kept = async () => [], everything, arriving = () => {}, alone = queue(), delayMs = 1000 }: ReplicaOptions) {
  let user: string | null = null
  let kv: (Kv & { destroy?: () => Promise<void> }) | null = null
  let local: Local | null = null
  /** local.ts for the profile: the weigh-ins it works out again are not changes of the person's. */
  let quiet: Local | null = null
  /** There is a whole copy: from then on the screens read it, not the server. */
  let ready = false
  /** There is not, but there is what the server answered last ([draw]): without the server, the screens read that. */
  let draft = false
  /** The server has answered something since it was drawn. */
  let heard = false
  /** Changes sent straight to the server while there is no whole copy: the ones on their way, and how many there have been. */
  const straight = new Set<Promise<unknown>>()
  let went = 0
  let opening: Promise<void> = Promise.resolve()

  // ---------- What the screens follow ----------

  let status = NONE
  let version = 0
  const onStatus = new Set<() => void>()
  const onData = new Set<() => void>()
  const say = (s: Partial<SyncStatus>) => { status = { ...status, ...s }; onStatus.forEach(f => f()) }
  const dataChanged = () => { version++; onData.forEach(f => f()) }

  const count = async () => { if (kv) say({ waiting: (await kv.keys('pending')).length }) }
  const failed = (e: unknown) => say(
    fromServer(e) && e.status === 401 ? { state: 'refused', http: 401 }
      : e instanceof ApiError ? { state: 'error', http: e.status }
      : { state: 'offline', http: null })

  // ---------- Noting what changes ----------

  let noted = false
  const isMine = (o: { store: string; key: string }) => (DATA as readonly string[]).includes(o.store) || (o.store === 'meta' && o.key === 'profile')
  /** A row as a mark keeps it: of a curve, with its points, by which what is new of it is told. */
  const baseOf = async (k: Kv, store: string, row: any) => (store === 'curves' ? { ...row, points: await k.get<Point[]>('points', curveKey(row)) } : row)

  /** The storage, with every change noted for the server in the same write. */
  function noting(k: Kv): Kv {
    const write = async (ops: Op[]) => {
      // Of several changes to the same one, the last
      const last = [...new Map(ops.map(o => [nameOf(o), o])).values()]
      const out = await Promise.all(last.map(async (o): Promise<Op[]> => {
        if (!isMine(o)) return [o]
        const key = nameOf(o)
        const [was, mark] = await Promise.all([k.get<any>(o.store, o.key), k.get<Mark>('pending', key)])
        // Read again from its source, the same as it was (a curve's points are not in it: lib/local.ts has looked)
        if (was && o.value !== undefined && o.store !== 'curves' && sameRow(was, o.value)) return []
        const base = mark ? mark.base : was ? await baseOf(k, o.store, was) : null
        return [o, { store: 'pending', key, value: { store: o.store as Sent, key: o.key, base, at: Math.max(Date.now(), (mark?.at ?? 0) + 1) } satisfies Mark }]
      }))
      await k.write(out.flat())
      if (out.some(x => x.length > 1)) noted = true
    }
    return { ...k, write, put: (store, key, value) => write([{ store, key, value }]), del: (store, key) => write([{ store, key }]) }
  }

  /** The same, for changing the profile: it is noted, and the weigh-ins worked out again with it keep their version. */
  function notingProfile(k: Kv): Kv {
    const loud = noting(k)
    return {
      ...loud,
      write: async ops => k.write(await Promise.all(ops.map(async o => ({ ...o, value: { ...(o.value as object), updatedAt: (await k.get<any>(o.store, o.key))?.updatedAt ?? 0 } })))),
    }
  }

  /** Changes here, one call at a time, and up as soon as it can be. */
  const change = async <T,>(f: () => Promise<T>): Promise<T> => {
    try { return await alone(`copy ${user}`, f) } finally {
      if (noted) {
        noted = false
        if (status.state === 'ok') say({ state: 'waiting' })
        await count().catch(() => {})
        soon()
      }
    }
  }

  /** Everything a band gave, here: one change that says so, instead of one for each of its days. */
  async function forgetBand(k: Kv, device: unknown) {
    if (typeof device !== 'string' || !device) throw new ApiError(400, 'invalid', 'device is the name of a band')
    const curves = (await k.keys('curves')).filter(x => x.split('|').slice(2).join('|') === device)
    const sleeps = (await k.all<StoredSleep>('sleeps')).filter(s => s.device === device).map(s => s.id)
    await k.write([
      ...curves.flatMap((key): Op[] => [{ store: 'curves', key }, { store: 'points', key }, { store: 'pending', key: nameOf({ store: 'curves', key }) }]),
      ...sleeps.flatMap((key): Op[] => [{ store: 'sleeps', key }, { store: 'pending', key: nameOf({ store: 'sleeps', key }) }]),
      { store: 'pending', key: nameOf({ store: 'bands', key: device }), value: { store: 'bands', key: device, base: null, at: Date.now() } satisfies Mark },
    ])
    noted = true
    return { curves: curves.length, sleeps: sleeps.length }
  }

  // ---------- Opening and leaving an account's copy ----------

  /** The copy of this account (the one kept from before, or a new one that fills up from the server). */
  function open(userId: string): Promise<void> {
    if (user === userId) return opening
    close()
    user = userId
    opening = (async () => {
      try {
        const k = storage(userId)
        const cursor = await k.get<Cursor>('meta', 'sync')
        if (user !== userId) return
        kv = k
        local = createLocal(noting(k))
        quiet = createLocal(notingProfile(k))
        ready = !!cursor
        if (!cursor) await draw(k, userId).catch(() => {})
        seen = cursor?.rev ?? null
        say({ state: 'ok', syncedAt: cursor?.syncedAt ?? null })
        await count()
        if (status.waiting) say({ state: 'waiting' })
      } catch { /* a browser that keeps nothing (private windows): the server alone, as if there were no copy */ }
    })()
    opening.then(() => { if (user === userId) sync().catch(() => {}) })
    return opening
  }

  /** Stops using it; it stays on the device, with what it still has to send, for when the account is back. */
  function close() {
    clearTimeout(timer)
    user = null; kv = null; local = null; quiet = null; ready = false; draft = false; heard = false; filled = false; seen = null
    refusals.clear(); absent.clear(); became.clear()
    say(NONE)
  }

  /** Signed out: nothing of the account stays here. */
  async function forget() {
    const k = kv
    close()
    await k?.destroy?.()
  }

  // ---------- Until there is a whole copy: what the server answered last ----------

  /**
   * What the last answers say of the account, into the copy (lib/kept.ts), but for what was changed here since. With the first
   * whole answer it is taken as any other copy: the server's rows go over these, and what it lost goes up.
   */
  const draw = (k: Kv, who: string) => alone(`copy ${who}`, async () => {
    if (await k.get<Cursor>('meta', 'sync')) return
    const since = (await k.get<{ at: number }>('meta', 'draft'))?.at ?? -Infinity
    if (user === who) { draft = since > -Infinity; heard = false }
    const answers = (await kept(who)).filter(x => x.path.startsWith('/api/v1/'))
    const at = Math.max(-Infinity, ...answers.map(x => x.at))
    if (!(at > since)) return
    const d = draftOf(answers)
    const pending = new Set(await k.keys('pending'))
    const free = (store: Sent, key: string) => !pending.has(nameOf({ store, key }))
    const ops: Op[] = []
    for (const store of ['measurements', 'sessions', 'labs', 'ecg', 'sleeps'] as const) {
      const ids = new Set(d.rows[store].map(x => x.id))
      for (const value of d.rows[store]) if (free(store, value.id)) ops.push({ store, key: value.id, value })
      // Drawn before, and gone by a later answer
      for (const x of await k.all<any>(store)) if (!ids.has(x.id) && free(store, x.id) && d.covered(store, x, Math.max(since, x.createdAt))) ops.push({ store, key: x.id })
    }
    for (const value of d.daily) if (free('daily', value.day)) ops.push({ store: 'daily', key: value.day, value })
    for (const { row, points } of d.curves) {
      const key = curveKey(row)
      if (free('curves', key)) ops.push({ store: 'curves', key, value: row }, ...(points ? [{ store: 'points' as const, key, value: points }] : []))
    }
    for (const [key, value] of d.samples) ops.push({ store: 'samples', key, value })
    if (d.profile && free('meta', 'profile')) ops.push({ store: 'meta', key: 'profile', value: d.profile })
    await k.write([...ops, { store: 'meta', key: 'draft', value: { at } }])
    if (user !== who) return
    draft = true
    dataChanged()
  })

  // ---------- Down: what the server has ----------

  /** The server's clock less this one's. */
  let skew = 0
  const ask = async (c: Cursor | undefined) => {
    const from = Date.now()
    const r = await remote<Remote>('GET', c ? `/api/v1/sync?since=${c.at}&rev=${c.rev}` : '/api/v1/sync')
    skew = r.at - (from + Date.now()) / 2
    return r
  }

  /** The revision this tab last showed: another tab may have brought a newer one into the copy. */
  let seen: string | null = null

  /** A curve's row with the server's figures: the points kept are its own, or [stale] until they are brought again. */
  async function curveRow(k: Kv, { tag, ...value }: StoredCurve & { tag?: string }, have: StoredCurve | undefined): Promise<StoredCurve> {
    if (!have) return value
    if (have.updatedAt === value.updatedAt) return have.stale ? { ...value, stale: true } : value
    const points = await k.get<Point[]>('points', curveKey(value))
    return !points || tag === pointsTag(points) ? value : { ...value, stale: true }
  }

  /**
   * The server's side into the copy, but for what is still to go up. False: something is missing in [r] (or, in the first
   * one, a change sent straight to the server since it was asked for, [sent] of them by then), ask for all.
   */
  const take = (k: Kv, r: Remote, all: boolean, sent: number) => alone(`copy ${user}`, async () => {
    const cursor: Op = { store: 'meta', key: 'sync', value: { at: r.at, rev: r.rev, syncedAt: Date.now() } satisfies Cursor }
    const first = !ready
    const late = () => first && (straight.size > 0 || went !== sent)
    const missed = seen !== r.rev
    if (r.same) {
      await k.write([cursor])
      if (late()) return false
      seen = r.rev
      ready = true
      if (first || missed) dataChanged()
      return true
    }
    const pending = new Set(await k.keys('pending'))
    const free = (store: Sent, key: string) => !pending.has(nameOf({ store, key }))
    const again = (store: Sent, key: string, base: any): Op => ({ store: 'pending', key: nameOf({ store, key }), value: { store, key, base, at: Date.now() } satisfies Mark })
    const ops: Op[] = []
    const oldest: Partial<Record<Store, number>> = {}
    for (const store of DATA) {
      const { versions, dropped = {}, changed } = r[store]
      const have = new Map((await k.all<any>(store)).map(x => [keyOf(store, x), x]))
      const came = new Set<string>()
      for (const value of changed) {
        const key = keyOf(store, value)
        came.add(key)
        if (!free(store, key)) continue
        const old = have.get(key)
        const row = store === 'curves' ? await curveRow(k, value, old) : value
        // Older than the one here, which was the server's too: an older backup was put back. What is here goes up again
        if (all && old && old.updatedAt > value.updatedAt && !(store === 'curves' ? !row.stale : sameRow(old, value))) {
          ops.push(again(store, key, store === 'curves' ? { ...value, points: [] } : value))
          continue
        }
        if (same(old, row)) continue
        ops.push({ store, key, value: row })
        oldest[store] = Math.min(oldest[store] ?? Infinity, value.updatedAt)
      }
      if (!all && Object.entries(versions).some(([key, at]) => !came.has(key) && free(store, key) && have.get(key)?.updatedAt !== at)) return false
      const weighs = store === 'curves' ? 'points' as const : store === 'ecg' ? 'samples' as const : null
      const weighed = weighs && new Set(await k.keys(weighs))
      for (const key of have.keys()) {
        if (key in versions || !free(store, key)) continue
        // Nobody deleted it: the server lost it (an older backup put back). It goes up again, if it is whole here
        // What was worked out from it is not it (lib/kept.ts)
        if (!have.get(key).draft && !(key in dropped) && (!weighed || weighed.has(key) || have.get(key).deletedAt)) ops.push(again(store, key, null))
        else ops.push({ store, key }, ...(weighs ? [{ store: weighs, key }] : []))
      }
    }
    const mine = await k.get<ProfileFields>('meta', 'profile')
    if (r.profile && free('meta', 'profile') && !same(mine, r.profile)) {
      if (all && mine && mine.updatedAt > r.profile.updatedAt && !sameRow(mine, r.profile)) ops.push(again('meta', 'profile', r.profile))
      else ops.push({ store: 'meta', key: 'profile', value: r.profile })
    }
    if (!first && Object.keys(oldest).length) arriving(oldest)
    await k.write([...ops, cursor])
    if (late()) return false
    seen = r.rev
    ready = true
    if (ops.length) { filled = false; absent.clear() }
    if (ops.length || first) dataChanged()
    return true
  })

  // ---------- Up: what changed here ----------

  /** Changes the server said no to, and how: not sent again until they change, someone asks (retry) or the app starts again. */
  const refusals = new Map<string, { at: number; http: number }>()
  const refusalOf = (m: Mark) => { const x = refusals.get(nameOf(m)); return x?.at === m.at ? x : null }

  /** Ids made here whose thing turned out to be another one of the server's: a screen may still ask for it by the old one. */
  const became = new Map<string, string>()
  const idNow = (id: string) => became.get(id) ?? id

  /**
   * The changes are on the server ([sent]: what each was, or the server's [base] by now). Until it is read back, its
   * version is unknown (0). One made meanwhile stays noted, on top of what was sent.
   */
  const settle = (k: Kv, done: { m: Mark; sent?: any }[]) => done.length ? alone(`copy ${user}`, async () => {
    const ops: Op[] = []
    for (const { m, sent } of done) {
      const now = await k.get<Mark>('pending', nameOf(m))
      if (!now) continue
      if (now.at !== m.at) { if (sent !== undefined) ops.push({ store: 'pending', key: nameOf(m), value: { ...now, base: sent } satisfies Mark }); continue }
      ops.push({ store: 'pending', key: nameOf(m) })
      const row = m.store === 'bands' ? undefined : await k.get<any>(m.store, m.key)
      // As it was in step: nothing of it was sent, and it has the version it had
      const asWas = !!row && !!m.base && sameRow(row, m.base) && !(m.store === 'curves' && newPoints(await k.get<Point[]>('points', m.key) ?? [], m.base.points).length)
      if (row) ops.push({ store: m.store as StoreName, key: m.key, value: { ...row, updatedAt: asWas ? m.base.updatedAt : 0 } })
    }
    await k.write(ops)
  }) : Promise.resolve()

  /**
   * What is here under [m] is not on the server by that id: it goes, and the server's [row], the same thing, is in its
   * place (null: the server wants none of it). Changed meanwhile, it waits: sent again, the same row comes back.
   */
  const adopt = (k: Kv, m: Mark, row: any | null) => alone(`copy ${user}`, async () => {
    const now = await k.get<Mark>('pending', nameOf(m))
    if (now?.at !== m.at) return
    const store = m.store as StoreName
    const ops: Op[] = [{ store, key: m.key }, { store: 'pending', key: nameOf(m) }]
    if (store === 'curves') ops.push({ store: 'points', key: m.key })
    if (store === 'ecg') ops.push({ store: 'samples', key: m.key })
    // To show it until it is read back
    if (row && !(await k.get(store, row.id))) ops.push({ store, key: row.id, value: { ...row, deletedAt: row.deletedAt ?? null, updatedAt: 0 } })
    await k.write(ops)
    if (row) became.set(m.key, row.id)
  })

  /** An id that is another person's on that server (the phone's readings went to their account before): another one. */
  const renumber = (k: Kv, m: Mark) => alone(`copy ${user}`, async () => {
    const store = m.store as StoreName
    const [row, mark, samples] = await Promise.all([k.get<any>(store, m.key), k.get<Mark>('pending', nameOf(m)), store === 'ecg' ? k.get('samples', m.key) : undefined])
    if (!row || !mark) return
    const id = crypto.randomUUID()
    await k.write([
      { store, key: m.key }, { store: 'pending', key: nameOf(m) }, { store, key: id, value: { ...row, id } },
      { store: 'pending', key: nameOf({ store, key: id }), value: { ...mark, key: id } satisfies Mark },
      ...(samples ? [{ store: 'samples' as const, key: m.key }, { store: 'samples' as const, key: id, value: samples }] : []),
    ])
    became.set(m.key, id)
  })

  /** What is noted goes up. Whether something of it moved. */
  async function push(k: Kv, r: Remote): Promise<boolean> {
    const marks = (await k.all<Mark>('pending')).filter(m => !refusalOf(m)).sort((a, b) => a.at - b.at)
    if (!marks.length) return false
    const of = (store: Sent) => marks.filter(m => m.store === store)
    const kind = (store: Store): Kind => (r.same ? NOTHING : r[store])
    const at = (path: string) => `/api/v1/${path}`
    /** Saved on the server after [m] was changed here. */
    const later = (m: Mark, there: any) => !!there && there.updatedAt > m.at + skew
    /** On the server it is no longer there, and nobody deleted it. */
    const lost = (store: Store, key: string) => !r.same && !(key in r[store].versions) && !(key in (r[store].dropped ?? {}))

    // About this one alone, and the rest can go: the server's no, its own failure with it, or a proxy's "too large". A
    // server that fails with all of them is not asked one by one
    let refused = 0
    const itsFault = (e: unknown): e is ApiError => e instanceof ApiError && ((fromServer(e) && ![401, 408, 429].includes(e.status)) || e.code === 'server' || e.status === 413)
    /** Several at once; one it refuses is looked for by halves and left apart. [there]: they change what the server has. */
    async function inLots<T extends { m: Mark }>(list: T[], size: number, f: (lot: T[]) => Promise<void>, there = false) {
      const go = async (lot: T[]): Promise<void> => {
        try { await f(lot) } catch (e) {
          if (!itsFault(e) || refused > 20) throw e
          if (lot.length > 1) { const half = lot.length >> 1; await go(lot.slice(0, half)); await go(lot.slice(half)); return }
          const [{ m }] = lot
          if (e.code === 'id-taken' && !m.base) await renumber(k, m)
          // What was changed is not there any more. (Something new, on a server with no room for it, waits for one that has)
          else if (there && [404, 410].includes(e.status)) await settle(k, [{ m }])
          else { refused++; refusals.set(nameOf(m), { at: m.at, http: e.status }) }
        }
      }
      for (let i = 0; i < list.length; i += size) await go(list.slice(i, i + size))
    }

    // The profile first: with it the server works out the composition of what comes after. Field by field
    await inLots(of('meta').map(m => ({ m })), 1, async ([{ m }]) => {
      const now = await k.get<any>('meta', 'profile')
      const base = m.base ?? BLANK_PROFILE, there: any = r.same ? null : r.profile
      const patch = Object.fromEntries(PROFILE_KEYS.filter(f => !same(now[f], base[f]) && !(later(m, there) && !same(there[f], base[f]))).map(f => [f, now[f]]))
      if (Object.keys(patch).length) await remote('PUT', at('profile'), patch)
      await settle(k, [{ m, sent: now }])
    })

    // A band forgotten, before what was read of it since
    await inLots(of('bands').map(m => ({ m })), 1, async ([{ m }]) => {
      await remote('POST', at('bands/delete'), { device: m.key, before: Math.round(m.at + skew + MARGIN) })
      await settle(k, [{ m, sent: null }])
    })

    interface Item { m: Mark; now: any; base: any; there: any }
    interface Ways {
      /** New ones: what each one is there, in order (its row, or only its id), or null. */
      create: (list: Item[]) => Promise<(any | null)[]>
      size: number
      /** Takes up what changed from [base]: what is there by then, or nothing when that is known already. */
      edit: (x: Item) => Promise<any | void>
      /** What is carried to the server's row when what is here turns out to be that one. */
      carry?: (now: any, row: any) => Promise<unknown>
    }
    async function rows(store: Listed, ways: Ways) {
      const { changed, dropped = {} } = kind(store)
      const theirs = new Map(changed.map(x => [x.id, x]))
      const create: Item[] = [], restore: Item[] = [], edit: Item[] = [], bury: { m: Mark; now: any; id: string }[] = []
      const mine = of(store)
      const rowsNow = await Promise.all(mine.map(m => k.get<any>(store, m.key)))
      for (const [i, m] of mine.entries()) {
        const now = rowsNow[i]
        const there = theirs.get(m.key)
        let base = m.base
        if (base && lost(store, m.key)) base = null
        // New, but there already: an earlier try arrived and its answer did not
        else if (!base && there) base = there.deletedAt ? { ...there, deletedAt: null } : there
        const x = { m, now, base, there }
        // Deleted there: it goes, unless what changed here is the undo of a deletion
        if (base && !base.deletedAt && there?.deletedAt) await settle(k, [{ m }])
        // It went into another one, or with its band: read again since, it is sent as new
        else if (base && m.key in dropped) { if (live(now) && m.at + skew + MARGIN > dropped[m.key]) create.push(x); else await adopt(k, m, null) }
        else if (!base) {
          // Made and deleted here, and never read again from anywhere: nobody needs to know
          if (live(now) || now?.sourceRef || (now && store === 'sleeps')) create.push({ ...x, base })
          else await adopt(k, m, null)
        } else if (!live(now)) { if (base.deletedAt) await settle(k, [{ m, sent: now }]); else bury.push({ m, now, id: m.key }) }
        else if (base.deletedAt) restore.push(x)
        else edit.push(x)
      }
      /** The ids the server gave: one of them is not to be deleted for having gone into another here. */
      const kept = new Set<string>()

      await inLots(create, ways.size, async lot => {
        const got = await ways.create(lot)
        const taken: Item[] = [], other: [Item, any | null][] = []
        for (const [i, x] of lot.entries()) {
          const row = got[i]
          if (row) kept.add(row.id)
          if (row?.id !== x.m.key) other.push([x, row && (theirs.get(row.id) ?? row)])
          else if (!live(x.now)) bury.push({ m: x.m, now: x.now, id: row.id })
          else if (row.createdAt && !sameRow({ ...row, deletedAt: null }, x.now)) edit.push({ ...x, base: row })
          else taken.push(x)
        }
        await settle(k, taken.map(x => ({ m: x.m, sent: x.now })))
        for (const [x, row] of other) {
          // The same one, from elsewhere: deleted here, it is deleted there
          if (live(row) && live(x.now)) await ways.carry?.(x.now, row).catch(e => { if (!(fromServer(e) && e.status === 404)) throw e })
          else if (row && (store === 'sleeps' || row.sourceRef === x.now.sourceRef)) await remote('POST', at(`${store}/delete`), { ids: [row.id] })
          await adopt(k, x.m, row)
        }
      })
      await inLots(restore, 500, async lot => {
        await remote('POST', at(`${store}/restore`), { ids: lot.map(x => x.m.key) })
        for (const x of lot) {
          if (sameRow({ ...x.base, deletedAt: null }, x.now)) await settle(k, [{ m: x.m, sent: x.now }])
          else edit.push({ ...x, base: { ...x.base, deletedAt: null } })
        }
      }, true)
      await inLots(edit, 1, async ([x]) => {
        const row = await ways.edit(x)
        if (row) kept.add(row.id)
        if (row && row.id !== x.m.key) await adopt(k, x.m, row)
        else await settle(k, [{ m: x.m, sent: x.now }])
      }, true)
      await inLots(bury, 500, async lot => {
        const ids = lot.filter(x => x.now || !kept.has(x.id)).map(x => x.id)
        if (ids.length) await remote('POST', at(`${store}/delete`), { ids })
        await settle(k, lot.map(x => ({ m: x.m, sent: x.now ?? null })))
      }, true)
    }

    /** The fields changed here; one changed there too, by whoever did it later. */
    const fields = ({ m, now, base, there }: Item, names: string[]) => Object.fromEntries(names
      .filter(f => !same(measured(now[f]), measured(base[f])) && !(later(m, there) && !same(measured(there[f]), measured(base[f])))).map(f => [f, now[f]]))
    const fresh = ({ updatedAt: _u, createdAt: _c, deletedAt: _d, ...x }: any) => x
    const unnamed = (now: any) => { const { id: _, ...x } = fresh(now); return x }

    await rows('measurements', {
      size: 500,
      create: async list => (await remote<{ measurements: any[] }>('POST', at('measurements'), { measurements: list.map(x => fresh(x.now)) })).measurements,
      edit: async x => {
        const patch = fields(x, ['at', 'tz', 'value', 'note'])
        if (Object.keys(patch).length) await remote('PATCH', at(`measurements/${x.m.key}`), patch)
      },
      carry: async (now, row) => { if (now.note && !row.note) await remote('PATCH', at(`measurements/${row.id}`), { note: now.note }) },
    })
    await rows('sessions', {
      size: 500,
      create: async list => (await remote<{ sessions: any[] }>('POST', at('sessions'), { sessions: list.map(x => fresh(x.now)) })).sessions,
      // Read again from its source: without the id, which would be taken for one already sent
      edit: async x => { if (x.now.sourceRef) return (await remote<{ sessions: any[] }>('POST', at('sessions'), { sessions: [unnamed(x.now)] })).sessions[0] },
    })
    const LAB = ['date', 'title', 'note', 'results']
    await rows('labs', {
      size: 1,
      create: async ([x]) => [await remote('POST', at('labs'), fresh(x.now))],
      edit: async ({ m, now, base, there }) => {
        const changed = (a: any) => LAB.some(f => !same(a[f], base[f]))
        if (changed(now) && !(later(m, there) && changed(there))) await remote('PUT', at(`labs/${m.key}`), Object.fromEntries(LAB.map(f => [f, now[f]])))
      },
    })
    await rows('ecg', {
      size: 1,
      create: async ([{ m, now }]) => {
        const samples = now.samples ?? await k.get<string>('samples', m.key)
        if (!samples) throw new ApiError(400, 'no-samples', 'the samples are not here')
        return [await remote('POST', at('ecg'), { id: now.id, start: now.start, hz: now.hz, unitUv: now.unitUv, lead: now.lead, source: now.source, device: now.device, note: now.note, leadOff: now.leadOff, samples })]
      },
      edit: async x => {
        const patch = fields(x, ['note'])
        if ('note' in patch) await remote('PATCH', at(`ecg/${x.m.key}`), patch)
      },
    })

    // When something reached the server says little of when it was measured: another device may have kept it for days. So
    // what a band or Health Connect count goes by what it says: of two readings of the same, the one that saw more.

    // The nights. One the server has whole is not gone over by the half that was read here
    const over = (a: StoredSleep, b: StoredSleep) => a.device === b.device && Math.min(a.end, b.end) > Math.max(a.start, b.start)
    const whole = ({ m, now, base }: Item) => kind('sleeps').changed.find(s => !s.deletedAt && over(s, now) && !(base?.id === s.id && sameRow(s, base))
      && (s.end > now.end || (s.end === now.end && later(m, s))))
    const nights = async (list: Item[]): Promise<(any | null)[]> => {
      const done = list.map(x => (live(x.now) ? whole(x) : undefined))
      const send = list.filter((_, i) => !done[i])
      // Without its id, one that is there already or was dropped would not be taken for what it is now
      const { ids } = send.length ? await remote<{ ids?: (string | null)[] }>('POST', at('sleeps'), { sleeps: send.map(x => (x.base ? unnamed : fresh)(x.now)) }) : {}
      return list.map((x, i) => {
        if (done[i]) return done[i]
        // A server from before it said which one each is: taken for the same
        const id = ids ? ids[send.indexOf(x)] : x.m.key
        return id === x.m.key ? { id } : id ? kind('sleeps').changed.find(s => s.id === id) ?? { ...x.now, id } : null
      })
    }
    await rows('sleeps', {
      size: 200,
      create: nights,
      edit: async x => {
        const read = (s: any) => [s.start, s.end, s.stages]
        const [row] = same(read(x.now), read(x.base)) ? [null] : await nights([x])
        const { own } = { own: undefined, ...fields(x, ['own']) }
        if (own !== undefined) await remote('POST', at('sleeps/times'), { ids: [row?.id ?? x.m.key], own })
        return row ?? undefined
      },
      carry: async (now, row) => {
        const there = kind('sleeps').changed.find(s => s.id === row.id) ?? await k.get<StoredSleep>('sleeps', row.id)
        if (now.own && there && !there.own) await remote('POST', at('sleeps/times'), { ids: [row.id], own: now.own })
      },
    })

    // The days: one changed there meanwhile, by whichever counted more steps
    const days = new Map(kind('daily').changed.map(d => [d.day, d]))
    await inLots(of('daily').map(m => ({ m })), 500, async lot => {
      const list = await Promise.all(lot.map(async ({ m }) => ({ m, sent: await k.get<any>('daily', m.key) })))
      const send = list.filter(({ m, sent }) => { const there = days.get(m.key); return sent && !(there && !(m.base && sameRow(there, m.base)) && (there.steps ?? 0) > (sent.steps ?? 0)) })
      if (send.length) await remote('PUT', at('daily'), { days: send.map(x => fresh(x.sent)) })
      await settle(k, list)
    })

    // The curves: the points that are new here, which the server lays over its own
    const curves = new Map(kind('curves').changed.map(c => [curveKey(c), c]))
    await inLots(of('curves').map(m => ({ m })), 40, async lot => {
      const list = (await Promise.all(lot.map(async ({ m }) => {
        const gone = kind('curves').dropped?.[m.key]
        // The band was forgotten elsewhere after this was read
        if (gone !== undefined && gone > m.at + skew + MARGIN) { await adopt(k, m, null); return [] }
        const [now, points = []] = await Promise.all([k.get<StoredCurve>('curves', m.key), k.get<Point[]>('points', m.key)])
        if (!now) { await settle(k, [{ m }]); return [] }
        let send = newPoints(points, lost('curves', m.key) ? null : m.base?.points)
        // Changed there meanwhile: what it has stays, and only what it lacks goes; of what adds up, also what is higher
        // here (the quarter of an hour that was not over when the other one read it)
        const there = curves.get(m.key)
        if (send.length && there && there.updatedAt !== m.base?.updatedAt) {
          const q = new URLSearchParams({ metric: now.metric, from: now.day, to: now.day, all: '1' })
          const theirs = (await remote<{ curves: Curve[] }>('GET', at(`curves?${q}`))).curves.find(c => curveKey(c) === m.key)
          const has = new Map(theirs?.points ?? [])
          const adds = (METRICS[now.metric as Metric] as { adds?: true } | undefined)?.adds
          send = send.filter(([x, v]) => { const other = has.get(x); return other === undefined || (adds ? v > other : !later(m, there)) })
        }
        return [{ m, sent: { ...now, points }, curve: { device: now.device, metric: now.metric, tz: now.tz, points: send } }]
      }))).flat()
      const send = list.filter(x => x.curve.points.length)
      if (send.length) await remote('PUT', at('curves'), { curves: send.map(x => x.curve) })
      await settle(k, list)
    })
    return true
  }

  // ---------- Both ----------

  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<SyncStatus> | null = null
  let next: Promise<SyncStatus> | null = null

  const soon = () => { clearTimeout(timer); timer = setTimeout(() => { sync().catch(() => {}) }, delayMs) }

  /** Up, then down. Asked for while one is going, another follows it. */
  function sync(): Promise<SyncStatus> {
    if (!running) return (running = opening.then(() => (kv ? alone(`sync ${user}`, () => pass(kv!, user!)) : status)).finally(() => { running = null }))
    return (next ??= running.then(() => { next = null; return sync() }))
  }

  async function pass(k: Kv, who: string): Promise<SyncStatus> {
    const here = () => user === who
    try {
      const cursor = await k.get<Cursor>('meta', 'sync')
      let r, sent = went
      try { r = await ask(cursor) } catch (e) {
        if (!(fromServer(e) && e.status === 404) || !here()) throw e
        return await withOldServer(k)
      }
      if (await push(k, r)) { sent = went; r = await ask(cursor) }
      if (!here()) return status
      for (let whole = !cursor, i = 0; !(await take(k, r, whole, sent)) && i < 5; whole = true, i++) {
        await Promise.allSettled([...straight])
        sent = went
        r = await ask(undefined)
        if (!here()) return status
      }
      if (!here()) return status
      await summed(k)
      if (everything() && !filled) fill(k, here)
    } catch (e) {
      if (!here()) return status
      if (!ready && heard) await draw(k, who).catch(() => {})
      await count().catch(() => {})
      failed(e)
    }
    return status
  }

  /** After going up and down: what is left to send, and why. */
  async function summed(k: Kv) {
    await count()
    const marks = await k.all<Mark>('pending')
    const left = marks.some(m => !refusalOf(m))
    const no = marks.map(refusalOf).find(x => x)
    say({ state: no ? 'error' : left ? 'waiting' : 'ok', http: no?.http ?? null, syncedAt: Date.now() })
    if (left) soon()
  }

  /**
   * A server from before the copy existed: the app works with it as it always did, straight to it. What was kept here while
   * it did not answer goes up, each thing by its own route.
   */
  async function withOldServer(k: Kv) {
    const was = ready
    ready = false
    await push(k, { at: Date.now(), rev: '', same: true })
    await summed(k)
    say({ syncedAt: null })
    if (was) dataChanged()
    return status
  }

  // ---------- What weighs: the points of the curves, the samples of the ECG ----------

  /** What the server was asked for and did not have; asked again when something changes there. */
  const absent = new Set<string>()
  /** The phone has it all. */
  let filled = false
  const fetching = new Map<string, Promise<boolean>>()
  const once = (key: string, f: () => Promise<boolean>) => {
    const going = fetching.get(key)
    if (going) return going
    const p = f().finally(() => { fetching.delete(key) })
    fetching.set(key, p)
    return p
  }

  /** The curves of those days with their points, into the copy; what is still to go up of them, on top. Whether any came. */
  const bringCurves = (k: Kv, from: string, to: string, metric: string | null) => once(`curves ${from} ${to} ${metric}`, async () => {
    const q = new URLSearchParams({ ...(metric ? { metric } : {}), from, to, all: '1' })
    const { curves } = await remote<{ curves: Curve[] }>('GET', `/api/v1/curves?${q}`)
    return alone(`copy ${user}`, async () => {
      const ops: Op[] = []
      const came = new Set<string>()
      for (const { points: theirs = [], ...c } of curves) {
        const key = curveKey(c)
        came.add(key)
        const [row, mark] = await Promise.all([k.get<StoredCurve>('curves', key), k.get<Mark>('pending', nameOf({ store: 'curves', key }))])
        if (!row) continue
        if (!mark) { ops.push({ store: 'curves', key, value: c }, { store: 'points', key, value: theirs }); continue }
        const m = mergeDay({ tz: c.tz, points: theirs }, { tz: row.tz, points: newPoints(await k.get<Point[]>('points', key) ?? [], mark.base?.points) })
        ops.push({ store: 'curves', key, value: { ...c, ...curveStats(m.points), updatedAt: row.updatedAt } }, { store: 'points', key, value: m.points },
          { store: 'pending', key: nameOf({ store: 'curves', key }), value: { ...mark, base: { ...c, points: theirs } } satisfies Mark })
      }
      for (const key of await k.keys('curves')) {
        const [m, day] = key.split('|')
        if (day >= from && day <= to && (!metric || m === metric) && !came.has(key)) absent.add(key)
      }
      await k.write(ops)
      return ops.length > 0
    })
  })

  const bringSamples = (k: Kv, id: string) => once(`ecg ${id}`, async () => {
    try {
      const { samples } = await remote<EcgStrip>('GET', `/api/v1/ecg/${id}`)
      await k.put('samples', id, samples)
      return true
    } catch (e) { if (fromServer(e) || (e instanceof ApiError && e.code === 'samples-missing')) absent.add(id); throw e }
  })

  /** Of those curves, the ones whose points are not here or are not the last ones. */
  async function lacking(k: Kv, keys: string[]) {
    const have = new Set(await k.keys('points'))
    const rows = await Promise.all(keys.filter(x => !absent.has(x)).map(async key => ({ key, here: have.has(key), stale: !!(await k.get<StoredCurve>('curves', key))?.stale })))
    return rows.filter(x => !x.here || x.stale)
  }

  /** Every point and every sample, the latest first. It carries on after the next sync if it stops. */
  let filling = false
  async function fill(k: Kv, here: () => boolean) {
    if (filling) return
    filling = true
    try {
      const days = [...new Set((await lacking(k, await k.keys('curves'))).map(x => x.key.split('|')[1]))].sort().reverse()
      // Ten days at a time, near each other
      const lots: [string, string][] = []
      for (const day of days) { const last = lots[lots.length - 1]; if (last && shiftDay(last[1], -9) <= day) last[0] = day; else lots.push([day, day]) }
      for (const [from, to] of lots) { if (!here()) return; await bringCurves(k, from, to, null) }
      const have = new Set(await k.keys('samples'))
      const strips = (await k.all<any>('ecg')).filter(e => live(e) && !e.samples && !have.has(e.id) && !absent.has(e.id)).sort((a, b) => b.start - a.start)
      for (const e of strips) { if (!here()) return; await bringSamples(k, e.id).catch(x => { if (!absent.has(e.id)) throw x }) }
      filled = true
      if (lots.length) dataChanged()
    } catch { /* no server, or no room: what is here stays */ } finally { filling = false }
  }

  /** The curves an answer is worked out from, and whether it says nothing without them. */
  async function drawnFrom(k: Kv, url: URL): Promise<{ keys: string[]; needed: boolean }> {
    const q = url.searchParams
    const none = { keys: [], needed: false }
    const from = q.get('from') ?? '1990-01-01', to = q.get('to') ?? '9999-12-31'
    const keys = () => k.keys('curves')
    const of = async (metrics: string[], wanted: (day: string) => boolean) => (await keys()).filter(x => { const [m, day] = x.split('|'); return metrics.includes(m) && wanted(day) })
    const nightsOf = async (days: string[]) => { const near = new Set(days.flatMap(d => [d, dayBefore(d)])); return of(['hr', 'awake'], d => near.has(d)) }
    const steps = async (a: string, b: string) => {
      // Only the days with both a band's and Health Connect's are worked out from their points
      const list = await of(['steps', 'steps_hc'], d => d >= a && d <= b), both = new Map<string, Set<string>>()
      for (const x of list) { const [m, d] = x.split('|'); both.set(d, (both.get(d) ?? new Set()).add(m)) }
      return list.filter(x => both.get(x.split('|')[1])!.size > 1)
    }
    switch (url.pathname) {
      case '/api/v1/curves': {
        if (q.get('points') === '0') return none
        const metric = q.get('metric')
        return { keys: (await keys()).filter(x => { const [m, d] = x.split('|'); return (!metric || m === metric) && d >= from && d <= to }), needed: true }
      }
      case '/api/v1/sleeps': {
        if (q.get('all') === '1') return none
        return { keys: await nightsOf((await k.all<StoredSleep>('sleeps')).filter(s => live(s) && s.day >= from && s.day <= to).map(s => s.day)), needed: false }
      }
      case '/api/v1/vitals': {
        const last = new Map<string, string>()
        for (const x of await keys()) { const [m, d] = x.split('|'); if (d > (last.get(m) ?? '')) last.set(m, d) }
        const day = (await k.all<StoredSleep>('sleeps')).filter(live).reduce((d, s) => (s.day > d ? s.day : d), '')
        return { keys: [...(await keys()).filter(x => { const [m, d] = x.split('|'); return last.get(m) === d }), ...(day ? await nightsOf([day]) : [])], needed: false }
      }
      case '/api/v1/daily': return q.get('tz') ? { keys: await steps(from, to), needed: false } : none
      case '/api/v1/activity': { const today = dayOf(Date.now(), q.get('tz') || 'UTC'); return { keys: await steps(shiftDay(today, -7), today), needed: false } }
      default: return none
    }
  }

  /** What weighs of what is asked for, brought when it is not here. */
  async function weigh(k: Kv, path: string) {
    const url = new URL(path, 'http://local')
    const ecg = /^\/api\/v1\/ecg\/([^/]+)$/.exec(url.pathname)
    if (ecg) {
      const id = idNow(decodeURIComponent(ecg[1])), row = await k.get<any>('ecg', id)
      if (live(row) && !row.samples && await k.get('samples', id) === undefined) await bringSamples(k, id)
      return
    }
    const { keys, needed } = await drawnFrom(k, url)
    if (!keys.length) return
    const todo = await lacking(k, keys)
    if (!todo.length) return
    const byMetric = new Map<string, string[]>()
    for (const { key } of todo) { const [m, d] = key.split('|'); byMetric.set(m, [...byMetric.get(m) ?? [], d]) }
    const lots = [...byMetric].flatMap(([metric, days]) => {
      const out: [string, string, string][] = []
      for (const d of [...new Set(days)].sort()) { const last = out[out.length - 1]; if (last && shiftDay(last[1], 30) >= d) last[2] = d; else out.push([metric, d, d]) }
      return out
    })
    const come = Promise.all(lots.map(([metric, a, b]) => bringCurves(k, a, b, metric)))
    // What is here is shown meanwhile; what is not is waited for, when there is someone to answer
    const missing = todo.some(x => !x.here)
    const answers = status.state !== 'offline' && status.state !== 'error' && status.state !== 'refused'
    if (missing && (needed || answers)) { try { await come } catch (e) { if (needed) throw e } }
    else come.then(any => { if (any.some(x => x)) dataChanged() }, () => {})
  }

  // ---------- The api the screens use ----------

  /** What was drawn of the account says; null when it knows nothing of what is asked for, which is not that there is none. */
  async function drafted<T>(k: Kv, l: Local, path: string): Promise<{ is: T } | null> {
    const is = await l.call<any>('GET', path).catch(() => undefined)
    if (is === undefined) return null
    if (path === '/api/v1/profile') return await k.get('meta', 'profile') ? { is } : null
    const says = (x: any): boolean => (Array.isArray(x) ? x.length > 0 : x && typeof x === 'object' ? Object.values(x).some(says) : typeof x === 'number' && x > 0)
    return says(is) || (await kept(user!)).some(x => question(x.path) === question(path)) ? { is } : null
  }

  /** What is made here has its id from here: sent twice (an answer that was lost), it is one. */
  const named = (method: string, path: string, body: any) => {
    if (method !== 'POST' || !body || !/^\/api\/v1\/(measurements|labs|ecg)$/.test(path)) return body
    const id = (x: any) => (x && typeof x === 'object' && !x.id ? { ...x, id: crypto.randomUUID() } : x)
    return Array.isArray(body.measurements) ? { ...body, measurements: body.measurements.map(id) } : id(body)
  }
  /** What a screen asks for by an id that is another one by now. */
  const renamed = (path: string, body: any): [string, any] => (became.size
    ? [path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, idNow), Array.isArray(body?.ids) ? { ...body, ids: body.ids.map(idNow) } : body] : [path, body])

  const call: Call = async <T,>(method: string, wanted: string, given?: unknown): Promise<T> => {
    await opening
    const [k, l, p] = [kv, local, quiet]
    if (!k || !l || !p || !wanted.startsWith('/api/v1/') || !l.has(method, wanted) || NEEDS_SERVER.has(`${method} ${wanted}`)) {
      const answer = await before<T>(method, wanted, given)
      // What only the server does (openGym's weigh-ins, a Zepp Life file) leaves something there to bring
      if (k && method !== 'GET' && wanted.startsWith('/api/v1/')) sync().catch(() => {})
      return answer
    }
    const [path, body] = renamed(wanted, named(method, wanted, given))
    const here = () => change(() => (path === '/api/v1/bands/delete' ? forgetBand(k, body?.device) as Promise<T> : (path === '/api/v1/profile' ? p : l).call<T>(method, path, body)))
    if (!ready) {
      const silent = ['offline', 'error', 'refused'].includes(status.state)
      if (method === 'GET') {
        // Known to be down, the screens don't wait for it
        const first = silent && draft ? await drafted<T>(k, l, path) : null
        if (first) return first.is
        try { const answer = await asked<T>(method, path); heard = true; return answer } catch (e) {
          if (fromServer(e) && e.status !== 401) throw e
          const it = draft ? await drafted<T>(k, l, path) : (await kept(user!)).filter(x => x.path === path).map(x => ({ is: x.data as T }))[0]
          if (it) return it.is
          throw e
        }
      }
      const keeps = ADDS.has(`${method} ${path}`)
      if (!(silent && (keeps || draft))) {
        try {
          const going = asked<T>(method, path, body)
          straight.add(going)
          try { return await going } finally { straight.delete(going); went++ }
        } catch (e) { if (!(keeps || draft) || (fromServer(e) && e.status !== 401)) throw e }
      }
      // No whole copy yet and no server: what is measured meanwhile is kept, and goes up with the first answer. Of what was
      // there, only what was drawn can be changed
      try { return await here() } catch (e) { if (keeps || !(e instanceof ApiError && e.status === 404)) throw e }
      throw new NoAnswer('that is only on the server')
    }
    if (method === 'GET') {
      await weigh(k, path)
      return l.call<T>(method, path)
    }
    return here()
  }

  return {
    call, open, close, forget, sync,
    /** Asked for by the person: what the server said no to is tried again too. */
    retry: () => { refusals.clear(); return sync() },
    /** No network at all, said by the device: no need to try. */
    offline: () => { if (kv && status.state !== 'refused') say({ state: 'offline', http: null }) },
    status: () => status,
    onStatus: (f: () => void) => { onStatus.add(f); return () => { onStatus.delete(f) } },
    /** Goes up each time the server brings something new. */
    version: () => version,
    onData: (f: () => void) => { onData.add(f); return () => { onData.delete(f) } },
  }
}

export type Replica = ReturnType<typeof createReplica>

/** The points that are not in [base], or are not the same there. */
function newPoints(points: Point[], base: Point[] | null | undefined): Point[] {
  const was = new Map(base ?? [])
  return points.filter(([m, v]) => was.get(m) !== v)
}
