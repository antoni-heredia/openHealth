// Where the phone keeps things in standalone mode (and the server's last answers, for when it can't be reached):
// IndexedDB in the app's private storage. In tests, the same in memory. (As openRunning's.)

export const STORES = ['meta', 'measurements', 'cache', 'sessions', 'daily', 'labs', 'ecg', 'curves', 'sleeps', 'bandOutbox'] as const
export type StoreName = (typeof STORES)[number]

export interface Kv {
  get<T>(store: StoreName, key: string): Promise<T | undefined>
  put(store: StoreName, key: string, value: unknown): Promise<void>
  del(store: StoreName, key: string): Promise<void>
  /** Every value, any order. */
  all<T>(store: StoreName): Promise<T[]>
  keys(store: StoreName): Promise<string[]>
  clear(store: StoreName): Promise<void>
}

export function memoryKv(): Kv {
  const data = new Map<StoreName, Map<string, unknown>>(STORES.map(s => [s, new Map()]))
  const of = (s: StoreName) => data.get(s)!
  return {
    get: async <T,>(s: StoreName, k: string) => structuredClone(of(s).get(k)) as T | undefined,
    put: async (s, k, v) => { of(s).set(k, structuredClone(v)) },
    del: async (s, k) => { of(s).delete(k) },
    all: async <T,>(s: StoreName) => [...of(s).values()].map(v => structuredClone(v)) as T[],
    keys: async s => [...of(s).keys()],
    clear: async s => { of(s).clear() },
  }
}

const DB = 'openhealth'
// 2: sessions and daily (v0.3); 3: labs; 4: ecg; 5: curves and sleeps, and what a band gave that has not been saved yet.
// Made on opening when missing
const VERSION = 5

export function indexedDbKv(): Kv {
  let opened: Promise<IDBDatabase> | null = null
  const open = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    navigator.storage?.persist?.().catch(() => {})
    const r = indexedDB.open(DB, VERSION)
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s) }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => { opened = null; reject(r.error) }
  }))
  const run = async <T,>(s: StoreName, mode: IDBTransactionMode, f: (o: IDBObjectStore) => IDBRequest): Promise<T> => {
    const db = await open()
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(s, mode)
      const req = f(tx.objectStore(s))
      tx.oncomplete = () => resolve(req.result as T)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  }
  return {
    get: (s, k) => run(s, 'readonly', o => o.get(k)),
    put: async (s, k, v) => { await run(s, 'readwrite', o => o.put(v, k)) },
    del: async (s, k) => { await run(s, 'readwrite', o => o.delete(k)) },
    all: s => run(s, 'readonly', o => o.getAll()),
    keys: async s => (await run<IDBValidKey[]>(s, 'readonly', o => o.getAllKeys())).map(String),
    clear: async s => { await run(s, 'readwrite', o => o.clear()) },
  }
}
