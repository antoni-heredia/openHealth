// The phone app updating itself, as openGym's does: the newest GitHub release of its channel against the version
// installed, and its APK downloaded, checked against its SHA-256 and handed to the installer by the native plugin
// (android/…/update/UpdatePlugin.kt). Two channels (docs/RELEASING.md): stable, the releases, for everyone; and beta,
// the pre-releases too, for whoever turns on "I want betas" (You → App). Releases are made by scripts/release.sh.
// GitHub's releases API is public (60 requests an hour per address); the check runs once per app session.

import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { isNative } from './native.ts'

export const REPO = 'antoni-heredia/openHealth'
export const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`
/** Always the latest stable APK (GitHub's "latest" is never a pre-release): the link for a first install. */
export const APK_URL = `${RELEASES_PAGE}/download/openHealth.apk`

interface UpdatePlugin {
  info(): Promise<{ versionName: string; versionCode: number }>
  install(o: { url: string; sha256?: string; sha256Url?: string }): Promise<void>
  forget(): Promise<void>
  addListener(e: 'progress', f: (p: { received: number; total: number }) => void): Promise<PluginListenerHandle>
}
const Native = registerPlugin<UpdatePlugin>('Update')

export interface Release { version: string; beta: boolean; apkUrl: string; sha256: string | null; sha256Url: string | null; size: number | null; notes: string; page: string }
export interface UpdateCheck { installed: string; latest: Release | null; hasUpdate: boolean }

// ---------- The beta channel (on this phone) ----------

const BETAS = 'oh.betas'
export const wantsBetas = () => { try { return localStorage.getItem(BETAS) === 'on' } catch { return false } }
export function setWantsBetas(on: boolean) {
  try { localStorage.setItem(BETAS, on ? 'on' : 'off') } catch { /* private mode */ }
  cached = null
}
/** A version that is a beta: "0.4.0-beta.2". */
export const isBeta = (v: string) => /-beta\.\d+$/.test(v)

// ---------- Versions ----------

/** "1.2.3" or "1.2.3-beta.4" as [1, 2, 3, 4]; a release counts after every beta of it ([1, 2, 3, ∞]). */
function parts(v: string): number[] {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?/.exec(v.trim())
  if (!m) return [0, 0, 0, 0]
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? Number(m[4]) : Infinity]
}

/** "1.2.3" against "1.10.0", or a beta against its release: 1, 0 or −1. A "v" in front and build metadata are left out. */
export function compareVersions(a: string, b: string): number {
  const pa = parts(a.split('+')[0]), pb = parts(b.split('+')[0])
  for (let i = 0; i < 4; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1
  }
  return 0
}

type Asset = { name: string; browser_download_url: string; size?: number; digest?: string | null }
type ApiRelease = { tag_name?: string; body?: string | null; assets?: Asset[]; prerelease?: boolean; draft?: boolean; html_url?: string }

/** A release of the API as what the updater needs: the APK and its checksum, or null when it has no APK. */
export function readRelease(r: ApiRelease): Release | null {
  const version = String(r.tag_name ?? '').replace(/^v/, '')
  const apk = (r.assets ?? []).find(a => a.name === 'openHealth.apk')
  if (!version || !apk || r.draft) return null
  // GitHub gives each asset's digest; the .sha256 beside it is the fallback
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(apk.digest ?? '')?.[1]?.toLowerCase() ?? null
  const sums = (r.assets ?? []).find(a => a.name === 'openHealth.apk.sha256')
  return {
    version, beta: !!r.prerelease || isBeta(version), apkUrl: apk.browser_download_url, sha256: digest,
    sha256Url: sums?.browser_download_url ?? null, size: apk.size ?? null, notes: r.body ?? '', page: r.html_url ?? RELEASES_PAGE,
  }
}

/** The newest release of a channel: stable, only releases; beta, pre-releases too. */
export function newestOf(list: ApiRelease[], betas: boolean): Release | null {
  let best: Release | null = null
  for (const r of list) {
    const rel = readRelease(r)
    if (!rel || (rel.beta && !betas)) continue
    if (!best || compareVersions(rel.version, best.version) > 0) best = rel
  }
  return best
}

/** The releases from GitHub, newest first (the last 30 are plenty: a channel's newest is among them). */
export async function releases(): Promise<ApiRelease[]> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json' } })
  if (res.status === 404) return []
  if (!res.ok) throw new Error(`GitHub ${res.status}`)
  return res.json()
}

let cached: Promise<UpdateCheck> | null = null

/** The installed version against its channel's newest: once per session (a failure is asked again next time). */
export function checkForUpdate(): Promise<UpdateCheck> {
  if (!isNative) return Promise.reject(new Error('not the phone app'))
  cached ??= (async () => {
    const { versionName } = await Native.info()
    const latest = newestOf(await releases(), wantsBetas())
    const hasUpdate = !!latest && compareVersions(latest.version, versionName) > 0
    // Nothing newer: an update downloaded before has gone in, its file is not needed
    if (!hasUpdate) Native.forget().catch(() => {})
    return { installed: versionName, latest, hasUpdate }
  })().catch(e => { cached = null; throw e })
  return cached
}

/** Downloads and installs it; [onProgress] gets 0–1. Rejects with code 'permission' when installing was not allowed. */
export async function installUpdate(r: Release, onProgress?: (share: number) => void): Promise<void> {
  const l = onProgress ? await Native.addListener('progress', p => onProgress(p.total > 0 ? p.received / p.total : 0)) : null
  try {
    await Native.install({ url: r.apkUrl, ...(r.sha256 ? { sha256: r.sha256 } : {}), ...(r.sha256Url ? { sha256Url: r.sha256Url } : {}) })
  } finally {
    await l?.remove()
  }
}

export const installedVersion = () => Native.info().then(i => i.versionName)
