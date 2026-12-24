import { describe, expect, test } from 'vitest'
import { compareVersions, isBeta, newestOf, readRelease } from './update.ts'

describe('the updater', () => {
  test('compares versions as numbers, and a beta before its release', () => {
    expect(compareVersions('0.10.0', '0.9.3')).toBe(1)
    expect(compareVersions('v0.2.0', '0.2.0')).toBe(0)
    expect(compareVersions('0.2.0+build.7', '0.2.0')).toBe(0)
    expect(compareVersions('0.2.0', '0.2.1')).toBe(-1)
    expect(compareVersions('0.4.0-beta.1', '0.3.8')).toBe(1)
    expect(compareVersions('0.4.0-beta.2', '0.4.0-beta.1')).toBe(1)
    expect(compareVersions('0.4.0-beta.10', '0.4.0-beta.9')).toBe(1)
    expect(compareVersions('0.4.0', '0.4.0-beta.9')).toBe(1)
    expect(compareVersions('0.4.1-beta.1', '0.4.0')).toBe(1)
    expect(isBeta('0.4.0-beta.1')).toBe(true)
    expect(isBeta('0.4.0')).toBe(false)
  })

  const hash = 'b'.repeat(64)
  const apk = (v: string) => ({ name: 'openHealth.apk', browser_download_url: `https://github.com/x/releases/download/v${v}/openHealth.apk`, size: 9_000_000 })
  const sums = (v: string) => ({ name: 'openHealth.apk.sha256', browser_download_url: `https://github.com/x/releases/download/v${v}/openHealth.apk.sha256` })
  const rel = (v: string, prerelease = false) => ({ tag_name: `v${v}`, prerelease, assets: [apk(v), sums(v)] })

  test('takes the APK and its checksum from a release', () => {
    const r = readRelease({ tag_name: 'v0.3.0', body: 'notes', assets: [sums('0.3.0'), { ...apk('0.3.0'), digest: `sha256:${hash.toUpperCase()}` }] })
    expect(r).toMatchObject({ version: '0.3.0', beta: false, sha256: hash, sha256Url: sums('0.3.0').browser_download_url, size: 9_000_000, notes: 'notes' })
    expect(readRelease(rel('0.3.0'))?.sha256).toBeNull()
    expect(readRelease({ ...rel('0.3.0'), draft: true })).toBeNull()
  })

  test('a release without the APK, or without a tag, is no update', () => {
    expect(readRelease({ tag_name: 'v0.3.0', assets: [sums('0.3.0'), { ...apk('0.3.0'), name: 'openHealth-debug.apk' }] })).toBeNull()
    expect(readRelease({ assets: [apk('0.3.0')] })).toBeNull()
  })

  test('each channel its newest: stable never a beta, beta the newest of all', () => {
    const list = [rel('0.4.0-beta.2', true), rel('0.4.0-beta.1', true), rel('0.3.8'), rel('0.3.7')]
    expect(newestOf(list, false)?.version).toBe('0.3.8')
    expect(newestOf(list, true)?.version).toBe('0.4.0-beta.2')
    // The release after the betas: both channels take it
    const out = [rel('0.4.0'), ...list]
    expect(newestOf(out, false)?.version).toBe('0.4.0')
    expect(newestOf(out, true)?.version).toBe('0.4.0')
    // A beta tagged without GitHub's pre-release mark is still a beta
    expect(newestOf([rel('0.5.0-beta.1'), rel('0.4.0')], false)?.version).toBe('0.4.0')
    expect(newestOf([], true)).toBeNull()
  })
})
