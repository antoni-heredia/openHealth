// The api the screens use. In a browser, the server it came from. In the phone app, the paired server or, in
// standalone mode, the phone itself (lib/local.ts), which answers the same routes. The types are endpoints.ts.

import { CapacitorHttp } from '@capacitor/core'
import { basePath } from './router.ts'
import { isNative, mode, server, setToken, token } from './lib/native.ts'
import { ApiError, makeApi, type Call } from './endpoints.ts'
import { indexedDbKv } from './lib/kv.ts'
import { createLocal } from './lib/local.ts'

export * from './endpoints.ts'

/**
 * In a browser: same origin, the session cookie. In the phone app: the paired server, with its bearer token
 * (lib/native.ts); /api/me hands back a renewed one now and then.
 */
async function serverCall<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = body !== undefined ? { 'Content-Type': 'application/json' } : {}
  let status: number
  let data = null
  if (isNative) {
    const tk = token()
    if (tk) headers.Authorization = `Bearer ${tk}`
    // Native HTTP: the app's own origin is not the server's, and this way there is no CORS to configure
    const r = await CapacitorHttp.request({ url: (server() ?? '') + path, method, headers, data: body })
    status = r.status
    data = typeof r.data === 'string' ? (() => { try { return r.data ? JSON.parse(r.data) : null } catch { return null } })() : r.data
  } else {
    const res = await fetch(basePath() + path, {
      method, credentials: 'same-origin', headers, body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    status = res.status
    const text = await res.text()
    try { data = text ? JSON.parse(text) : null } catch { /* not JSON: an error page from a proxy */ }
  }
  if (status < 200 || status >= 300) throw new ApiError(status, data?.code ?? 'error', data?.error ?? `HTTP ${status}`, data?.field)
  if (isNative && data?.token && path === '/api/me') setToken(data.token)
  return data as T
}

/** The phone's storage (also what a band gave and is not saved yet: lib/bands.ts). */
export const kv = indexedDbKv()
export const local = createLocal(kv)

// ---------- The server's last answers, for when the phone can't reach it ----------

const CACHE_MAX = 100

async function remember(path: string, data: unknown) {
  const clean = data && typeof data === 'object' && 'token' in data ? (({ token: _, ...rest }) => rest)(data as Record<string, unknown>) : data
  await kv.put('cache', path, { at: Date.now(), data: clean })
  const all = await kv.keys('cache')
  if (all.length <= CACHE_MAX) return
  const entries = await Promise.all(all.map(async k => [k, (await kv.get<{ at: number }>('cache', k))?.at ?? 0] as const))
  for (const [k] of entries.sort((a, b) => a[1] - b[1]).slice(0, entries.length - CACHE_MAX)) await kv.del('cache', k)
}

/** The phone with a server: what it read last time when there is no connection at all (an error answer is passed on). */
const phoneServerCall: Call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  if (method !== 'GET') return serverCall<T>(method, path, body)
  try {
    const data = await serverCall<T>(method, path, body)
    remember(path, data).catch(() => {})
    return data
  } catch (e) {
    if (e instanceof ApiError) throw e
    const kept = await kv.get<{ data: T }>('cache', path).catch(() => undefined)
    if (kept) return kept.data
    throw e
  }
}

export const forgetCache = () => kv.clear('cache')

/** The server, whatever mode the phone is in (pairing, moving data). */
export const serverApi = makeApi(isNative ? phoneServerCall : serverCall)
/** The phone's own storage. */
export const localApi = makeApi(local.call)
/** What the screens use: the phone itself in standalone mode, else the server. */
export const api = makeApi((m, p, b) => (isNative && mode() === 'local' ? local.call(m, p, b) : isNative ? phoneServerCall(m, p, b) : serverCall(m, p, b)))
