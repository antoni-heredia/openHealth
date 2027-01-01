// The web app without its server, after openGym's worker: the app's own files are kept when it is installed, so it opens
// with the server down or without a network. The data is not here: it is in the copy of the account (src/lib/replica.ts),
// and /api is never touched. vite.config.ts writes the build and its files in, so each version is a new worker with its
// own cache.

const FILES = ['__FILES__']
const HOME = new URL('./', location.href).pathname
// Other apps may live at this address (openGym, another openHealth): only this one's caches are ever deleted
const MINE = `openhealth ${HOME} `
const CACHE = MINE + '__BUILD__'
const NET_WAIT_MS = 3000

/** A real answer: not an error page, nor the login page of a proxy in front. */
const good = res => res.ok && !res.redirected

// All or nothing, the page last: a build that lacks a file must not take the place of one that works
async function keepApp() {
  const c = await caches.open(CACHE)
  const get = async u => {
    const res = await fetch(u, { cache: 'no-cache' })
    if (!good(res)) throw new Error(`${u}: ${res.status}`)
    return res
  }
  const page = await get('./')
  await Promise.all(FILES.map(async u => c.put(u, await get(u))))
  await c.put('./', page)
}

self.addEventListener('install', e => e.waitUntil(keepApp().then(() => self.skipWaiting())))

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith(MINE) && k !== CACHE) await caches.delete(k)
  await self.clients.claim()
})()))

const kept = async url => (await caches.open(CACHE)).match(url, { ignoreVary: true })

/** The network; what is kept when it fails, answers with a proxy's error, or takes too long. */
function networkFirst(e, url) {
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => kept(url).then(hit => { if (hit) resolve(hit) }), NET_WAIT_MS)
    fetch(e.request).then(async res => {
      clearTimeout(late)
      resolve(res.status < 500 ? res : (await kept(url)) ?? res)
    }, async err => {
      clearTimeout(late)
      const hit = await kept(url)
      if (hit) resolve(hit); else reject(err)
    })
  })
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(HOME)) return
  const path = url.pathname.slice(HOME.length)
  if (/^api\//.test(path)) return
  if (e.request.mode === 'navigate') {
    // Every screen is the same page. If something else at this address cleared the cache, it is filled again
    e.respondWith(networkFirst(e, './'))
    e.waitUntil(kept('./').then(hit => hit || keepApp()).catch(() => {}))
  } else if (path.startsWith('assets/')) {
    // Named after their content: the one kept is the one
    e.respondWith(kept(e.request.url).then(hit => hit || fetch(e.request)))
  } else if (FILES.includes('./' + path)) e.respondWith(networkFirst(e, './' + path))
})
