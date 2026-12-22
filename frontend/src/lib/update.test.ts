import { describe, expect, test } from 'vitest'
import { compareVersions, readRelease } from './update.ts'

describe('the updater', () => {
  test('compares versions as numbers, not text', () => {
    expect(compareVersions('0.10.0', '0.9.3')).toBe(1)
    expect(compareVersions('v0.2.0', '0.2.0')).toBe(0)
    expect(compareVersions('0.2.0+build.7', '0.2.0')).toBe(0)
    expect(compareVersions('0.2.0', '0.2.1')).toBe(-1)
    expect(compareVersions('1.0', '0.9.9')).toBe(1)
  })

  const hash = 'b'.repeat(64)
  const apk = { name: 'openHealth.apk', browser_download_url: 'https://github.com/x/releases/download/v0.3.0/openHealth.apk', size: 9_000_000 }
  const sums = { name: 'openHealth.apk.sha256', browser_download_url: 'https://github.com/x/releases/download/v0.3.0/openHealth.apk.sha256' }

  test('takes the APK and its checksum from a release', () => {
    expect(readRelease({ tag_name: 'v0.3.0', body: 'notes', assets: [sums, { ...apk, digest: `sha256:${hash.toUpperCase()}` }] })).toEqual({
      version: '0.3.0', apkUrl: apk.browser_download_url, sha256: hash, sha256Url: sums.browser_download_url, size: 9_000_000, notes: 'notes',
    })
    // No digest from GitHub: the .sha256 beside it
    expect(readRelease({ tag_name: 'v0.3.0', assets: [apk, sums] })?.sha256).toBeNull()
    expect(readRelease({ tag_name: 'v0.3.0', assets: [apk, sums] })?.sha256Url).toBe(sums.browser_download_url)
  })

  test('a release without the APK, or without a tag, is no update', () => {
    expect(readRelease({ tag_name: 'v0.3.0', assets: [sums, { ...apk, name: 'openHealth-debug.apk' }] })).toBeNull()
    expect(readRelease({ assets: [apk] })).toBeNull()
  })
})
