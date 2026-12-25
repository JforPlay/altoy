/**
 * Resolve by ship-group id, never by name: spellings drift across data sources (upstream 아드미럴 히퍼 vs canonical
 * 아드미랄 히퍼), so a name match can land on 아드미랄 히퍼·META, a DIFFERENT ship. Must stay importable by Node: no
 * window/document/fetch.
 */
import { normalizeRomanNumerals } from '../utils.js';

export function buildGidMap(characters) {
    const map = new Map();
    const bestClientId = new Map();
    for (const [rawName, entry] of Object.entries(characters || {})) {
        const name = normalizeRomanNumerals(rawName);
        if (!name || !entry || !Array.isArray(entry.skins)) continue;
        for (const skin of entry.skins) {
            const cid = Number(skin && skin.clientId);
            if (!Number.isFinite(cid)) continue;
            const gid = Math.floor(cid / 10);
            const prev = bestClientId.get(gid);
            if (prev === undefined || cid < prev) {
                bestClientId.set(gid, cid);
                map.set(gid, name);
            }
        }
    }
    return map;
}

export function baseGid(clientIds) {
    const ids = (clientIds || []).filter(v => v !== '' && v != null).map(Number).filter(Number.isFinite);
    return ids.length ? Math.floor(Math.min(...ids) / 10) : null;
}

export function resolveCharByGid(gidMap, gid) {
    if (!gidMap || gid === null || gid === undefined || gid === '') return '';
    const n = Number(gid);
    if (!Number.isFinite(n)) return '';
    return gidMap.get(n) || '';
}
