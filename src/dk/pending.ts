// Keeps a finished take in IndexedDB until its upload succeeds, so a reload or flaky network does not lose it.
export interface PendingTake {
  sessionId: string; roomId: string; userId: string; blob: Blob; upload: string; ext: string; offsetMs: number; durationMs: number;
}
const DB = 'dk-pending';
const STORE = 'takes';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await open();
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}
export const savePending = (key: string, v: PendingTake) => run('readwrite', (s) => s.put(v, key));
export const loadPending = (key: string) => run<PendingTake | undefined>('readonly', (s) => s.get(key) as IDBRequest<PendingTake | undefined>);
export const clearPending = (key: string) => run('readwrite', (s) => s.delete(key));
