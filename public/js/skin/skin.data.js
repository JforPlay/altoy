import { fetchJSONWithCache, normalizeRomanNumerals, createSearchIndex, ensureFuse } from '../utils.js';
import { mergeReleaseDates, formatReleaseDate } from './skin.dates.js';
import { buildGidMap, resolveCharByGid, baseGid } from './skin.gid.js';

const state = {
    skinIndex: null,
    // Roman-normalized character name -> { name (as the index spells it), entry }. The index keys are raw;
    // lookups arrive normalized.
    charByName: null,
    charBySkin: null,        // skin display name -> owning character name (names are index-unique)
    skinDataCache: {},
    characterFuse: null,
    allCharacterNames: [],
    gidMap: null,
    fusePromise: null,
    releaseDates: null,
    releaseDatesPromise: null,
    filterData: null
};

async function loadReleaseDates() {
    const [luaMap, legacyMap] = await Promise.all([
        fetchJSONWithCache('data/skin/skin_release_dates.json').catch(e => {
            console.warn('Release dates missing', e);
            return {};
        }),
        fetchJSONWithCache('data/skin/skin_release_dates_legacy.json').catch(e => {
            console.warn('Legacy release dates missing', e);
            return {};
        })
    ]);
    try {
        return mergeReleaseDates(luaMap, legacyMap);
    } catch (e) {
        console.warn('Release date merge failed', e);
        return {};
    }
}

/** Not part of `init()`: only the skin caption reads the dates, so page boot should not pay for the two files. */
function ensureReleaseDates() {
    if (!state.releaseDatesPromise) {
        state.releaseDatesPromise = loadReleaseDates().then((dates) => {
            state.releaseDates = dates || {};
            return state.releaseDates;
        });
    }
    return state.releaseDatesPromise;
}

async function init() {
    try {
        const skinIndex = await fetchJSONWithCache('data/skin/skin_voiceline_index.json');

        state.skinIndex = skinIndex;

        state.charByName = new Map();
        state.charBySkin = new Map();
        for (const [name, entry] of Object.entries(skinIndex.characters)) {
            const key = normalizeRomanNumerals(name);
            if (!state.charByName.has(key)) state.charByName.set(key, { name, entry });
            for (const skin of entry.skins || []) {
                if (!state.charBySkin.has(skin.name)) state.charBySkin.set(skin.name, name);
            }
        }

        state.allCharacterNames = Object.keys(skinIndex.characters)
            .map(name => normalizeRomanNumerals(name))
            .filter(Boolean);
        state.allCharacterNames = [...new Set(state.allCharacterNames)]
            .sort(customSort);

        state.gidMap = buildGidMap(skinIndex.characters);

        // Not awaited: Fuse comes from a CDN, and searchCharacters matches substrings until it is here.
        ensureCharacterFuse();

        return true;
    } catch (e) {
        console.error('SkinData init failed', e);
        return false;
    }
}

/** Only a link whose name has no exact match waits for this. */
function ensureCharacterFuse() {
    state.fusePromise ??= ensureFuse().then(() => {
        const fuseList = state.allCharacterNames.map(name => ({ name }));
        state.characterFuse = createSearchIndex(fuseList, { keys: ['name'], threshold: 0.4 });
    });
    return state.fusePromise;
}

async function loadCharacterData(charName) {
    const normalized = normalizeRomanNumerals(charName);
    if (state.skinDataCache[normalized]) {
        return state.skinDataCache[normalized];
    }

    const indexEntry = state.charByName?.get(normalized)?.entry;
    if (!indexEntry) return [];

    const charData = await fetchJSONWithCache(`data/skin/skin_characters/${indexEntry.hash}.json`);
    state.skinDataCache[normalized] = charData;
    return charData;
}

function getCategory(str) {
    if (!str) return 4;
    if (/^[가-힣]/.test(str)) return 1;
    if (/^[a-zA-Z]/.test(str)) return 2;
    if (/^[0-9]/.test(str)) return 3;
    return 4;
}

function customSort(a, b) {
    const catA = getCategory(a);
    const catB = getCategory(b);
    if (catA !== catB) return catA - catB;
    return a.localeCompare(b, 'ko');
}

function searchCharacters(query) {
    const normalizedQuery = normalizeRomanNumerals(query || '').trim();
    const lowerQuery = normalizedQuery.toLowerCase();

    if (!state.characterFuse) {
        const names = lowerQuery
            ? state.allCharacterNames.filter(name => name.toLowerCase().includes(lowerQuery))
            : state.allCharacterNames;
        return names.map(name => ({ item: { name }, matches: [], score: lowerQuery ? 0.2 : 0 }));
    }

    if (!normalizedQuery) {
        return state.characterFuse.getIndex().docs.map(doc => ({ item: doc, matches: [] }));
    }
    return state.characterFuse.search(normalizedQuery);
}

function getSkinsForCharacter(charName) {
    const hit = state.charByName?.get(normalizeRomanNumerals(charName));
    return hit ? hit.entry.skins.map(s => s.name) : [];
}

async function getSkinByName(skinName) {
    for (const charData of Object.values(state.skinDataCache)) {
        const found = charData.find(row => row['한글 함순이 + 스킨 이름'] === skinName);
        if (found) return found;
    }

    const charName = state.charBySkin?.get(skinName);
    if (!charName) return null;
    const charData = await loadCharacterData(charName);
    return charData.find(row => row['한글 함순이 + 스킨 이름'] === skinName) || null;
}

function getReleaseDate(skinId) {
    if (!state.releaseDates) return null;
    return formatReleaseDate(state.releaseDates[String(skinId)]);
}

/**
 * Memoized, and callers SHARE the returned rows: skin.detail.search.js stamps `search`/`shipType` onto them.
 * Never overwrite an index-derived field.
 */
function getSkinFilterData() {
    if (!state.skinIndex) return { pool: [], filters: { rarities: [], types: [], tags: [], nations: [] } };
    if (state.filterData) return state.filterData;

    const pool = [];
    const rarities = new Set();
    const types = new Set();
    const tagKeywords = new Set();
    const nations = new Set();

    for (const [charName, entry] of Object.entries(state.skinIndex.characters)) {
        const gid = baseGid(entry.skins.map(s => s.clientId));
        entry.skins.forEach(skin => {
            const tagList = skin.tag
                ? skin.tag.split(',').map(t => t.trim()).filter(t => t && t !== 'X' && !/^\d+$/.test(t))
                : [];

            pool.push({
                charName,
                skinName: skin.name,
                clientId: skin.clientId ?? null,
                gid,
                rarity: skin.rarity || '',
                type: skin.type || '',
                tag: skin.tag || '',
                tagList,
                nation: skin.nation || ''
            });

            if (skin.rarity) rarities.add(skin.rarity);
            if (skin.type) types.add(skin.type);
            tagList.forEach(t => tagKeywords.add(t));
            if (skin.nation) nations.add(skin.nation);
        });
    }

    // Ascending (common→rare); not utils.RARITY_TIERS_DESC.
    const rarityOrder = ['N', 'R', 'SR', 'SSR', 'UR'];
    state.filterData = {
        pool,
        filters: {
            rarities: [...rarities].sort((a, b) => rarityOrder.indexOf(a) - rarityOrder.indexOf(b)),
            types: [...types].sort((a, b) => a.localeCompare(b, 'ko')),
            tags: [...tagKeywords].sort((a, b) => a.localeCompare(b, 'ko')),
            nations: [...nations].sort()
        }
    };
    return state.filterData;
}

function getAllCharacterNames() {
    return state.allCharacterNames;
}

function getCharacterNameByGid(gid) {
    return resolveCharByGid(state.gidMap, gid);
}

function getCharacterGid(charName) {
    const hit = state.charByName?.get(normalizeRomanNumerals(charName));
    return hit ? baseGid(hit.entry.skins.map(s => s.clientId)) : null;
}

export {
    init,
    ensureCharacterFuse,
    searchCharacters,
    getSkinsForCharacter,
    getSkinByName,
    loadCharacterData,
    getAllCharacterNames,
    getCharacterNameByGid,
    getCharacterGid,
    getReleaseDate,
    ensureReleaseDates,
    loadReleaseDates,
    getSkinFilterData
};
