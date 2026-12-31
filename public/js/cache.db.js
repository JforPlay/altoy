/** Import cycle with utils.js: read its symbols only inside functions, never at import time. */

import { DATA_VERSION, getBasePath, fetchJSON } from './utils.js';

const CacheDB = {
    DB_NAME: 'altoy-cache',
    DB_VERSION: 1,
    STORE_NAME: 'json-cache',
    _db: null,

    async open() {
        if (this._db) return this._db;

        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.DB_NAME, this.DB_VERSION);

            request.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(this.STORE_NAME)) {
                    const store = db.createObjectStore(this.STORE_NAME, { keyPath: 'url' });
                    store.createIndex('timestamp', 'timestamp', { unique: false });
                }
            };

            request.onsuccess = (e) => {
                const db = e.target.result;
                // Without this, deleting the database while a second tab is open blocks every later open():
                // each page then waits on its spinner until that tab closes.
                db.onversionchange = () => {
                    db.close();
                    if (this._db === db) this._db = null;
                };
                this._db = db;
                resolve(db);
            };

            request.onerror = (e) => {
                console.warn('IndexedDB open failed:', e.target.error);
                reject(e.target.error);
            };
        });
    },

    async get(url) {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.STORE_NAME, 'readonly');
            const store = tx.objectStore(this.STORE_NAME);
            const request = store.get(url);
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error);
        });
    },

    async put(url, data) {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.STORE_NAME, 'readwrite');
            const store = tx.objectStore(this.STORE_NAME);
            store.put({ url, data, timestamp: Date.now() });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    },

    async delete(url) {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.STORE_NAME, 'readwrite');
            const store = tx.objectStore(this.STORE_NAME);
            store.delete(url);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    },

    async clear() {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.STORE_NAME, 'readwrite');
            const store = tx.objectStore(this.STORE_NAME);
            store.clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    },

    async purgeOld(maxAge) {
        const db = await this.open();
        const cutoff = Date.now() - maxAge;
        let removed = 0;

        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.STORE_NAME, 'readwrite');
            const store = tx.objectStore(this.STORE_NAME);
            const index = store.index('timestamp');
            const range = IDBKeyRange.upperBound(cutoff);
            const cursor = index.openCursor(range);

            cursor.onsuccess = (e) => {
                const c = e.target.result;
                if (c) {
                    c.delete();
                    removed++;
                    c.continue();
                }
            };

            tx.oncomplete = () => resolve(removed);
            tx.onerror = () => reject(tx.error);
        });
    }
};

let _cacheVersionCheck = null;
function _ensureCacheVersion() {
    // One shared promise: a parallel caller must wait for the clear, not skip it.
    return (_cacheVersionCheck ??= (async () => {
        try {
            const key = '__data_version__';
            const cached = await CacheDB.get(key);
            if (!cached || cached.data !== DATA_VERSION) {
                await CacheDB.clear();
                await CacheDB.put(key, DATA_VERSION);
            }
        } catch (e) { /* IndexedDB unavailable, skip */ }
    })());
}

/** Options: maxAge (ms, default 24 h), forceRefresh (skip the cached copy, default false). */
export async function fetchJSONWithCache(url, options = {}) {
    const { maxAge = 24 * 60 * 60 * 1000, forceRefresh = false } = options;

    await _ensureCacheVersion();

    let cacheKey = url;
    if (!url.startsWith('http') && !url.startsWith('/')) {
        cacheKey = `${getBasePath()}/${url}`;
    }

    if (!forceRefresh) {
        try {
            const cached = await CacheDB.get(cacheKey);
            if (cached && (Date.now() - cached.timestamp) < maxAge) {
                return cached.data;
            }
        } catch (e) {
            // IndexedDB unavailable, fall through to network
        }
    }

    const data = await fetchJSON(url);

    CacheDB.put(cacheKey, data).catch(() => {});

    return data;
}

export async function clearJSONCache() {
    try {
        await CacheDB.clear();
    } catch (e) {
        console.warn('Failed to clear cache:', e);
    }
}

export async function purgeOldCache(maxAge = 7 * 24 * 60 * 60 * 1000) {
    try {
        return await CacheDB.purgeOld(maxAge);
    } catch (e) {
        console.warn('Failed to purge cache:', e);
        return 0;
    }
}
