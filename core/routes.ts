// The route table, matched on method and path as in openGym ("GET /api/v1/workouts/:id"): the server's and the
// phone's standalone mode (frontend/src/lib/local.ts) answer the same routes.

export type Params = Record<string, string>

/** Compiles { 'GET /a/:id': handler } into a matcher: (method, path) → { handler, params } | null. */
export function router<H>(routes: Record<string, H>) {
  const table = Object.entries(routes).map(([key, handler]) => {
    const [method, pattern] = key.split(' ')
    const parts = pattern.split('/').filter(Boolean)
    return { key, method, parts, handler }
  })
  const match = (method: string, path: string): { handler: H; params: Params; key: string } | { methodNotAllowed: true } | null => {
    const segs = path.split('/').filter(Boolean)
    let pathOnly = false
    for (const r of table) {
      if (r.parts.length !== segs.length) continue
      const params: Params = {}
      let ok = true
      for (let i = 0; i < segs.length; i++) {
        const p = r.parts[i]
        if (p.startsWith(':')) {
          try { params[p.slice(1)] = decodeURIComponent(segs[i]) } catch { ok = false; break }
        } else if (p !== segs[i]) { ok = false; break }
      }
      if (!ok) continue
      if (r.method === method) return { handler: r.handler, params, key: r.key }
      pathOnly = true
    }
    return pathOnly ? { methodNotAllowed: true } : null
  }
  match.keys = table.map(r => r.key)
  return match
}

/** The map both answer GET /api/config with unless the server sets MAP_STYLE_URL. */
export const DEFAULT_MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty'
