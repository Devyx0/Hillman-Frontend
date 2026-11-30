/**
 * On-device cache of the signed-in user's data (IndexedDB). Lets the app show the last known data instantly on
 * every page load while it refreshes from the server in the background. Best effort: when IndexedDB is not
 * available (private window, blocked storage, quota) every call resolves quietly and the app loads from the
 * server as before. Cleared on sign-out.
 */
const DB_NAME = 'hillman-centrale'
const STORE = 'snapshots'

let dbPromise: Promise<IDBDatabase | null> | null = null

function open(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) return resolve(undefined)
        try {
          const tx = db.transaction(STORE, mode)
          const req = fn(tx.objectStore(STORE))
          tx.oncomplete = () => resolve(req ? (req.result as T) : undefined)
          tx.onerror = () => resolve(undefined)
          tx.onabort = () => resolve(undefined)
        } catch {
          resolve(undefined)
        }
      }),
  )
}

export const readSnapshot = <T>(key: string) => run<T>('readonly', (s) => s.get(key) as IDBRequest<T>)
export const writeSnapshot = (key: string, value: unknown) => run('readwrite', (s) => void s.put(value, key)).then(() => undefined)
export const clearSnapshots = () => run('readwrite', (s) => void s.clear()).then(() => undefined)
