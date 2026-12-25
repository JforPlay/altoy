/** The manifest is ~1MB: never load it at page boot, only on first use. */
import { fetchJSONWithCache, DATA_FOR_TOY_MISC_BASE } from './utils.js';

let manifestPromise = null;
let forceRefresh = false;
let hxPromise = null;

/**
 * Keyed like the expression manifest (`<id>` / `<id>_n`): an empty entry borrows the base painting's faces, a
 * full one has its own. A failure resolves null (no toggle) and the next call retries.
 */
export function ensureHxManifest() {
    hxPromise ??= fetchJSONWithCache(`${DATA_FOR_TOY_MISC_BASE}/hx/manifest.json`)
        .catch((error) => {
            console.warn('검열판 manifest missing', error);
            hxPromise = null;
            return null;
        });
    return hxPromise;
}

/** Null when unavailable: callers render without expressions. The next call retries past the IndexedDB entry. */
export function ensureExpressionManifest() {
    if (!manifestPromise) {
        const promise = fetchJSONWithCache(
            'data/skin/expression_manifest.json',
            { forceRefresh }
        )
            .then((manifest) => {
                if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
                    || Object.keys(manifest).length === 0) {
                    throw new TypeError('Expression manifest must be a non-empty object');
                }
                forceRefresh = false;
                return manifest;
            })
            .catch((error) => {
                console.warn('Expression manifest missing', error);
                forceRefresh = true;
                if (manifestPromise === promise) {
                    manifestPromise = null;
                }
                return null;
            });
        manifestPromise = promise;
    }
    return manifestPromise;
}
