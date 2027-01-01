// The api the screens use. With a server (the one a browser came from, or the one the phone app is paired with), the
// device's copy of the account, kept in step with it (lib/replica.ts). In the phone app's standalone mode, the phone
// itself (lib/local.ts). Both answer the server's own routes. The types are endpoints.ts.

import { CapacitorHttp } from '@capacitor/core'
import { basePath } from './router.ts'
import { isNative, mode, server, setToken, token } from './lib/native.ts'
import { ApiError, fromServer, makeApi, NoAnswer, type Call, type User } from './endpoints.ts'
import type { Kept } from './lib/kept.ts'
import { indexedDbKv } from './lib/kv.ts'
import { createLocal } from './lib/local.ts'
import { createReplica } from './lib/replica.ts'
import { sendAgainFrom } from './lib/healthSent.ts'

export * from './endpoints.ts'

// How long one request may take before it counts as no answer, as in openGym: a connection that goes nowhere (a login
// page in a hotel, a phone between two networks) never ends by itself
const WAIT_GET_MS = 20_000
const WAIT_MS = 60_000
/** The server asks another app, or reads a file: as long as the web server in front of it waits. */
const WAIT_LONG_MS = 300_000
const waitFor = (method: string, path: string) => (method !== 'GET' ? (/^\/api\/v1\/(import|links|labs\/read)/.test(path) ? WAIT_LONG_MS : WAIT_MS)
  // The whole account, or what weighs of it, over a slow connection
  : path === '/api/v1/sync' ? 2 * WAIT_MS : /^\/api\/v1\/(curves\?|ecg\/)/.test(path) ? WAIT_MS : WAIT_GET_MS)

async function within<T>(ms: number, ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController()
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new Error('the server did not answer in time')); ctl.abort() }, ms) })
  try { return await Promise.race([ask(ctl.signal), late]) } catch (e) {
    throw new NoAnswer(e instanceof Error ? e.message : String(e))
  } finally { clearTimeout(timer!) }
}

/**
 * In a browser: same origin, the session cookie. In the phone app: the paired server, with its bearer token
 * (lib/native.ts); /api/me hands back a renewed one now and then.
 */
async function serverCall<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = body !== undefined ? { 'Content-Type': 'application/json' } : {}
  const wait = waitFor(method, path)
  let status: number
  let data: any = null
  let ours = true
  const read = (text: string) => { try { data = text ? JSON.parse(text) : null } catch { ours = false } }
  if (isNative) {
    const tk = token()
    if (tk) headers.Authorization = `Bearer ${tk}`
    // Native HTTP: the app's own origin is not the server's, and this way there is no CORS to configure
    const r = await within(wait, () => CapacitorHttp.request({ url: (server() ?? '') + path, method, headers, data: body, connectTimeout: wait, readTimeout: wait }))
    status = r.status
    if (typeof r.data === 'string') read(r.data)
    else data = r.data
  } else {
    const [s, text] = await within(wait, async signal => {
      const res = await fetch(basePath() + path, { method, credentials: 'same-origin', headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal })
      return [res.status, await res.text()] as const
    })
    status = s
    read(text)
  }
  // Not the server but something in front of it: a proxy's error while the server is down, a login page
  if (!ours || (status >= 400 && !data?.code)) throw new ApiError(status, 'bad-response', `HTTP ${status}`)
  if (status < 200 || status >= 300) throw new ApiError(status, data?.code ?? 'error', data?.error ?? `HTTP ${status}`, data?.field)
  if (isNative && data?.token && path === '/api/me') setToken(data.token)
  return data as T
}

/** The phone's own storage (also what a band gave and is not saved yet, lib/bands.ts, and the server's last answers). */
export const kv = indexedDbKv('openhealth', isNative)
export const local = createLocal(kv)

// ---------- The server's last answers, for what the copy of the account doesn't have ----------

const CACHE_MAX = 100

async function remember(path: string, data: unknown) {
  // A renewed token is not kept twice
  const clean = data && typeof data === 'object' && 'token' in data ? (({ token: _, ...rest }) => rest)(data as Record<string, unknown>) : data
  await kv.put('cache', path, { at: Date.now(), data: clean })
  const all = await kv.keys('cache')
  if (all.length <= CACHE_MAX) return
  const entries = await Promise.all(all.map(async k => [k, (await kv.get<{ at: number }>('cache', k))?.at ?? 0] as const))
  for (const [k] of entries.sort((a, b) => a[1] - b[1]).slice(0, entries.length - CACHE_MAX)) await kv.del('cache', k)
}

/** What a screen is made of without the account's copy; who the other people on the server are is not kept. */
const KEPT = /^\/api\/(me$|config$|v1\/)/

/** The server, and what it answers is kept. */
const keeping: Call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  const data = await serverCall<T>(method, path, body)
  if (method === 'GET' && (isNative ? KEPT.test(path) : path === '/api/config')) remember(path, data).catch(() => {})
  return data
}

/** What is kept of that account; nothing when it is another one's, or nobody knows whose. */
async function keptOf(userId: string): Promise<Kept[]> {
  const me = await kv.get<{ data: { user?: User } }>('cache', '/api/me')
  if (me?.data.user?.id !== userId) return []
  const paths = await kv.keys('cache')
  return (await Promise.all(paths.map(async path => ({ path, ...(await kv.get<Omit<Kept, 'path'>>('cache', path))! })))).filter(x => x.at)
}

/**
 * What the server said last time when it cannot be reached (no answer, or a proxy's error): what the instance offers, the
 * apps it reads and, on a phone, everything it read until its copy of the account is whole.
 */
const serverOrKept: Call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  try { return await keeping<T>(method, path, body) } catch (e) {
    if (method !== 'GET' || fromServer(e)) throw e
    const kept = await kv.get<{ data: T }>('cache', path).catch(() => undefined)
    if (kept) return kept.data
    throw e
  }
}

export const forgetCache = () => kv.clear('cache')

/** When the server answered for the last time something that was kept; null with nothing kept. */
export const lastAnswer = async () => (await kv.all<{ at: number }>('cache')).reduce<number | null>((last, x) => Math.max(last ?? 0, x.at), null)

// ---------- The copy of the account ----------

/** A browser tab keeps the points and samples it has shown; the phone app and the installed web app bring them all. */
const installed = () => isNative || matchMedia('(display-mode: standalone)').matches

export const replica = createReplica({
  open: userId => indexedDbKv(`openhealth-${userId}`, isNative),
  remote: serverCall,
  before: serverOrKept,
  ask: keeping,
  kept: keptOf,
  everything: installed,
  arriving: oldest => { if (isNative) sendAgainFrom(oldest) },
  // Only over https (and in the phone app) can tabs wait for each other; elsewhere each tab keeps its own order
  ...(globalThis.navigator?.locks ? { alone: <T,>(name: string, f: () => Promise<T>) => navigator.locks.request(`openhealth ${name}`, f) as Promise<T> } : {}),
})

const POLL_MS = 30_000
if (typeof window !== 'undefined') {
  const look = () => { if (document.visibilityState === 'visible' && replica.status().state !== 'none') replica.sync().catch(() => {}) }
  document.addEventListener('visibilitychange', look)
  window.addEventListener('online', look)
  window.addEventListener('offline', () => replica.offline())
  setInterval(() => { if (replica.status().state !== 'refused') look() }, POLL_MS)
}

/** Who is signed in, kept on the device: the app opens with it before (and without) the server. */
const USER = 'oh.user'
export function knownUser(): User | null {
  try { return JSON.parse(localStorage.getItem(USER) || 'null') } catch { return null }
}
export const rememberUser = (u: User | null) => { if (u) localStorage.setItem(USER, JSON.stringify(u)); else localStorage.removeItem(USER) }

// ---------- Who answers ----------

/** What the phone kept on its own is going to an account: what comes meanwhile (a band, Health Connect) waits to know where to. */
let moving: Promise<unknown> | null = null
const under = new Set<Promise<unknown>>()
export async function whileMoving<T>(f: () => Promise<T>): Promise<T> {
  while (moving) await moving.catch(() => {})
  const all = Promise.allSettled([...under]).then(f)
  moving = all
  try { return await all } finally { moving = null }
}
const here: Call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  while (moving) await moving.catch(() => {})
  const answer = isNative && mode() === 'local' ? local.call<T>(method, path, body) : replica.call<T>(method, path, body)
  under.add(answer)
  try { return await answer } finally { under.delete(answer) }
}

/** The server, whatever mode the phone is in (pairing, moving data). */
export const serverApi = makeApi(serverOrKept)
/** Who this device is for the server, asked now: an old answer doesn't count. */
export const askServer = () => serverCall<{ user: User }>('GET', '/api/me')
/** The copy of the account, also while the phone is still on its own (joining it). */
export const accountApi = makeApi(replica.call)
/** The phone's own storage. */
export const localApi = makeApi(local.call)
/** What everything uses: the phone itself in standalone mode, else the copy of the server's account. */
export const api = makeApi(here)
