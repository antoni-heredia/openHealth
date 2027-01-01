// A phone that is a browser: the app believes it is in Capacitor, and what its native plugins would do (Bluetooth, Health
// Connect, the requests to the server) is answered from here, in Node. For scripts/try-band.mjs and scripts/try-offline.mjs.

import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { FakeH59 } from '../core/bands/fake.ts'
import { bytesHex, hexBytes } from '../core/gatt.ts'

export const URL = process.env.OH_URL ?? 'http://localhost:8112'
export const OUT = process.env.OH_OUT ?? '/out'
const THEME = process.env.OH_THEME ?? 'dark'
const LANG = process.env.OH_LANG ?? 'es-ES'
const INVITE = process.env.OH_INVITE ?? ''
fs.mkdirSync(OUT, { recursive: true })

/** In the page, before the app: Capacitor finds a phone. */
function phone(names) {
  const listeners = new Map()
  let next = 1
  window.androidBridge = { postMessage() {} }
  window.Capacitor = {
    PluginHeaders: Object.entries(names).map(([name, methods]) => ({
      name, methods: [...methods.map(m => ({ name: m, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'promise' }],
    })),
    async nativePromise(plugin, method, options) {
      if (method === 'removeListener') { listeners.delete(options.callbackId); return }
      const r = await window.__native(plugin, method, options ?? {})
      if (r?.rejected) throw Object.assign(new Error(r.rejected), { code: r.rejected })
      return r?.value
    },
    async nativeCallback(plugin, method, options, f) { const id = String(next++); listeners.set(id, { key: `${plugin}.${options.eventName}`, f }); return id },
  }
  window.__emit = (key, data) => { for (const l of [...listeners.values()]) if (l.key === key) l.f(data) }
}
const PLUGINS = {
  Ble: ['status', 'checkPermissions', 'requestPermissions', 'startScale', 'stopScale', 'readMonitor', 'cancelMonitor'], Gatt: ['scan', 'stopScan', 'connect', 'disconnect', 'subscribe', 'read', 'write'],
  Health: ['status', 'requestAccess', 'read', 'daily', 'stepCurve', 'requestWrite', 'write', 'removeNights', 'wipe'], Update: ['info'], Share: [], Scan: [], CapacitorHttp: ['request'],
}

export const browser = await chromium.launch()
export const failures = []

/**
 * A phone with its own storage and band. [token]: a session of the server at [url], or null for the phone on its own. [app]:
 * where the app's own files come from.
 */
export async function open({ token = null, radio = {}, url = URL, app = URL } = {}) {
  const context = await browser.newContext({ viewport: { width: 400, height: 860 }, deviceScaleFactor: 2, hasTouch: true, colorScheme: THEME, locale: LANG, timezoneId: 'Europe/Madrid', permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
  page.on('pageerror', e => failures.push(`page error: ${e.message}`))
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) failures.push(`console: ${m.text()}`) })
  const world = { band: new FakeH59({ now: Date.now }), near: true, online: true, cutAfter: Infinity, connections: 0, heard: new Set(), ...radio }
  const emit = (key, data) => page.evaluate(([k, d]) => window.__emit(k, d), [key, data]).catch(() => {})
  let connected = false
  const hc = world.hc = { granted: false, writes: [], held: new Map(), refuse: null }
  // In order: as the phone's Bluetooth does
  let queue = Promise.resolve()
  const tell = (char, bytes) => { if (connected && world.heard.has(char)) queue = queue.then(() => emit('Gatt.notify', { char, data: bytesHex(bytes) })) }
  const answer = {
    'Ble.status': () => ({ bluetooth: 'on' }), 'Ble.checkPermissions': () => ({ bluetooth: 'granted' }), 'Ble.requestPermissions': () => ({ bluetooth: 'granted' }),
    // The scale's advertisements ([world.scale], hex) and the monitor's records ([world.monitor])
    'Ble.startScale': () => { (world.scale ?? []).forEach((data, i) => setTimeout(() => emit('Ble.scale', { address: 'C8:47:8C:00:00:01', name: 'MIBFS', data, at: Date.now() }), 200 * (i + 1))) },
    'Ble.readMonitor': () => ({ address: 'AA:BB:CC:00:00:09', name: 'BP', records: world.monitor ?? [] }),
    'Health.status': () => ({ available: 'yes', granted: hc.granted, history: true, activity: true, writes: hc.writes }), 'Update.info': () => ({ versionName: '99.0.0', versionCode: 99 }),
    'Health.read': () => ({ weight: [], fat: [], bp: [], restingHr: [], spo2: [], sessions: [] }), 'Health.daily': () => ({ days: [] }), 'Health.stepCurve': () => ({ points: world.steps ?? [] }),
    'Health.requestAccess': () => { hc.granted = true; hc.writes = ['weight', 'fat', 'bp']; return { granted: true, history: true, activity: true } },
    'Health.requestWrite': o => { hc.writes = [...new Set([...hc.writes, ...o.kinds.filter(k => k !== hc.refuse)])]; return { writes: hc.writes } },
    'Health.write': o => { for (const r of o.records) hc.held.set(r.id, r); return { saved: o.records.length } },
    'Health.removeNights': o => { for (const id of o.ids) hc.held.delete(id) },
    'Health.wipe': o => { for (const [id, r] of hc.held) if (o.kinds.includes(r.type)) hc.held.delete(id) },
    async 'CapacitorHttp.request'(o) {
      if (!o.url.startsWith(url)) return { status: 404, data: null, headers: {} }
      if (!world.online) throw 'network'
      const r = await fetch(o.url, { method: o.method, headers: o.headers, body: o.data === undefined || o.data === null ? undefined : JSON.stringify(o.data) })
      return { status: r.status, data: await r.text(), headers: {} }
    },
    'Gatt.scan'(o) {
      setTimeout(() => emit('Gatt.found', { address: 'AA:BB:CC:00:00:01', name: '', rssi: -81, services: [] }), 150)
      setTimeout(() => emit('Gatt.found', { address: 'AA:BB:CC:00:00:02', name: 'Televisor', rssi: -70, services: [] }), 200)
      if (world.near) setTimeout(() => emit('Gatt.found', { address: 'AA:BB:CC:00:1A:2B', name: world.name ?? world.band.name, rssi: -52, services: [world.band.channels[0].uuid] }), 400)
      setTimeout(() => emit('Gatt.scanned', {}), Math.min(2500, o.seconds * 1000))
    },
    'Gatt.stopScan': () => {},
    async 'Gatt.connect'(o) {
      if (!world.near) { await new Promise(r => setTimeout(r, 300)); throw 'timeout' }
      connected = true; world.connections++; world.heard.clear()
      return { address: o.address, name: world.band.name, mtu: 247, services: world.band.channels }
    },
    'Gatt.disconnect': async () => { if (connected) { connected = false; await emit('Gatt.gone', { status: -1 }) } },
    'Gatt.subscribe': o => { world.heard.add(o.char); if (o.char === world.band.channels[0].chars[1]) world.band.listen(tell) },
    'Gatt.read': async o => ({ data: bytesHex(await world.band.read(o.char)) }),
    async 'Gatt.write'(o) {
      if (!connected) throw 'disconnected'
      if (--world.cutAfter < 0) { connected = false; await emit('Gatt.gone', { status: 8 }); throw 'disconnected' }
      await world.band.write(o.char, hexBytes(o.data))
    },
  }
  await page.exposeFunction('__native', async (plugin, method, options) => {
    try { return { value: await answer[`${plugin}.${method}`]?.(options) } } catch (e) { return { rejected: typeof e === 'string' ? e : 'failed' } }
  })
  await page.addInitScript(phone, PLUGINS)
  await page.addInitScript(([t, u]) => {
    if (localStorage.getItem('oh.mode')) return
    localStorage.setItem('oh.mode', t ? 'server' : 'local')
    if (t) { localStorage.setItem('oh.token', t); localStorage.setItem('oh.server', u) }
  }, [token, url])
  const settings = () => page.evaluate(() => JSON.parse(localStorage.getItem('oh.phone') || '{}').band)
  const waiting = () => page.evaluate(() => new Promise(r => { const q = indexedDB.open('openhealth'); q.onsuccess = () => { const c = q.result.transaction('bandOutbox').objectStore('bandOutbox').count(); c.onsuccess = () => { q.result.close(); r(c.result) } } }))
  /** Nothing is left waiting: the last of it is sent just after the band counts as read. */
  const emptied = async () => { for (let i = 0; i < 50 && await waiting(); i++) await page.waitForTimeout(100); assert.equal(await waiting(), 0) }
  const go = async path => { await page.goto(app + path); await page.waitForTimeout(700) }
  const shot = async (name, full = true) => { await page.waitForTimeout(350); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }) }
  const read = async (ms = 40_000) => { const from = Date.now(); while (Date.now() - from < ms) { const b = await settings(); if (b?.lastRead && b.lastRead >= from - 60_000) return b; await page.waitForTimeout(250) } throw new Error('the band was not read') }
  // Fingers on the glass, all at once: each one's places, from where it touches to where it is let go
  const glass = await context.newCDPSession(page)
  const touch = async (fingers, { steps = 14, before = async () => {} } = {}) => {
    const at = k => fingers.map(([a, b], id) => ({ id, x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k }))
    await glass.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
    for (let i = 1; i <= steps; i++) { await glass.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / steps) }); await page.waitForTimeout(16) }
    await before()
    await glass.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  return { page, world, settings, waiting, emptied, go, shot, read, touch, close: () => context.close() }
}

export async function step(name, f) {
  try { await f(); console.log('ok    ' + name) } catch (e) { failures.push(`${name}: ${e.message}`); console.log('FAIL  ' + name + '\n      ' + e.message.split('\n').slice(0, 12).join('\n      ')) }
}
export const row = (page, text) => page.locator('.row', { hasText: text }).first()

/** A new account there; answers a device's token. */
export const account = async (name, url = URL, invite = INVITE) => {
  const r = await fetch(url + '/api/register/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ handle: name, password: 'una frase larga de prueba', invite, device: true }) })
  const b = await r.json()
  assert.ok(b.token, JSON.stringify(b))
  return b.token
}

export async function finish() {
  await browser.close()
  if (failures.length) { console.log('\n' + failures.length + ' failed:\n' + failures.join('\n')); process.exit(1) }
}
