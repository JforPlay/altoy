/** Import cycle with utils.js: read its symbols only inside functions, never at import time. */

import { getStorageItem, setStorageItem, debounce } from './utils.js';

/**
 * parse(value): gets the unwrapped value, null when empty or malformed; must never throw.
 * onRemoteChange(state): another tab wrote the key, or a Drive pull in this one.
 * debounce (ms): a save still pending is written on `pagehide`.
 * version: wraps writes in {v, d}.
 * migrate(oldVersion, oldData): runs when the stored version differs; 0 = un-versioned.
 * Returns { load, save, close }.
 */
export function syncedStorage(key, options) {
    const {
        parse,
        onRemoteChange,
        debounce: debounceMs,
        version,
        migrate,
    } = options || {};

    if (!key || typeof parse !== 'function') {
        throw new Error('syncedStorage requires a key and a parse function');
    }

    function unwrap(raw) {
        if (raw == null || raw === '') return null;
        let parsed;
        try {
            parsed = JSON.parse(raw);
        } catch {
            return null;
        }
        if (version == null) return parsed;
        const isEnvelope = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            && 'v' in parsed && 'd' in parsed;
        if (isEnvelope) {
            if (parsed.v === version) return parsed.d;
            return typeof migrate === 'function' ? migrate(parsed.v, parsed.d) : parsed.d;
        }
        return typeof migrate === 'function' ? migrate(0, parsed) : parsed;
    }

    function wrap(state) {
        const payload = version != null ? { v: version, d: state } : state;
        return JSON.stringify(payload);
    }

    function load() {
        try {
            return parse(unwrap(getStorageItem(key, null)));
        } catch (err) {
            console.error(`syncedStorage(${key}): load failed`, err);
            return parse(null);
        }
    }

    function writeNow(state) {
        try {
            setStorageItem(key, wrap(state));
        } catch (err) {
            console.error(`syncedStorage(${key}): save failed`, err);
        }
    }

    let pending = null;

    function flush() {
        if (!pending) return;
        const { state } = pending;
        pending = null;
        writeNow(state);
    }

    const flushSoon = debounceMs > 0 ? debounce(flush, debounceMs) : flush;

    function save(state) {
        pending = { state };
        flushSoon();
    }

    function onStorage(e) {
        if (e.key !== key || typeof onRemoteChange !== 'function') return;
        try {
            onRemoteChange(parse(unwrap(e.newValue)));
        } catch (err) {
            console.error(`syncedStorage(${key}): onRemoteChange failed`, err);
        }
    }

    if (typeof window !== 'undefined') {
        window.addEventListener('storage', onStorage);
        if (debounceMs > 0) window.addEventListener('pagehide', flush);
    }

    return {
        load,
        save,
        close() {
            flush();
            if (typeof window !== 'undefined') {
                window.removeEventListener('storage', onStorage);
                window.removeEventListener('pagehide', flush);
            }
        },
    };
}
