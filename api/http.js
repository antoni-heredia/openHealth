// Small HTTP helpers: JSON answers and bodies with a size limit. The route table is core/routes.ts (the phone's
// standalone mode answers the same routes).

import zlib from 'node:zlib'

export class HttpError extends Error {
  constructor(status, code, message = code, extra = {}) {
    super(message)
    this.status = status
    this.code = code
    this.extra = extra
  }
}

export function json(res, status, body, headers = {}) {
  const data = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(status, {
    ...(data ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    'Cache-Control': 'no-store',
    ...headers,
  })
  res.end(data)
}

/** The JSON body, at most [limit] bytes once unzipped. A body sent with Content-Encoding: gzip is unzipped. */
export async function readJson(req, limit = 256 * 1024) {
  const enc = String(req.headers['content-encoding'] || '').toLowerCase()
  if (enc && enc !== 'identity' && enc !== 'gzip') throw new HttpError(415, 'encoding', 'only gzip bodies are understood')
  const source = enc === 'gzip' ? req.pipe(zlib.createGunzip()) : req
  let size = 0
  const chunks = []
  try {
    for await (const c of source) {
      size += c.length
      if (size > limit) throw new HttpError(413, 'too-large', 'request body too large')
      chunks.push(c)
    }
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(400, 'bad-gzip', 'the body is not valid gzip')
  }
  if (!size) return {}
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (typeof v !== 'object' || v === null) throw new Error()
    return v
  } catch {
    throw new HttpError(400, 'bad-json', 'the body is not JSON')
  }
}

export { router } from '../core/routes.ts'
