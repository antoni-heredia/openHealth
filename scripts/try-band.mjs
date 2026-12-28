// The phone app in a browser with a band made of code (core/bands/fake.ts) at the other end of the Bluetooth: the real
// screens and drivers, without a phone or a band. Run by scripts/try-band.sh against the test copy; its screenshots and
// what failed come out of there. The native plugins are answered from here, in Node.

import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { FakeH59 } from '../core/bands/fake.ts'
import { FakeUltra } from '../core/bands/fakeUltra.ts'
import { bytesHex, hexBytes } from '../core/gatt.ts'

const URL = process.env.OH_URL ?? 'http://localhost:8112'
const OUT = process.env.OH_OUT ?? '/out'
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
  Ble: ['status', 'checkPermissions', 'requestPermissions'], Gatt: ['scan', 'stopScan', 'connect', 'disconnect', 'subscribe', 'read', 'write'],
  Health: ['status'], Update: ['info'], Share: [], Scan: [], CapacitorHttp: ['request'],
}

const browser = await chromium.launch()
const failures = []

/** A phone with its own storage and band; [server]: a session's token, or null for the phone on its own. */
async function open({ token = null, radio = {}, url = URL } = {}) {
  const context = await browser.newContext({ viewport: { width: 400, height: 860 }, deviceScaleFactor: 2, colorScheme: THEME, locale: LANG, timezoneId: 'Europe/Madrid', permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await context.newPage()
  page.on('pageerror', e => failures.push(`page error: ${e.message}`))
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) failures.push(`console: ${m.text()}`) })
  const world = { band: new FakeH59({ now: Date.now }), near: true, online: true, cutAfter: Infinity, connections: 0, heard: new Set(), ...radio }
  const emit = (key, data) => page.evaluate(([k, d]) => window.__emit(k, d), [key, data]).catch(() => {})
  let connected = false
  // In order: as the phone's Bluetooth does
  let queue = Promise.resolve()
  const tell = (char, bytes) => { if (connected && world.heard.has(char)) queue = queue.then(() => emit('Gatt.notify', { char, data: bytesHex(bytes) })) }
  const answer = {
    'Ble.status': () => ({ bluetooth: 'on' }), 'Ble.checkPermissions': () => ({ bluetooth: 'granted' }), 'Ble.requestPermissions': () => ({ bluetooth: 'granted' }),
    'Health.status': () => ({ available: 'yes', granted: false }), 'Update.info': () => ({ versionName: '99.0.0', versionCode: 99 }),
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
  const go = async path => { await page.goto(URL + path); await page.waitForTimeout(700) }
  const shot = async (name, full = true) => { await page.waitForTimeout(350); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }) }
  const read = async (ms = 40_000) => { const from = Date.now(); while (Date.now() - from < ms) { const b = await settings(); if (b?.lastRead && b.lastRead >= from - 60_000) return b; await page.waitForTimeout(250) } throw new Error('the band was not read') }
  return { page, world, settings, waiting, go, shot, read, close: () => context.close() }
}

async function step(name, f) {
  try { await f(); console.log('ok    ' + name) } catch (e) { failures.push(`${name}: ${e.message}`); console.log('FAIL  ' + name + '\n      ' + e.message.split('\n').slice(0, 12).join('\n      ')) }
}
const row = (page, text) => page.locator('.row', { hasText: text }).first()

async function add(p) {
  await p.go('/you/band')
  await row(p.page, 'H59_1A2B').click()
  return p.read()
}

const alone = await open()
await step('a band is found, added and read, on the phone alone', async () => {
  await alone.go('/you/band')
  await row(alone.page, 'H59_1A2B').waitFor()
  await alone.shot('band-search')
  await row(alone.page, 'H59_1A2B').click()
  await alone.page.getByText('Leyendo lo que tiene guardado').waitFor()
  await alone.shot('band-reading')
  const b = await alone.read()
  assert.equal(b.battery, 82)
  assert.equal(await alone.waiting(), 0)
  await alone.shot('band')
})
await step('its alarms reach the band', async () => {
  await row(alone.page, 'Alarma nueva').click()
  await alone.shot('alarm', false)
  await alone.page.getByRole('button', { name: 'Guardar' }).click()
  for (let i = 0; i < 80 && !alone.world.band.alarms.length; i++) await alone.page.waitForTimeout(250)
  assert.deepEqual(alone.world.band.alarms, [[0x80 | 0b0111110, 450]])
  await alone.page.waitForTimeout(500)
  assert.equal((await alone.settings()).alarmsPending, false)
})
await step('it buzzes to be found', async () => {
  await alone.page.waitForTimeout(6000)
  await row(alone.page, 'Buscarla').click()
  for (let i = 0; i < 60 && alone.world.band.buzzes < 3; i++) await alone.page.waitForTimeout(250)
  assert.equal(alone.world.band.buzzes, 3)
  await alone.page.waitForTimeout(6000)
  await alone.shot('band-alarms')
})
await step('the screens', async () => {
  for (const [path, name] of [['/', 'today'], ['/health', 'health'], ['/sleep', 'sleep'], ['/vitals/hr', 'hr'], ['/vitals/spo2', 'spo2'], ['/vitals/hrv', 'hrv'], ['/vitals/stress', 'stress'], ['/activity', 'activity'], ['/you/band/nearby', 'nearby'], ['/you', 'you']]) {
    await alone.go(path)
    await alone.page.waitForTimeout(400)
    await alone.shot(name)
  }
  await alone.go('/sleep')
  assert.match(await alone.page.locator('.reading').first().innerText(), /\d h \d\d/)
  await alone.page.locator('.chip', { hasText: 'Año' }).click()
  await alone.shot('sleep-year')
})
await step('opening the app again soon does not read it again; later it does, quietly when it is far', async () => {
  const before = alone.world.connections
  await alone.go('/')
  await alone.page.waitForTimeout(1500)
  assert.equal(alone.world.connections, before)
  const older = () => alone.page.evaluate(() => { const s = JSON.parse(localStorage.getItem('oh.phone')); s.band.lastRead -= 3600_000; localStorage.setItem('oh.phone', JSON.stringify(s)) })
  await older()
  alone.world.near = false
  await alone.go('/you/band')
  await alone.page.waitForTimeout(12_000)
  assert.equal(await alone.page.locator('.error').count(), 0)
  alone.world.near = true
  await alone.go('/')
  await alone.page.waitForTimeout(6000)
  assert.equal(alone.world.connections, before + 1)
})
await alone.close()

const ultra = await open({ radio: { band: new FakeUltra({ now: Date.now, every: 500 }) } })
await step('one called H59 Ultra: not the way of QWatch Pro, GloryFit\'s', async () => {
  await ultra.go('/you/band')
  await row(ultra.page, 'H59 Ultra(ID-8D3F)').click()
  const b = await ultra.read()
  assert.deepEqual([b.driver, b.battery, b.firmware], ['gloryfit', 82, 'RB396L73AV001150'])
  assert.equal(await ultra.waiting(), 0)
  await ultra.shot('ultra-band')
  for (const [path, name] of [['/', 'today'], ['/health', 'health'], ['/sleep', 'sleep'], ['/vitals/hr', 'hr'], ['/vitals/spo2', 'spo2'], ['/vitals/hrv', 'hrv'], ['/vitals/stress', 'stress'], ['/activity', 'activity']]) { await ultra.go(path); await ultra.page.waitForTimeout(400); await ultra.shot('ultra-' + name) }
  await ultra.go('/you/band')
  await row(ultra.page, 'Alarma nueva').click()
  await ultra.page.getByRole('button', { name: 'Guardar' }).click()
  for (let i = 0; i < 80 && ultra.world.band.alarms.length < 3; i++) await ultra.page.waitForTimeout(250)
  assert.deepEqual(ultra.world.band.alarms[0], [0xab, 0b0111110, 7, 30, 2, 10, 2, 0, 1])
  await ultra.page.waitForTimeout(4000)
  await row(ultra.page, 'Buscarla').click()
  for (let i = 0; i < 60 && ultra.world.band.buzzes < 3; i++) await ultra.page.waitForTimeout(250)
  assert.equal(ultra.world.band.buzzes, 3)
})
const nowOf = metric => ultra.page.evaluate(m => new Promise(r => { const q = indexedDB.open('openhealth'); q.onsuccess = () => { const c = q.result.transaction('curves').objectStore('curves').getAll(); c.onsuccess = () => { q.result.close(); r(c.result.filter(x => x.metric === m).flatMap(x => x.points).filter(p => p[0] >= Date.now() / 60_000 - 3).map(p => p[1])) } } }), metric)
await step('measuring now: the heart rate as it comes, and it is saved; oxygen and variability', async () => {
  await ultra.page.waitForTimeout(3000)
  await row(ultra.page, 'Frecuencia cardiaca').click()
  const sheet = ultra.page.getByRole('dialog')
  await sheet.getByText('no te muevas').waitFor()
  await sheet.locator('.big', { hasText: '66' }).waitFor()
  await ultra.shot('ultra-measuring', false)
  await sheet.getByText('Guardado').waitFor({ timeout: 30_000 })
  await ultra.shot('ultra-measured', false)
  assert.equal(ultra.world.band.measuring, 0)
  await sheet.getByRole('button', { name: 'Hecho' }).click()
  assert.ok((await nowOf('hr')).includes(66))
  await ultra.go('/vitals/spo2')
  await row(ultra.page, 'Medir ahora').click()
  await sheet.locator('.big', { hasText: '97' }).waitFor()
  await sheet.getByText('Guardado').waitFor()
  await sheet.getByRole('button', { name: 'Hecho' }).click()
  await ultra.shot('ultra-spo2-measured')
  assert.ok((await nowOf('spo2')).includes(97))
  await ultra.go('/vitals/hrv')
  await row(ultra.page, 'Medir ahora').click()
  await sheet.locator('.big', { hasText: '58' }).waitFor()
  await sheet.getByText('Guardado').waitFor()
  await sheet.getByRole('button', { name: 'Hecho' }).click()
  assert.ok((await nowOf('hrv')).includes(58))
  // Stress is only read
  await ultra.go('/vitals/stress')
  assert.equal(await row(ultra.page, 'Medir ahora').count(), 0)
})
await step('measuring now, closed half way: the last value is saved; and in the diagnostics, what it can do', async () => {
  await ultra.go('/you/band')
  await row(ultra.page, 'Frecuencia cardiaca').click()
  const sheet = ultra.page.getByRole('dialog')
  await sheet.locator('.big', { hasText: '71' }).waitFor()
  await sheet.getByRole('button', { name: 'Hecho' }).click()
  for (let i = 0; i < 40 && ultra.world.band.measuring; i++) await ultra.page.waitForTimeout(250)
  assert.equal(ultra.world.band.measuring, 0)
  await ultra.page.waitForTimeout(3000)
  await row(ultra.page, 'Leer ahora').click()
  await ultra.page.waitForTimeout(6000)
  await row(ultra.page, 'Leer ahora').waitFor()
  await row(ultra.page, 'Diagnóstico').click()
  await row(ultra.page, 'Copiarla').click()
  assert.match(await ultra.page.evaluate(() => navigator.clipboard.readText()), /< 000033f1 0000000020/)
})
await step('on a table: it says it measured nothing', async () => {
  ultra.world.band.o.off = true
  await ultra.go('/you/band')
  await row(ultra.page, 'Frecuencia cardiaca').click()
  await ultra.page.getByText('No ha medido nada').waitFor({ timeout: 140_000 })
  await ultra.shot('ultra-nothing', false)
})
await ultra.close()

// QWatch Pro connects to it but gets nothing: it has the channels of both, and only one of them hands anything over
const [empty, full] = [new FakeH59({ now: Date.now, days: {} }), new FakeUltra({ now: Date.now })]
const both = await open({ radio: { band: {
  name: 'H59 Ultra', channels: [...empty.channels, ...full.channels], listen: f => { empty.listen(f); full.listen(f) }, read: c => empty.read(c),
  write: (c, b) => (empty.channels.some(s => s.chars.includes(c)) ? empty : full).write(c, b),
} } })
await step('one that answers in both ways: the one that hands something over', async () => {
  await both.go('/you/band')
  await row(both.page, 'H59 Ultra').click()
  const b = await both.read()
  assert.deepEqual([b.driver, b.proven], ['gloryfit', true])
  assert.ok(empty.asked.length > 10, 'it was tried as QWatch Pro too')
  await both.go('/sleep')
  assert.match(await both.page.locator('.reading').first().innerText(), /\d h \d\d/)
  // The next time, straight to it
  empty.asked = []
  await both.go('/you/band')
  await row(both.page, 'Leer ahora').click()
  await both.page.waitForTimeout(3000)
  await row(both.page, 'Leer ahora').waitFor()
  assert.equal(empty.asked.length, 0)
})
await both.close()

const mute = await open({ radio: { band: new FakeUltra({ now: Date.now, silent: [0xa1, 0xa2] }) } })
await step('one that does not answer is not added, and what went by can be copied', async () => {
  await mute.go('/you/band')
  await row(mute.page, 'H59 Ultra(ID-8D3F)').click()
  await mute.page.getByText('no contestó de ninguna de las formas').waitFor({ timeout: 20_000 })
  assert.equal(await mute.settings() ?? null, null)
  await mute.shot('mute')
  await row(mute.page, 'Mi pulsera no está en la lista').click()
  await row(mute.page, 'Copiarla').click()
  const text = await mute.page.evaluate(() => navigator.clipboard.readText())
  assert.match(text, /QWatch Pro.*does not have its channels/)
  assert.match(text, /GloryFit: it has its channels but does not answer/)
  assert.match(text, /service 000055ff/)
  await mute.shot('mute-diagnostics')
})
await mute.close()

const account = async (name, url = URL, invite = INVITE) => {
  const r = await fetch(url + '/api/register/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ handle: name, password: 'una frase larga de prueba', invite, device: true }) })
  const b = await r.json()
  assert.ok(b.token, JSON.stringify(b))
  return b.token
}
let token = null
await step('an account on the test copy', async () => { token = await account('banda') })
const get = async path => (await fetch(URL + path, { headers: { Authorization: `Bearer ${token}` } })).json()

if (token) {
  const p = await open({ token })
  await step('with a server: cut half way, then without a connection, and nothing is lost', async () => {
    p.world.cutAfter = 20
    await p.go('/you/band')
    await row(p.page, 'H59_1A2B').click()
    await p.page.locator('.error').first().waitFor({ timeout: 20_000 })
    await p.shot('band-cut')
    const kept = (await get('/api/v1/sleeps')).nights
    assert.ok(kept.length >= 7, `${kept.length} nights`)
    p.world.cutAfter = Infinity
    p.world.online = false
    await row(p.page, 'Leer ahora').click()
    await p.read()
    await p.page.waitForTimeout(800)
    assert.ok(await p.waiting() > 0)
    await p.shot('band-offline')
    p.world.online = true
    await p.go('/')
    await p.page.waitForTimeout(1500)
    assert.equal(await p.waiting(), 0)
    const v = await get('/api/v1/vitals')
    assert.deepEqual(v.metrics.map(m => m.metric).sort(), ['hr', 'hrv', 'spo2', 'spo2_low', 'steps', 'stress'])
    assert.ok((await get('/api/v1/curves?metric=hr&points=false')).curves.length >= 7)
  })
  await step('forgetting it with its data', async () => {
    await p.go('/you/band')
    await row(p.page, 'Olvidar esta pulsera').click()
    p.page.once('dialog', d => d.accept())
    await p.page.getByRole('button', { name: 'borrar sus datos' }).click()
    await p.page.waitForTimeout(1200)
    assert.equal(await p.settings(), null)
    assert.equal((await get('/api/v1/vitals')).metrics.length, 0)
  })
  await p.close()
}

// A server from before bands: OH_OLD_URL, with OH_OLD_INVITE (scripts/try-band.sh does not start one)
if (process.env.OH_OLD_URL) await step('an older server: what the band gives waits on the phone', async () => {
  const p = await open({ token: await account('antes', process.env.OH_OLD_URL, process.env.OH_OLD_INVITE), url: process.env.OH_OLD_URL })
  await add(p)
  await p.page.getByText('Tu servidor es más antiguo').waitFor()
  assert.ok(await p.waiting() > 0)
  await p.shot('band-old-server')
  await p.go('/')
  await p.shot('today-old-server')
  await p.close()
})
await browser.close()
if (failures.length) { console.log('\n' + failures.length + ' failed:\n' + failures.join('\n')); process.exit(1) }
