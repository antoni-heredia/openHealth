// Settings from the environment (docs/SELF_HOSTING.md#settings). Read once at start.

import path from 'node:path'

const env = process.env
const flag = (v, dflt) => (v === undefined || v === '' ? dflt : /^(1|true|yes|on)$/i.test(v))

export function loadConfig(over = {}) {
  const e = { ...env, ...over }
  const origin = (e.ORIGIN || 'http://localhost:8110').replace(/\/+$/, '')
  let url
  try { url = new URL(origin) } catch { throw new Error(`ORIGIN is not a URL: ${origin}`) }
  const basePath = (e.BASE_PATH || '').replace(/\/+$/, '')
  if (basePath && !/^\/[\w.-]+(\/[\w.-]+)*$/.test(basePath)) throw new Error(`BASE_PATH must look like /health: ${basePath}`)
  return {
    origin,
    // Passkeys are bound to this host, and later the sign-in of the other apps too (OpenID Connect): set it once
    rpId: url.hostname,
    rpName: 'openHealth',
    secure: url.protocol === 'https:',
    port: Number(e.PORT || 3000),
    dataDir: path.resolve(e.DATA_DIR || './data'),
    basePath,
    inviteOnly: flag(e.INVITE_ONLY, true),
    passwordLogin: flag(e.PASSWORD_LOGIN, false),
    trustProxy: flag(e.TRUST_PROXY, true),
    sessionDays: Number(e.SESSION_DAYS || 90),
  }
}
