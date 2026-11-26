"use client";

/**
 * Tiny promise wrapper over IndexedDB (no dependency). Two stores:
 *  - kv:     cached bootstrap, session staff, offline PIN verifiers
 *  - outbox: offline sales waiting to be sent, keyed by id, ordered by createdAt
 */
const DB = "integrated-pos";
const VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "id" }).createIndex("createdAt", "createdAt");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function tx<T>(store: "kv" | "outbox", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        t.oncomplete = () => resolve(req.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export const kv = {
  get: <T>(key: string) => tx<T | undefined>("kv", "readonly", (s) => s.get(key) as IDBRequest<T | undefined>).catch(() => undefined),
  set: (key: string, value: unknown) => tx("kv", "readwrite", (s) => s.put(value, key)).then(() => undefined),
  del: (key: string) => tx("kv", "readwrite", (s) => s.delete(key)).then(() => undefined),
};

export const outboxStore = {
  all: <T>() => tx<T[]>("outbox", "readonly", (s) => s.index("createdAt").getAll() as IDBRequest<T[]>),
  put: <T extends { id: string }>(value: T) => tx("outbox", "readwrite", (s) => s.put(value)).then(() => undefined),
  del: (id: string) => tx("outbox", "readwrite", (s) => s.delete(id)).then(() => undefined),
};
