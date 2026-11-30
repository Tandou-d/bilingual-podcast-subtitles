(function (root) {
  'use strict';

  const DB_NAME = 'ytbs_translation_cache_v1';
  const STORE_NAME = 'tracks';
  const MAX_ENTRIES = 120;

  let dbPromise = null;

  function openDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            store.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function makeCacheKey({ videoId, trackKey, targetLang, engine, model }) {
    const modelPart = engine === 'openai' || engine === 'gemini' ? `:${model || ''}` : '';
    return `${videoId}|${trackKey}|${targetLang}|${engine}${modelPart}`;
  }

  async function loadTranslations(cacheKey) {
    const db = await openDb();
    if (!db) return {};
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(cacheKey);
        req.onsuccess = () => {
          resolve((req.result && req.result.map) || {});
        };
        req.onerror = () => resolve({});
      } catch (_) {
        resolve({});
      }
    });
  }

  async function saveTranslations(cacheKey, map) {
    const db = await openDb();
    if (!db || !map) return;

    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put({
          key: cacheKey,
          map,
          updatedAt: Date.now()
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_) {
        resolve();
      }
    });

    pruneIfNeeded(db).catch(() => {});
  }

  async function pruneIfNeeded(db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const countReq = store.count();
        countReq.onsuccess = () => {
          const excess = countReq.result - MAX_ENTRIES;
          if (excess <= 0) return resolve();
          const idx = store.index('updatedAt');
          let deleted = 0;
          const cursorReq = idx.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor || deleted >= excess) return resolve();
            cursor.delete();
            deleted++;
            cursor.continue();
          };
          cursorReq.onerror = () => resolve();
        };
        countReq.onerror = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }

  async function clearAll() {
    const db = await openDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }

  root.YTBS_CACHE = {
    makeCacheKey,
    loadTranslations,
    saveTranslations,
    clearAll
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
