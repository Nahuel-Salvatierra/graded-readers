import type { CefrLevel, Chapter } from "../types";

const DB_NAME = "graded-readers-chapter-cache";
const STORE = "chapters";
const DB_VERSION = 1;
const MAX_ENTRIES = 40;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

type CacheRecord = {
  key: string;
  chapter: Chapter;
  updatedAt: number;
};

function chapterKey(
  slug: string,
  level: CefrLevel,
  chapterId: string,
): string {
  return `${slug}/${level}/${chapterId}`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("indexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error ?? new Error("indexedDB open failed"));
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => Promise<T> | T,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const store = tx.objectStore(STORE);
      Promise.resolve(fn(store)).then(resolve, reject);
      tx.onerror = () => reject(tx.error ?? new Error("indexedDB tx failed"));
    });
  } finally {
    db.close();
  }
}

function idbGet(store: IDBObjectStore, key: string): Promise<CacheRecord | undefined> {
  return new Promise((resolve, reject) => {
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as CacheRecord | undefined);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(store: IDBObjectStore, value: CacheRecord): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = store.put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function idbGetAll(store: IDBObjectStore): Promise<CacheRecord[]> {
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as CacheRecord[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

function idbDelete(store: IDBObjectStore, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function evictIfNeeded(store: IDBObjectStore): Promise<void> {
  const all = await idbGetAll(store);
  const now = Date.now();
  for (const row of all) {
    if (now - row.updatedAt > TTL_MS) {
      await idbDelete(store, row.key);
    }
  }
  const remaining = (await idbGetAll(store)).sort(
    (a, b) => a.updatedAt - b.updatedAt,
  );
  while (remaining.length > MAX_ENTRIES) {
    const oldest = remaining.shift();
    if (!oldest) break;
    await idbDelete(store, oldest.key);
  }
}

export async function getCachedChapter(
  slug: string,
  level: CefrLevel,
  chapterId: string,
): Promise<Chapter | null> {
  try {
    const key = chapterKey(slug, level, chapterId);
    const row = await withStore("readonly", (store) => idbGet(store, key));
    if (!row) return null;
    if (Date.now() - row.updatedAt > TTL_MS) return null;
    return row.chapter;
  } catch {
    return null;
  }
}

export async function putCachedChapter(
  slug: string,
  level: CefrLevel,
  chapterId: string,
  chapter: Chapter,
): Promise<void> {
  try {
    const key = chapterKey(slug, level, chapterId);
    await withStore("readwrite", async (store) => {
      await idbPut(store, { key, chapter, updatedAt: Date.now() });
      await evictIfNeeded(store);
    });
  } catch {
    /* cache is best-effort */
  }
}
