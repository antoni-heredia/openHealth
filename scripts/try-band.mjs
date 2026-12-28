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
  Health: ['status', 'requestAccess', 'read', 'daily', 'stepCurve', 'requestWrite', 'write', 'removeNights', 'wipe'], Update: ['info'], Share: [], Scan: [], CapacitorHttp: ['request'],
}

const browser = await chromium.launch()
const failures = []

/** A phone with its own storage and band; [server]: a session's token, or null for the phone on its own. */
async function open({ token = null, radio = {}, url = URL } = {}) {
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
  const go = async path => { await page.goto(URL + path); await page.waitForTimeout(700) }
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
  await alone.emptied()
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
await step('the cards of Today: one off, another first, and so they stay', async () => {
  const names = () => alone.page.locator('.tcard .name').allInnerTexts()
  await alone.go('/')
  assert.ok((await names()).includes('Estrés'))
  await alone.go('/cards')
  await alone.shot('cards')
  await alone.page.locator('.cards-edit li', { hasText: 'Estrés' }).locator('label').click()
  await alone.page.getByRole('button', { name: 'Mover Frecuencia cardiaca' }).press('Home')
  await alone.page.waitForTimeout(400)
  await alone.go('/')
  const now = await names()
  assert.equal(now[0], 'Frecuencia cardiaca')
  assert.ok(!now.includes('Estrés'))
  await alone.shot('today-cards')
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

const ultra = await open({ radio: { band: new FakeUltra({ now: Date.now, takes: 5000 }) } })
await step('one called H59 Ultra: not the way of QWatch Pro, GloryFit\'s', async () => {
  await ultra.go('/you/band')
  await row(ultra.page, 'H59 Ultra(ID-8D3F)').click()
  const b = await ultra.read()
  assert.deepEqual([b.driver, b.battery, b.firmware], ['gloryfit', 82, 'RB396L73AV001150'])
  await ultra.emptied()
  await ultra.shot('ultra-band')
  for (const [path, name] of [['/', 'today'], ['/health', 'health'], ['/sleep', 'sleep'], ['/vitals/hr', 'hr'], ['/vitals/spo2', 'spo2'], ['/vitals/hrv', 'hrv'], ['/vitals/stress', 'stress'], ['/vitals/bp_sys', 'pressure'], ['/activity', 'activity']]) { await ultra.go(path); await ultra.page.waitForTimeout(400); await ultra.shot('ultra-' + name) }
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
const sheet = ultra.page.getByRole('dialog')
await step('measuring now: heart rate, oxygen and stress, said at the end and saved', async () => {
  await ultra.page.waitForTimeout(3000)
  await row(ultra.page, 'Frecuencia cardiaca').click()
  await sheet.getByText('no te muevas').waitFor()
  await sheet.getByRole('progressbar').waitFor()
  await ultra.page.waitForTimeout(3000)
  await ultra.shot('ultra-measuring', false)
  await sheet.getByText('Guardado').waitFor({ timeout: 30_000 })
  // It counts up to it
  await sheet.locator('.ma-value b', { hasText: /^66$/ }).waitFor({ timeout: 5000 })
  await ultra.shot('ultra-measured', false)
  assert.deepEqual([ultra.world.band.measuring, ultra.world.band.heartRate], [0, true])
  await sheet.getByRole('button', { name: 'Hecho' }).click()
  assert.ok((await nowOf('hr')).includes(66))
  for (const [metric, value] of [['spo2', 97], ['stress', 34]]) {
    await ultra.go('/vitals/' + metric)
    await ultra.page.getByRole('button', { name: 'Medir ahora' }).click()
    await sheet.getByText('Guardado').waitFor({ timeout: 30_000 })
    await sheet.locator('.ma-value b', { hasText: new RegExp(`^${value}$`) }).waitFor({ timeout: 5000 })
    await sheet.getByRole('button', { name: 'Hecho' }).click()
    assert.ok((await nowOf(metric)).includes(value))
  }
})
await step('its blood pressure, apart: two numbers with their own name, and none among the monitor\'s readings', async () => {
  await ultra.go('/you/band')
  await row(ultra.page, 'Tensión estimada').click()
  await sheet.getByRole('progressbar').waitFor()
  await ultra.page.waitForTimeout(3000)
  await ultra.shot('ultra-pressure-measuring', false)
  await sheet.getByText('Guardado').waitFor({ timeout: 30_000 })
  await sheet.locator('.ma-value b', { hasText: /^118\/76$/ }).waitFor({ timeout: 5000 })
  await ultra.shot('ultra-pressure-measured', false)
  await sheet.getByRole('button', { name: 'Hecho' }).click()
  assert.deepEqual([await nowOf('bp_sys'), await nowOf('bp_dia')], [[118], [76]])
  await ultra.go('/')
  await ultra.page.locator('.tcard', { hasText: 'Tensión estimada' }).getByText('118/76').waitFor()
  await ultra.shot('ultra-pressure-today')
  await ultra.go('/vitals/bp_sys')
  await ultra.page.getByText('sin manguito').waitFor()
  await ultra.shot('ultra-pressure-day')
  await ultra.go('/health')
  await row(ultra.page, 'Tensión estimada').getByText('118/76').waitFor()
  await ultra.shot('ultra-pressure-health')
  await ultra.go('/pressure')
  await ultra.page.getByText('No hay medidas aquí').waitFor()
})
await step('measuring now, closed before it ends: what it had is saved; and in the diagnostics, what it can do', async () => {
  await ultra.go('/you/band')
  await row(ultra.page, 'Variabilidad cardiaca').click()
  await sheet.getByRole('progressbar').waitFor()
  await ultra.page.waitForTimeout(4000)
  await sheet.getByRole('button', { name: 'Cancelar' }).click()
  await ultra.page.waitForTimeout(3000)
  assert.equal(ultra.world.band.measuring, 0)
  assert.ok((await nowOf('hrv')).includes(58))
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
  await ultra.page.getByText('No ha medido nada').waitFor({ timeout: 30_000 })
  await ultra.shot('ultra-nothing', false)
})
await ultra.close()

const hand = await open({ radio: { band: new FakeUltra({ now: Date.now, takes: 5000 }) } })
await step('pulling the screen down reads the band, whenever the last time was, and says when it is not near', async () => {
  await hand.go('/you/band')
  await row(hand.page, 'H59 Ultra(ID-8D3F)').click()
  await hand.read()
  await row(hand.page, 'Leer ahora').waitFor()
  await hand.go('/')
  await hand.page.waitForTimeout(1000)
  const before = hand.world.connections
  const pull = (to, o) => hand.touch([[[200, 220], [204, to]]], o)
  await pull(270)
  await hand.page.waitForTimeout(600)
  assert.equal(hand.world.connections, before, 'a short one does nothing')
  await pull(520, { before: () => hand.shot('pull', false) })
  await hand.page.locator('.pull.reading').waitFor({ timeout: 2000 })
  await hand.page.waitForTimeout(700)
  await hand.shot('pull-reading', false)
  await hand.page.locator('.pull.done').waitFor({ timeout: 30_000 })
  await hand.shot('pull-done', false)
  assert.equal(hand.world.connections, before + 1)
  assert.ok((await hand.settings()).lastRead > Date.now() - 20_000)
  hand.world.near = false
  await hand.go('/vitals/hr')
  await pull(520)
  await hand.page.locator('.pull.wrong').waitFor({ timeout: 30_000 })
  await hand.shot('pull-wrong', false)
  hand.world.near = true
  // Down the page it is only scrolling
  await hand.page.evaluate(() => window.scrollTo(0, 200))
  await hand.page.locator('.pull.away').waitFor({ state: 'attached', timeout: 9000 })
  await pull(520)
  await hand.page.waitForTimeout(500)
  assert.equal(await hand.page.locator('.pull.reading').count(), 0)
})
await step('what it measures by itself is turned off, and on again', async () => {
  const { band } = hand.world, every = () => [band.heartRate, ...[0x34, 0x44, 0x5c].map(x => band.every.get(x) > 0)]
  const toggle = name => hand.page.locator('label.switch', { has: hand.page.getByLabel(name, { exact: true }) }).click()
  const told = async (want, ms = 25_000) => { const from = Date.now(); while (Date.now() - from < ms) { if (JSON.stringify(every()) === JSON.stringify(want) && !(await hand.settings()).offPending?.length) return; await hand.page.waitForTimeout(200) } assert.deepEqual([every(), (await hand.settings()).offPending], [want, []]) }
  await hand.go('/you/band')
  assert.deepEqual(every(), [true, true, true, true])
  await toggle('Frecuencia cardiaca')
  await toggle('Estrés')
  await told([false, true, false, true])
  await row(hand.page, 'Leer ahora').waitFor({ timeout: 30_000 })
  await hand.shot('band-off')
  // Measured when asked for, and still off after; and after another read
  await row(hand.page, 'Frecuencia cardiaca').click()
  await hand.page.getByRole('dialog').getByText('Guardado').waitFor({ timeout: 30_000 })
  await hand.page.getByRole('button', { name: 'Hecho' }).click()
  await row(hand.page, 'Leer ahora').click()
  await hand.page.waitForTimeout(1500)
  await row(hand.page, 'Leer ahora').waitFor({ timeout: 30_000 })
  assert.deepEqual(every(), [false, true, false, true])
  // Out of reach, it waits; near again, it is told
  hand.world.near = false
  await toggle('Estrés')
  await hand.page.getByText('Aún no está en la pulsera').waitFor()
  await hand.page.locator('.error').first().waitFor({ timeout: 30_000 })
  await hand.shot('band-off-waiting')
  hand.world.near = true
  await hand.go('/')
  await told([false, true, true, true], 40_000)
})
await step('its warnings: none until asked for, each with its figures, and told again on the next connection', async () => {
  const { band } = hand.world, dialog = hand.page.getByRole('dialog')
  const toggle = name => hand.page.locator('label.switch', { has: hand.page.getByLabel(name, { exact: true }) }).click()
  const told = async (want, ms = 30_000) => { const from = Date.now(), now = () => [band.warns.still[1] ?? 0, band.warns.high, band.warns.low]; while (Date.now() - from < ms) { if (JSON.stringify(now()) === JSON.stringify(want) && !(await hand.settings()).warningsPending) return; await hand.page.waitForTimeout(200) } assert.deepEqual([now(), (await hand.settings()).warningsPending], [want, false]) }
  await hand.go('/you/band')
  assert.deepEqual([band.warns.still, band.warns.high, band.warns.low], [[], 255, 0])
  await hand.page.getByRole('button', { name: 'Mucho rato sin moverte' }).click()
  await dialog.getByRole('button', { name: '45 min' }).click()
  await dialog.getByLabel('Hasta').fill('20:30')
  await hand.shot('warning-still', false)
  await dialog.getByRole('button', { name: 'Guardar' }).click()
  await told([1, 255, 0])
  assert.deepEqual(band.warns.still, [0xd3, 1, 45, 2, 3, 1, 0, 9, 0, 20, 30, 0])
  await hand.page.getByRole('button', { name: 'Pulso alto' }).click()
  await dialog.getByLabel('Pulso alto').last().fill('20')
  assert.ok(await dialog.getByRole('button', { name: 'Guardar' }).isDisabled())
  await dialog.getByLabel('Pulso alto').last().fill('130')
  await hand.shot('warning-high', false)
  await dialog.getByRole('button', { name: 'Guardar' }).click()
  await told([1, 130, 0])
  await row(hand.page, 'Leer ahora').waitFor({ timeout: 30_000 })
  // The heart rate is off since the step before: it says that it cannot warn
  await hand.page.getByText('sin él no puede avisar').waitFor()
  await hand.shot('warnings')
  await toggle('Mucho rato sin moverte')
  await told([0, 130, 0])
  await row(hand.page, 'Leer ahora').waitFor({ timeout: 30_000 })
  band.warns.high = 255
  await row(hand.page, 'Leer ahora').click()
  await told([0, 130, 0])
})
await step('the steps of each day by the hour, with what was walked and run', async () => {
  // Just after midnight there are no steps of today yet, and it opens on yesterday
  const yesterday = async () => {
    const today = await hand.page.evaluate(() => new Promise(r => { const q = indexedDB.open('openhealth'); q.onsuccess = () => { const c = q.result.transaction('curves').objectStore('curves').getAll(); c.onsuccess = () => { q.result.close(); r(c.result.some(x => x.metric === 'steps' && x.day === new Date().toLocaleDateString('sv'))) } } }))
    if (today) await hand.page.getByRole('button', { name: 'Día anterior' }).first().click()
  }
  await hand.go('/activity')
  await hand.page.getByText('De la pulsera').waitFor()
  await hand.shot('steps-today')
  await yesterday()
  await hand.page.locator('.tile', { hasText: 'Corriendo' }).getByText('44 min').waitFor()
  await hand.page.locator('.tile', { hasText: 'Andando' }).waitFor()
  await hand.shot('steps-day')
  // The phone in the pocket yesterday from 23:30, more than the band counted in that hour: the hour is the phone's, not both added
  const counted = () => hand.page.locator('.tile', { has: hand.page.getByText('Pasos', { exact: true }) }).locator('.big').innerText().then(x => Number(x.replace(/\D/g, '')))
  const alone = await counted()
  const [at, last] = await hand.page.evaluate(() => new Promise(r => {
    const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(23, 0, 0, 0)
    const at = d / 60_000, q = indexedDB.open('openhealth')
    q.onsuccess = () => { const c = q.result.transaction('curves').objectStore('curves').getAll(); c.onsuccess = () => { q.result.close(); r([at, c.result.filter(x => x.metric === 'steps').flatMap(x => x.points).find(p => p[0] === at)[1]]) } }
  }))
  hand.world.steps = [[at + 30, 9000]]
  await hand.page.evaluate(() => localStorage.setItem('oh.phone', JSON.stringify({ ...JSON.parse(localStorage.getItem('oh.phone')), health: true })))
  await hand.go('/activity')
  await hand.page.waitForTimeout(1500)
  await hand.go('/activity')
  await yesterday()
  await hand.page.getByText('Pulsera y Health Connect').waitFor()
  assert.ok(last > 0)
  assert.equal(await counted(), alone - last + 9000)
  await hand.shot('steps-both')
})
await step('what goes to Health Connect is chosen, one by one or everything, and what went can be deleted there', async () => {
  const { page, world: { hc } } = hand, dialog = page.getByRole('dialog')
  const of = type => [...hc.held.values()].filter(r => r.type === type)
  const box = name => page.getByRole('checkbox', { name, exact: true })
  const toggle = name => page.locator('label.switch', { has: page.getByLabel(name, { exact: true }) }).click()
  const until = async (f, what) => { for (let i = 0; i < 60; i++) { if (f()) return; await page.waitForTimeout(100) } throw new Error(what) }
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('oh.phone')); localStorage.setItem('oh.phone', JSON.stringify({ ...s, health: false })) })
  await hand.go('/you/health-connect')
  assert.equal(await page.getByText('Lo que se sube a Health Connect').count(), 0)
  await toggle('Usar Health Connect')
  await page.getByText('Lo que se sube a Health Connect').waitFor()
  await page.waitForTimeout(800)
  assert.deepEqual([await box('Peso').isChecked(), await box('Frecuencia cardiaca').isChecked(), of('hr').length], [true, false, 0])
  await page.getByText('Lo que se sube a Health Connect').scrollIntoViewIfNeeded()
  await hand.shot('health-connect')
  await toggle('Frecuencia cardiaca')
  await until(() => of('hr').length > 100, 'no heart rate')
  await page.getByText('Guardado en Health Connect').waitFor()
  assert.equal(of('sleep').length + of('steps').length, 0)
  hc.refuse = 'steps'
  await toggle('Pasos')
  await page.getByText('Health Connect no dio permiso').waitFor()
  assert.equal(await box('Pasos').isChecked(), false)
  hc.refuse = null
  await row(page, 'Activar todo').click()
  await until(() => of('sleep').length >= 7 && of('steps').length && of('hrv').length && of('spo2').length, 'not everything')
  await page.waitForTimeout(500)
  assert.equal(await row(page, 'Activar todo').count(), 0)
  await hand.shot('health-connect-all')
  await toggle('Sueño')
  await dialog.waitFor()
  await hand.shot('health-connect-stop', false)
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  assert.equal(await box('Sueño').isChecked(), true)
  await toggle('Sueño')
  await dialog.getByRole('button', { name: 'borrar lo subido' }).click()
  await until(() => !of('sleep').length, 'the nights are still there')
  await page.waitForTimeout(300)
  assert.equal(await box('Sueño').isChecked(), false)
  assert.ok(of('hr').length > 100)
  await page.setViewportSize({ width: 360, height: 780 })
  await hand.shot('health-connect-narrow')
  await page.setViewportSize({ width: 400, height: 860 })
})
await step('the charts open with two fingers, are dragged with one, and close with two taps', async () => {
  const { page } = hand
  const box = async (n = 0) => page.locator('.tchart').nth(n).boundingBox()
  const first = async (n = 0) => page.locator('.tchart').nth(n).locator('svg text.axis[text-anchor=middle]').first().textContent()
  const tap = async (x, y) => { await hand.touch([[[x, y], [x, y]]], { steps: 1 }) }
  await hand.go('/vitals/hr')
  await hand.page.waitForTimeout(5000)
  let b = await box(), y = b.y + b.height / 2, x = b.x + b.width / 2
  await hand.touch([[[x - 25, y], [x - 130, y + 10]], [[x + 25, y], [x + 130, y - 10]]])
  await page.locator('.zoom-back').waitFor({ timeout: 2000 })
  await page.waitForTimeout(700)
  await hand.shot('zoom', false)
  const was = await first()
  await hand.touch([[[x - 60, y], [x + 80, y + 4]]])
  await page.waitForTimeout(600)
  assert.notEqual(await first(), was)
  await hand.touch([[[x - 25, y], [x - 130, y]], [[x + 25, y], [x + 130, y]]])
  await page.waitForTimeout(700)
  await hand.shot('zoom-close', false)
  assert.equal(await page.evaluate(() => window.scrollY), 0)
  assert.equal(await page.locator('.pull.reading').count(), 0)
  await tap(x, y); await page.waitForTimeout(60); await tap(x, y)
  await page.locator('.zoom-back').waitFor({ state: 'detached', timeout: 3000 })
  await tap(x + 60, y); await page.waitForTimeout(60); await tap(x + 60, y)
  await page.locator('.zoom-back').click()
  await page.locator('.zoom-back').waitFor({ state: 'detached', timeout: 3000 })
  await hand.go('/sleep')
  b = await box(); y = b.y + b.height / 2; x = b.x + b.width * 0.6
  await hand.touch([[[x - 20, y], [x - 90, y]], [[x + 20, y], [x + 90, y]]])
  await page.waitForTimeout(500)
  assert.equal(await page.locator('.zoom-back').count(), 1)
  b = await box(1)
  if (b.y > 700) { await page.evaluate(() => window.scrollTo(0, 320)); await page.waitForTimeout(200); b = await box(1) }
  y = b.y + b.height / 2
  await hand.touch([[[x - 20, y], [x - 70, y]], [[x + 20, y], [x + 70, y]]])
  await page.waitForTimeout(500)
  await hand.shot('zoom-sleep')
  assert.equal(await page.locator('.zoom-back').count(), 2)
})
await hand.close()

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
    await p.emptied()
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
