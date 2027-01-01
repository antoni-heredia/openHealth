// Where a device keeps things: the phone on its own (lib/local.ts), the copy of a server's account (lib/replica.ts) and the
// server's last answers. IndexedDB, in the app's private storage or the browser's. In tests, the same in memory. (As
// openRunning's.)

// points: each curve's, and samples: each ECG strip's, apart from what is said of them, so that a list opens none.
// pending: what changed here that the server doesn't have yet
export const STORES = ['meta', 'measurements', 'cache', 'sessions', 'daily', 'labs', 'ecg', 'curves', 'sleeps', 'bandOutbox', 'points', 'samples', 'pending'] as const
export type StoreName = (typeof STORES)[number]

/** One change of several made together: a value kept, or (no value) removed. */
export interface Op { store: StoreName; key: string; value?: unknown }

export interface Kv {
  get<T>(store: StoreName, key: string): Promise<T | undefined>
  put(store: StoreName, key: string, value: unknown): Promise<void>
  del(store: StoreName, key: string): Promise<void>
  /** Every value, any order. */
  all<T>(store: StoreName): Promise<T[]>
  keys(store: StoreName): Promise<string[]>
  clear(store: StoreName): Promise<void>
  /** All of them or none. */
  write(ops: Op[]): Promise<void>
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
    write: async ops => { for (const o of ops) if (o.value === undefined) of(o.store).delete(o.key); else of(o.store).set(o.key, structuredClone(o.value)) },
  }
}

// 2: sessions and daily (v0.3); 3: labs; 4: ecg; 5: curves and sleeps, and what a band gave that has not been saved yet;
// 6: points, samples and pending. Made on opening when missing
const VERSION = 6

/** [persist]: ask the system never to clear it to make room (a browser may ask the person, so only the phone app does). */
export function indexedDbKv(name = 'openhealth', persist = false): Kv & { destroy(): Promise<void> } {
  let opened: Promise<IDBDatabase> | null = null
  let gone = false
  const open = () => gone ? Promise.reject(new Error('this storage was deleted')) : (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (persist) navigator.storage?.persist?.().catch(() => {})
    const r = indexedDB.open(name, VERSION)
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s) }
    // Another tab wants to delete it (signing out) or has a newer version of the app: let it
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opened = null }; resolve(r.result) }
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
    write: async ops => {
      if (!ops.length) return
      const db = await open()
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([...new Set(ops.map(o => o.store))], 'readwrite')
        for (const o of ops) if (o.value === undefined) tx.objectStore(o.store).delete(o.key); else tx.objectStore(o.store).put(o.value, o.key)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    },
    /** Deletes it all, for good: whatever was still going to write here fails instead of making it again. */
    destroy: async () => {
      gone = true
      const db = await opened?.catch(() => null)
      db?.close()
      opened = null
      await new Promise<void>(resolve => {
        const r = indexedDB.deleteDatabase(name)
        r.onsuccess = r.onerror = r.onblocked = () => resolve()
      })
    },
  }
}
