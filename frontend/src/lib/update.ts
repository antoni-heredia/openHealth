// The phone app updating itself, as openGym's does: the latest GitHub release against the version installed, and its
// APK downloaded, checked against its SHA-256 and handed to the installer by the native plugin
// (android/…/update/UpdatePlugin.kt). Releases are made by scripts/android.sh release. GitHub's releases API is public
// (60 requests an hour per address); the check runs once per app session.

import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { isNative } from './native.ts'

export const REPO = 'antoni-heredia/openHealth'
export const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`
/** Always the latest APK: every release names it the same. The link to give for a first install. */
export const APK_URL = `${RELEASES_PAGE}/download/openHealth.apk`

interface UpdatePlugin {
  info(): Promise<{ versionName: string; versionCode: number }>
  install(o: { url: string; sha256?: string; sha256Url?: string }): Promise<void>
  forget(): Promise<void>
  addListener(e: 'progress', f: (p: { received: number; total: number }) => void): Promise<PluginListenerHandle>
}
const Native = registerPlugin<UpdatePlugin>('Update')

export interface Release { version: string; apkUrl: string; sha256: string | null; sha256Url: string | null; size: number | null; notes: string }
export interface UpdateCheck { installed: string; latest: Release | null; hasUpdate: boolean }

/** "1.2.3" against "1.10.0": 1, 0 or −1. A "v" in front and build metadata are left out. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('+')[0].split('.').map(Number)
  const pb = b.replace(/^v/, '').split('+')[0].split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d > 0 ? 1 : -1
  }
  return 0
}

type Asset = { name: string; browser_download_url: string; size?: number; digest?: string | null }

/** A release of the API as what the updater needs: the APK and its checksum, or null when it has no APK. */
export function readRelease(r: { tag_name?: string; body?: string | null; assets?: Asset[] }): Release | null {
  const version = String(r.tag_name ?? '').replace(/^v/, '')
  const apk = (r.assets ?? []).find(a => a.name === 'openHealth.apk')
  if (!version || !apk) return null
  // GitHub gives each asset's digest; the .sha256 beside it is the fallback
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(apk.digest ?? '')?.[1]?.toLowerCase() ?? null
  const sums = (r.assets ?? []).find(a => a.name === 'openHealth.apk.sha256')
  return { version, apkUrl: apk.browser_download_url, sha256: digest, sha256Url: sums?.browser_download_url ?? null, size: apk.size ?? null, notes: r.body ?? '' }
}

let cached: Promise<UpdateCheck> | null = null

/** The installed version against the latest release: once per session (a failure is asked again next time). */
export function checkForUpdate(): Promise<UpdateCheck> {
  if (!isNative) return Promise.reject(new Error('not the phone app'))
  cached ??= (async () => {
    const { versionName } = await Native.info()
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
    if (res.status === 404) return { installed: versionName, latest: null, hasUpdate: false }
    if (!res.ok) throw new Error(`GitHub ${res.status}`)
    const latest = readRelease(await res.json())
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
