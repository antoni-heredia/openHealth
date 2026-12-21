// The api the screens use: the server the page came from, with the session cookie. The phone app (v0.2) adds the
// paired server with a bearer token, and its standalone mode, behind the same calls. The types are endpoints.ts.

import { basePath } from './router.ts'
import { ApiError, makeApi } from './endpoints.ts'

export * from './endpoints.ts'

async function serverCall<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(basePath() + path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { /* not JSON: an error page from a proxy */ }
  if (!res.ok) throw new ApiError(res.status, data?.code ?? 'error', data?.error ?? `HTTP ${res.status}`, data?.field)
  return data as T
}

export const api = makeApi(serverCall)
/** Where pairing and proofs go: the server (the same as api until the phone has a mode of its own). */
export const serverApi = api
