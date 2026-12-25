/**
 * Raw release-date values:
 * exact  "YYYY-MM-DD"
 * floor  "<YYYY-MM-DD"  (released on or before)
 * range  "YYYY-MM-DD/YYYY-MM-DD"
 * The lua-derived file also uses the bare LUA_FLOOR_SENTINEL date as a floor (skins older than the
 * AzurLaneLuaScripts commit history).
 */

const LUA_FLOOR_SENTINEL = '2021-08-14';

export function formatReleaseDate(value) {
    if (!value) return null;
    if (value === LUA_FLOOR_SENTINEL) return `${LUA_FLOOR_SENTINEL} 이전`;
    if (value.startsWith('<')) return `${value.slice(1)} 이전`;
    if (value.includes('/')) {
        const [from, to] = value.split('/');
        return `${from.slice(0, 7)} ~ ${to.slice(0, 7)}`;
    }
    return value;
}

export function releaseSortKey(value) {
    if (!value) return '';
    if (value === LUA_FLOOR_SENTINEL) return LUA_FLOOR_SENTINEL;
    if (value.startsWith('<')) return value.slice(1);
    if (value.includes('/')) return value.split('/')[0];
    return value;
}

export function mergeReleaseDates(luaMap, legacyMap) {
    const merged = {};
    const legacy = legacyMap || {};
    for (const [id, value] of Object.entries(luaMap || {})) {
        if (id === '_meta') continue;
        merged[id] = (value === LUA_FLOOR_SENTINEL && legacy[id]) ? legacy[id] : value;
    }
    return merged;
}
