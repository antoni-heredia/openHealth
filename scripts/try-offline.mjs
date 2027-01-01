// The app without its server, and the server back: in a browser, and as the phone app (scripts/fake-phone.mjs). Run by
// scripts/try-offline.sh, which takes the test copy's containers down and up when this asks for it.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { account, browser, failures, finish, open, OUT, row, step as trying, URL as SERVER } from './fake-phone.mjs'

const TZ = 'Europe/Madrid', PASSWORD = 'una frase larga de prueba'
/** What to try, each on a test copy of its own if they go at the same time. */
const PARTS = (process.env.OH_PARTS ?? 'web,phone,update').split(',')
/** The phone app's own files: this checkout's, and the published version's (without it, the real update is not tried). */
const APP = process.env.OH_APP ?? '/app', OLD_APP = process.env.OH_OLD_APP ?? ''

/** One step after another: what comes after one that failed would say nothing. */
const step = async (name, f) => {
  const from = Date.now()
  await trying(name, f)
  console.log(`      ${Math.round((Date.now() - from) / 1000)} s`)
  if (!failures.length) return
  for (const [i, page] of browser.contexts().flatMap(c => c.pages()).entries()) await page.screenshot({ path: `${OUT}/failed-${i}.png` }).catch(() => {})
  await finish()
}

// ---------- The server, down and up ----------

const sleep = ms => new Promise(r => setTimeout(r, ms))
/** 'up'; 'proxy': only the api is down, and what is in front answers 502 with a page; 'down': nobody answers. */
async function server(state) {
  fs.writeFileSync(`${OUT}/server.want`, state)
  for (let i = 0; i < 300; i++) { if (fs.existsSync(`${OUT}/server.is`) && fs.readFileSync(`${OUT}/server.is`, 'utf8').trim() === state) break; await sleep(100) }
  for (let i = 0; i < 300; i++) {
    const s = await fetch(SERVER + '/api/health').then(r => (r.ok ? 'up' : 'proxy'), () => 'down')
    if (s === state) return
    await sleep(100)
  }
  throw new Error(`the server is not ${state}`)
}

// The phone has the app's files in it: they are there whatever becomes of the server
let files = APP
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
const inside = http.createServer((q, r) => {
  const asked = path.join(files, path.normalize(new URL(q.url, 'http://x').pathname))
  const f = fs.existsSync(asked) && fs.statSync(asked).isFile() ? asked : path.join(files, 'index.html')
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(fs.readFileSync(f))
})
await new Promise(r => inside.listen(0, '127.0.0.1', r))
const PHONE = `http://localhost:${inside.address().port}`

// ---------- What there is ----------

const ask = async (token, p, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch(SERVER + p, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) })
  return r.json()
}
/** Every weight and blood pressure the server has. */
const there = async token => (await ask(token, '/api/v1/measurements?limit=1000')).measurements.map(m => String(m.value.kg ?? `${m.value.sys}/${m.value.dia}`)).sort()
const until = async (f, ms = 15_000) => { const from = Date.now(); for (;;) { try { return await f() } catch (e) { if (Date.now() - from > ms) throw e; await sleep(250) } } }
/** The server has exactly these, and still does a moment after. */
const has = async (token, what, ms) => { const list = what.map(String).sort(); await until(async () => assert.deepEqual(await there(token), list), ms); await sleep(1500); assert.deepEqual(await there(token), list) }
const type = async (page, what, ...numbers) => {
  await page.getByRole('button', { name: 'Nueva medida' }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: what, exact: true }).first().click()
  const boxes = page.getByRole('dialog').locator('.big-input input')
  for (const [i, n] of numbers.entries()) await boxes.nth(i).fill(String(n))
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
}
const openPhone = async token => { const o = await open({ token, url: SERVER, app: PHONE }); o.page.setDefaultTimeout(8000); return o }
const bar = page => page.locator('.sync-bar')
const reading = kg => ({ type: 'weight', at: Date.now() - 86400_000, tz: TZ, value: { kg }, source: 'manual' })
/** One weigh-in of the scale: moving, still, and with the impedance, with this minute's clock. */
const weighing = kg => {
  const d = new Date(), le = n => [n & 255, n >> 8], hex = (flags, ohm, n) => [2, flags, ...le(d.getFullYear()), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), ...le(ohm), ...le(n)].map(b => b.toString(16).padStart(2, '0')).join('')
  return [hex(0x00, 0, kg * 200 - 300), hex(0x20, 0, kg * 200), hex(0x22, 500, kg * 200), hex(0xa2, 500, kg * 200)]
}

await server('up')
const first = await account('prueba')
const another = async handle => account(handle, SERVER, (await ask(first, '/api/admin/invites', {})).code)

// ---------- The web ----------

async function web() {
const webOne = async () => {
  const context = await browser.newContext({ viewport: { width: 400, height: 860 }, deviceScaleFactor: 2, hasTouch: true, colorScheme: process.env.OH_THEME ?? 'dark', locale: 'es-ES', timezoneId: TZ })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', e => failures.push(`web, page error: ${e.message}`))
  return { context, page, shot: async name => { await page.waitForTimeout(350); await page.screenshot({ path: `${OUT}/${name}.png` }) } }
}
const signIn = async (page, handle) => {
  await page.getByRole('button', { name: 'Usar una contraseña' }).click()
  await page.getByLabel('Nombre de usuario').fill(handle)
  await page.getByLabel('Contraseña').fill(PASSWORD)
  await page.locator('form button.btn').first().click()
  await page.locator('.tabs').waitFor()
}

const w = await webOne()
await step('web: the server goes, the page is loaded again and everything is there; what is written goes up once', async () => {
  await ask(first, '/api/v1/measurements', reading(81.4))
  await w.page.goto(SERVER)
  await signIn(w.page, 'prueba')
  await w.page.getByText('81,4').first().waitFor()
  await w.page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  assert.equal(await bar(w.page).count(), 0)
  await server('proxy')
  await w.page.reload()
  await w.page.getByText('81,4').first().waitFor()
  await bar(w.page).getByText('HTTP 502').waitFor()
  await w.shot('web-proxy')
  await type(w.page, 'Peso', '80,9')
  await server('down')
  await w.page.reload()
  await w.page.getByText('80,9').first().waitFor()
  await bar(w.page).getByText('se enviarán cuando vuelva').waitFor()
  await type(w.page, 'Tensión', 121, 79)
  await w.shot('web-down')
  await server('up')
  await bar(w.page).getByRole('button').click()
  await bar(w.page).waitFor({ state: 'detached' })
  await has(first, [81.4, 80.9, '121/79'])
  await w.page.reload()
  await w.page.getByText('80,9').first().waitFor()
  await has(first, [81.4, 80.9, '121/79'])
})
await step('web, wide: the bar above the screen, beside the tabs', async () => {
  await server('proxy')
  await w.page.setViewportSize({ width: 1280, height: 800 })
  await w.page.goto(SERVER + '/weight')
  await bar(w.page).waitFor()
  await w.shot('web-wide-offline')
  await w.page.evaluate(() => window.scrollTo(0, 400))
  await w.shot('web-wide-scrolled')
  await w.page.setViewportSize({ width: 400, height: 860 })
  await w.page.evaluate(() => window.scrollTo(0, 400))
  await w.shot('web-scrolled')
})
await step('web: what only the server does says so, and nothing breaks', async () => {
  for (const [p, name] of [['/you/apps', 'needs-apps'], ['/you/account', 'needs-account'], ['/you/phone', 'needs-phone'], ['/you/admin', 'needs-admin']]) {
    await w.page.goto(SERVER + p)
    if (p === '/you/phone') await row(w.page, 'Conectar la app').click()
    await w.page.getByText('Esto necesita tu servidor').first().waitFor({ timeout: 5000 })
    await w.shot(name)
  }
  await w.page.goto(SERVER + '/labs')
  await w.page.locator('input[type=file]').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
  await w.page.getByText('Esto necesita tu servidor').waitFor({ timeout: 5000 })
  await w.shot('needs-labs')
})
await step('web: only the server\'s own word ends the session, and what was written waits for it', async () => {
  await w.page.goto(SERVER)
  await type(w.page, 'Peso', '80,7')
  await server('up')
  await w.context.clearCookies()
  await w.page.reload()
  await w.page.getByRole('button', { name: 'Usar una contraseña' }).waitFor()
  await signIn(w.page, 'prueba')
  // In the list: of two typed in the same minute, Today shows one
  await w.page.goto(SERVER + '/weight')
  await w.page.getByText('80,7').first().waitFor()
  await w.page.goto(SERVER)
  await has(first, [81.4, 80.9, '121/79', 80.7])
})
await step('web: signing out without the server asks first, and comes back to the same', async () => {
  await server('proxy')
  await type(w.page, 'Peso', '80,6')
  const asked = []
  w.page.on('dialog', d => { asked.push(d.message()); d.accept() })
  await w.page.goto(SERVER + '/you')
  await row(w.page, 'Cerrar sesión').click()
  await w.page.getByText('Crear cuenta').first().waitFor()
  assert.match(asked[0], /1 cambio no ha llegado al servidor/)
  await server('up')
  await w.page.reload()
  await w.page.getByRole('button', { name: 'Usar una contraseña' }).waitFor()
  assert.equal((await w.context.request.get(SERVER + '/api/me')).status(), 401)
  await signIn(w.page, 'prueba')
  await has(first, [81.4, 80.9, '121/79', 80.7, 80.6])
  await w.page.goto(SERVER + '/you')
  await row(w.page, 'Cerrar sesión').click()
  await w.page.getByText('Crear cuenta').first().waitFor()
  assert.deepEqual(await w.page.evaluate(async () => (await indexedDB.databases()).map(d => d.name).filter(n => n.startsWith('openhealth-'))), [])
})
await w.context.close()
}

// ---------- The phone ----------

async function phone() {
const mine = await another('movil')
await ask(mine, '/api/v1/profile', { heightCm: 170, sex: 'f', birthDate: '1990-01-01' }, 'PUT')
await ask(mine, '/api/v1/measurements', reading(70.2))
const p = await openPhone(mine)
await step('phone: the scale, the monitor and the band without the server, closed and opened; then everything goes up, once', async () => {
  await p.go('/')
  await p.page.getByText('70,2').first().waitFor()
  await until(async () => assert.ok(await p.page.evaluate(() => localStorage.getItem('oh.user'))))
  await server('down')
  await p.go('/')
  await p.page.getByText('70,2').first().waitFor()
  await bar(p.page).waitFor()
  p.world.scale = weighing(70)
  await p.page.getByRole('button', { name: 'Nueva medida' }).first().click()
  await p.page.getByRole('dialog').getByRole('button', { name: 'Báscula' }).click()
  await p.page.getByRole('dialog').getByText('Guardado').waitFor()
  await p.shot('phone-weighed', false)
  await p.page.getByRole('dialog').getByRole('button', { name: 'Hecho' }).click()
  await type(p.page, 'Tensión', 118, 76)
  await p.go('/you/band')
  await row(p.page, 'H59_1A2B').click()
  await p.read()
  await p.emptied()
  await p.go('/')
  await p.shot('phone-offline')
  await p.go('/sleep')
  assert.match(await p.page.locator('.reading').first().innerText(), /\d h/)
  await p.go('/you/server')
  await p.shot('phone-server-offline')
  await server('up')
  await row(p.page, 'Sincronizar ahora').click()
  await has(mine, [70.2, 70, '118/76'])
  await until(async () => assert.match(await row(p.page, 'Sincronizar ahora').innerText(), /Al día/))
  await p.shot('phone-server')
  const sleeps = (await ask(mine, '/api/v1/sleeps')).nights.length
  assert.ok(sleeps >= 7, `${sleeps} nights`)
  const count = async () => { const s = await ask(mine, '/api/v1/sync'); return ['measurements', 'sleeps', 'curves'].map(k => s[k].length) }
  const before = await count()
  await p.go('/')
  await row(p.page, '').count()
  await p.go('/you/server')
  await row(p.page, 'Sincronizar ahora').click()
  await sleep(2000)
  assert.deepEqual(await count(), before)
})
await step('phone: deleted and undone without the server, and a note, as they end', async () => {
  const last = (await ask(mine, '/api/v1/measurements')).measurements.find(m => m.value.kg === 70)
  p.page.on('dialog', d => d.accept())
  const remove = async kg => {
    await p.page.getByRole('button', { name: 'Seleccionar' }).click()
    await row(p.page, kg).click()
    await p.page.getByRole('button', { name: 'Borrar 1 medida' }).click()
    await p.page.getByText('1 medida borrada').waitFor()
  }
  // Deleted there too, then the server goes: undone here, it comes back on the server, as the same one
  await p.go('/weight')
  await remove('70,0')
  await has(mine, [70.2, '118/76'])
  await server('proxy')
  await p.page.getByRole('button', { name: 'Deshacer' }).click()
  await row(p.page, '70,0').waitFor()
  // Deleted without the server, for good
  await remove('70,2')
  await p.shot('phone-deleted')
  await p.go('/weight')
  assert.equal(await row(p.page, '70,2').count(), 0)
  await bar(p.page).waitFor()
  await row(p.page, '70,0').click()
  await p.page.getByRole('dialog').getByLabel('Nota').fill('En ayunas')
  await p.page.getByRole('dialog').getByRole('button', { name: 'Hecho' }).click()
  await p.page.waitForTimeout(600)
  await server('up')
  await p.go('/')
  await until(async () => assert.equal((await ask(mine, `/api/v1/measurements/${last.id}`)).note, 'En ayunas'))
  await has(mine, [70, '118/76'])
})
await step('phone: one the server no longer accepts keeps everything and says so; connected again, it goes up', async () => {
  // Signed out everywhere: only that takes a phone's token away
  await ask(mine, '/api/logout/all', {})
  const other = await fetch(SERVER + '/api/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ handle: 'movil', password: PASSWORD, device: true }) }).then(r => r.json())
  await p.go('/')
  await bar(p.page).getByText('Volver a conectar').waitFor()
  await p.page.getByText('118/76').first().waitFor()
  await type(p.page, 'Peso', '69,8')
  await p.shot('phone-refused')
  await bar(p.page).getByRole('button').click()
  await p.page.getByText('Escribe la dirección').or(p.page.getByText('usuario y contraseña')).first().waitFor({ timeout: 3000 }).catch(() => {})
  await p.shot('phone-connect-again')
  await p.page.getByText(/contraseña/i).first().click()
  await p.page.getByLabel('Nombre de usuario').fill('movil')
  await p.page.getByLabel('Contraseña').fill(PASSWORD)
  await p.page.locator('form button.btn[type=submit], form button.btn:not([type=button])').last().click()
  await p.page.locator('.tabs').waitFor()
  await has(other.token, [70, '118/76', 69.8])
  assert.equal(await bar(p.page).count(), 0)
})
await p.close()
}

// ---------- The real update: the published version, thrown out, on its own; then this one ----------

/** The network is back, says the phone: the app looks at once, not within its half a minute. */
const nudge = page => page.evaluate(() => { window.dispatchEvent(new Event('online')) })
const MODE = page => page.evaluate(() => localStorage.getItem('oh.mode'))
/** As it was left: the published app signed in, its server down, on with "on this phone only", and something saved. */
async function thrownOut(handle) {
  const token = await another(handle)
  await ask(token, '/api/v1/profile', { heightCm: 170, sex: 'f', birthDate: '1990-01-01', units: 'imperial', compositionMethod: 'sun2003' }, 'PUT')
  const set = await ask(token, '/api/v1/profile')
  await ask(token, '/api/v1/measurements', reading(66.6))
  files = OLD_APP
  const o = await openPhone(token)
  await o.go('/')
  await o.page.locator('.tabs').waitFor()
  await server('proxy')
  await o.go('/')
  await o.page.getByRole('button', { name: 'Empezar en este móvil' }).click()
  await o.page.locator('.tabs').waitFor()
  await type(o.page, 'Peso', '65,5')
  await type(o.page, 'Tensión', 111, 71)
  files = APP
  await o.go('/')
  await o.page.getByText('65,5').first().waitFor()
  return { o, token, set }
}
async function update() {
  await step('update: left on its own by the published version, it joins by itself when the server is back; not with a sheet open', async () => {
    const { o, token, set } = await thrownOut('antes')
    await o.go('/you/server')
    await o.page.getByText('se unirá solo a tu cuenta').waitFor()
    await o.shot('update-apart')
    await o.go('/')
    await o.page.getByRole('button', { name: 'Nueva medida' }).first().click()
    await server('up')
    await nudge(o.page)
    await sleep(2000)
    assert.equal(await MODE(o.page), 'local')
    assert.deepEqual(await there(token), ['66.6'])
    await o.page.keyboard.press('Escape')
    await o.page.getByRole('dialog').waitFor({ state: 'detached' })
    await nudge(o.page)
    await until(async () => assert.equal(await MODE(o.page), 'server'), 40_000)
    await has(token, [66.6, 65.5, '111/71'])
    const now = await ask(token, '/api/v1/profile')
    assert.deepEqual([now.units, now.compositionMethod, now.heightCm, now.birthDate], [set.units, set.compositionMethod, 170, '1990-01-01'])
    await o.page.getByText('111/71').first().waitFor()
    await o.shot('update-joined')
    await o.go('/')
    await sleep(1500)
    await has(token, [66.6, 65.5, '111/71'])
    await o.close()
  })
  await step('update: not during an ECG or while a band is read; then it joins, with what the band gave', async () => {
    const { o, token } = await thrownOut('midiendo')
    await o.go('/ecg/record')
    await server('up')
    await nudge(o.page)
    await sleep(2000)
    assert.equal(await MODE(o.page), 'local')
    await server('proxy')
    await o.go('/you/band')
    await server('up')
    await row(o.page, 'H59_1A2B').click()
    await o.page.getByText('Leyendo lo que tiene guardado').waitFor()
    // All the while it is read, looked for again and again: the phone is still on its own
    let looked = 0
    for (;;) {
      const [reading, mode] = await o.page.evaluate(() => { window.dispatchEvent(new Event('online')); return [document.body.innerText.includes('Leyendo lo que tiene guardado'), localStorage.getItem('oh.mode')] })
      if (!reading) break
      assert.equal(mode, 'local')
      looked++
    }
    assert.ok(looked > 3, `looked ${looked} times`)
    await o.read()
    await until(async () => { await nudge(o.page); assert.equal(await MODE(o.page), 'server') })
    await has(token, [66.6, 65.5, '111/71'])
    await until(async () => assert.ok((await ask(token, '/api/v1/sleeps')).nights.length >= 7))
    await o.emptied()
    await o.close()
  })
  await step('update: told to stay on this phone only, it does not join', async () => {
    const { o, token } = await thrownOut('solo')
    await o.go('/you/server')
    await row(o.page, 'Seguir solo en este móvil').click()
    await server('up')
    await o.go('/')
    await sleep(3000)
    assert.equal(await MODE(o.page), 'local')
    assert.deepEqual(await there(token), ['66.6'])
    await o.page.getByText('65,5').first().waitFor()
    await o.close()
  })
  await step('update: with the server down and the published version just before, it opens with what it had, and its queue goes up', async () => {
    const token = await another('abre')
    await ask(token, '/api/v1/measurements', reading(77.7))
    files = OLD_APP
    const o = await openPhone(token)
    await o.go('/')
    await o.page.getByText('77,7').first().waitFor()
    await server('down')
    // Still open when the server went: that version keeps what the scale says in a queue of its own
    o.world.scale = weighing(76)
    await o.page.getByRole('button', { name: 'Nueva medida' }).first().click()
    await o.page.getByRole('dialog').getByRole('button', { name: 'Báscula' }).click()
    await o.page.getByRole('dialog').getByText('Guardado en el móvil').waitFor()
    files = APP
    await o.go('/')
    await o.page.getByText('77,7').first().waitFor()
    await type(o.page, 'Peso', '77,1')
    await type(o.page, 'Tensión', 117, 72)
    await o.shot('update-offline')
    await o.go('/')
    await o.page.getByText('117/72').first().waitFor()
    await o.go('/weight')
    await o.page.getByText('77,1').first().waitFor()
    await o.page.getByText('77,7').first().waitFor()
    await o.go('/')
    await server('up')
    await bar(o.page).getByRole('button').click()
    await has(token, [77.7, 77.1, 76, '117/72'])
    await o.close()
  })
}
if (PARTS.includes('web')) await web()
if (PARTS.includes('phone')) await phone()
if (PARTS.includes('update') && OLD_APP) await update()
inside.close()
await finish()
