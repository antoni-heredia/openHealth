// openHealth's api: one node:http server, routes as keys of one object (as in openGym and openRunning).
// docs/ARCHITECTURE.md#the-server. The spec of every route is api/openapi.yaml.

import http from 'node:http'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './config.js'
import { openDb, startSnapshots } from './db.js'
import { HttpError, json, router } from './http.js'
import { createAuth } from './auth.js'
import { createProfile } from './profile.js'
import { createMeasurements } from './measurements.js'
import { createSessions } from './sessions.js'
import { createLabs } from './labs.js'
import { createEcg } from './ecg.js'
import { createVitals } from './vitals.js'
import { createLinks } from './links.js'
import { createImports } from './imports.js'
import { createSync } from './sync.js'
import { createRecovery } from './recovery.js'
import { createAdmin } from './admin.js'
import { createPasskeys } from './passkeys.js'
import { createPasswords } from './passwords.js'

// The release's version (scripts/release.sh writes it into api/package.json): the phone app asks it at /api/health
export const VERSION = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version

export function createApp(config = loadConfig(), { db = openDb(config.dataDir), webauthn, fetch, pdfToText } = {}) {
  const auth = createAuth({ db, config, ...(webauthn ? { webauthn } : {}) })
  const profile = createProfile({ db, auth })
  const recovery = createRecovery({ db, config, auth })
  const admin = createAdmin({ db, config, auth })
  const passkeys = createPasskeys({ db, config, auth })
  const passwords = createPasswords({ db, config, auth })
  const measurements = createMeasurements({ db, auth, profile })
  const sessions = createSessions({ db, auth, profile })
  const labs = createLabs({ db, auth, ...(pdfToText ? { toText: pdfToText } : {}) })
  const ecg = createEcg({ db, auth, config })
  const vitals = createVitals({ db, auth })
  const imports = createImports({ db, auth })
  const sync = createSync({ db, auth, measurements, sessions, labs, ecg, vitals })
  const links = createLinks({ db, auth, measurements, ...(fetch ? { fetch } : {}) })

  const routes = {
    'GET /api/health': async (_req, res) => json(res, 200, { ok: true, version: VERSION }),
    'GET /api/config': async (_req, res) => json(res, 200, { inviteOnly: auth.needsInvite(), passwordLogin: config.passwordLogin }),
    ...auth.routes,
    ...recovery.routes,
    ...admin.routes,
    ...passkeys.routes,
    ...passwords.routes,
    ...profile.routes,
    ...measurements.routes,
    ...sessions.routes,
    ...labs.routes,
    ...ecg.routes,
    ...vitals.routes,
    ...links.routes,
    ...imports.routes,
    ...sync.routes,
  }
  const match = router(routes)

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x')
    let path = url.pathname
    if (config.basePath && (path === config.basePath || path.startsWith(config.basePath + '/'))) path = path.slice(config.basePath.length) || '/'
    try {
      const m = match(req.method, path)
      if (!m) throw new HttpError(404, 'not-found', 'no such route')
      if (m.methodNotAllowed) throw new HttpError(405, 'method', 'method not allowed')
      auth.checkOrigin(req)
      await m.handler(req, res, m.params, url)
    } catch (e) {
      if (res.headersSent) return res.destroy()
      if (e instanceof HttpError) {
        const headers = e.extra?.retryAfter ? { 'Retry-After': String(e.extra.retryAfter) } : {}
        return json(res, e.status, { error: e.message, code: e.code, ...e.extra }, headers)
      }
      console.error(req.method, path, e)
      json(res, 500, { error: 'something went wrong on the server', code: 'server' })
    }
  }

  return { handle, routes: match.keys, db, auth }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = loadConfig()
  const app = createApp(config)
  startSnapshots(app.db, config.dataDir)
  const server = http.createServer(app.handle)
  server.listen(config.port, () => console.log(`openHealth api ${VERSION} on :${config.port}, origin ${config.origin}`))
  const stop = () => server.close(() => { app.db.close(); process.exit(0) })
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}
