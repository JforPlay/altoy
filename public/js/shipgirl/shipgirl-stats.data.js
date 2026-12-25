'use strict';

import { fetchJSON, fetchJSONWithCache, normalizeRomanNumerals, getSkinThemes } from '../utils.js';
import { mergeReleaseDates, releaseSortKey } from '../skin/skin.dates.js';
import { statTableKey } from '../ship-stat-table.js';

export { statTableKey };

export const FAVORABILITY_BONUS = 1.06;

export const LEVEL = 120;

export const UNAFFECTED_STATS = new Set(['speed', 'luck']);

export const PRIMARY_STATS   = ['health', 'firepower', 'torpedo', 'antiair', 'aviation', 'reload', 'accuracy', 'evasion'];
export const SECONDARY_STATS = ['speed', 'luck', 'asw'];
export const ALL_STATS       = [...PRIMARY_STATS, ...SECONDARY_STATS];

export const SKIN_TAG_KEYS = ['L2D+', 'L2D', '듀얼', '쁘띠모션'];

export const RETROFIT_RARITY = { N: 'R', R: 'SR', SR: 'SSR', SSR: 'UR' };

let state;
let skinDataPromise = null;

export function setup(stateRef) {
    state = stateRef;
    state.skinDataReady = false;
    skinDataPromise = null;
}

export async function loadShipData() {
    const [
        shipInfoData,
        nationalityData,
        shipTypeData,
        attrTypeData,
        researchGoals,
    ] = await Promise.all([
        fetchJSONWithCache('data/ship_info_data.json'),
        fetchJSON('data/mapping/nationality_mapping.json'),
        fetchJSON('data/mapping/ship_type_mapping.json'),
        fetchJSON('data/mapping/attr_type_mapping.json'),
        fetchJSONWithCache('data/shipgirl/fleet_tech_goal.json').catch(() => ({})),
    ]);

    state.shipInfoData    = shipInfoData;
    state.nationalityData = nationalityData;
    state.shipTypeData    = shipTypeData;
    state.attrTypeData    = attrTypeData;
    state.researchTypeByName = buildResearchTypeMap(researchGoals);

    computeShipData();
}

/** Joined by name because fleet_tech_goal.json carries no gid. */
function buildResearchTypeMap(goals) {
    const map = new Map();
    for (const [name, goal] of Object.entries(goals || {})) {
        const type = goal && goal.rarity_type;
        if (type) map.set(researchNameKey(name), type);
    }
    return map;
}

function researchNameKey(name) {
    return normalizeRomanNumerals(String(name)).replace(/\s+/g, '');
}

export function ensureSkinData() {
    if (state.skinDataReady) {
        return Promise.resolve(state.skinSubsetData);
    }
    if (skinDataPromise) return skinDataPromise;

    skinDataPromise = (async () => {
        const [
            skinSubsetData,
            skinReleaseDates,
            skinReleaseDatesLegacy,
        ] = await Promise.all([
            fetchJSON('data/skin/skin_voiceline_data_subset.json'),
            fetchJSON('data/skin/skin_release_dates.json'),
            fetchJSON('data/skin/skin_release_dates_legacy.json').catch(() => ({})),
        ]);

        if (!Array.isArray(skinSubsetData) || skinSubsetData.length === 0) {
            throw new Error('Skin stats data is empty or malformed.');
        }
        if (!skinReleaseDates || typeof skinReleaseDates !== 'object' || Array.isArray(skinReleaseDates)) {
            throw new Error('Skin release-date data is malformed.');
        }

        state.skinSubsetData = skinSubsetData;
        state.skinReleaseDates = mergeReleaseDates(
            skinReleaseDates,
            skinReleaseDatesLegacy
        );
        computeSkinData();
        state.skinDataReady = true;
        return state.skinSubsetData;
    })().catch((error) => {
        skinDataPromise = null;
        throw error;
    });

    return skinDataPromise;
}

/**
 * The 개조 bonus is added after the affinity multiply and before the one floor (ship.lua:1046,1080-1094,1438).
 * Its `equipment_proficiency_*` keys drop out by not being in ALL_STATS.
 */
export function computeShipStats(ship, useRetrofit) {
    const maxKey = statTableKey(ship, useRetrofit);

    const base   = ship.base[maxKey]   || {};
    const growth = ship.growth[maxKey] || {};
    const enhance = ship.enhance        || {};
    const retrofitBonus = (useRetrofit && ship.retrofit && ship.retrofit.bonus) || {};

    const result = {};
    for (const stat of ALL_STATS) {
        const baseVal    = base[stat]    || 0;
        const growthVal  = growth[stat]  || 0;
        const enhanceVal = enhance[stat] || 0;
        const bonus      = UNAFFECTED_STATS.has(stat) ? 1.0 : FAVORABILITY_BONUS;

        result[stat] = Math.floor(
            (baseVal + growthVal * (LEVEL - 1) / 1000 + enhanceVal) * bonus
            + (retrofitBonus[stat] || 0)
        );
    }
    return result;
}

function parseSkinTags(tagStr) {
    if (!tagStr || tagStr === 'X') return [];
    // The game's shop files 특수 쁘띠모션 under 쁘띠모션.
    return tagStr.split(',').map(t => t.trim().replace('특수 쁘띠모션', '쁘띠모션')).filter(Boolean);
}

export function classifyGimmick(skin) {
    const tags = parseSkinTags(skin['스킨 태그']);
    const result = new Set();
    if (tags.includes('L2D+'))      result.add('L2D+');
    else if (tags.includes('L2D'))  result.add('L2D');
    if (tags.includes('듀얼'))      result.add('듀얼');
    if (tags.includes('쁘띠모션')) result.add('쁘띠모션');
    if (result.size === 0)          result.add('일반');
    return result;
}

function computeSkinStats(shipName, predicate) {
    const normalizedName = normalizeRomanNumerals(shipName);
    const skins = state.skinByShip.get(normalizedName) || [];

    let total        = 0;
    let l2dPlus      = 0;
    let l2d          = 0;
    let dual         = 0;
    let petitMotion  = 0;
    let totalGems    = 0;
    let latestDate   = null;
    const skinTypes  = {};

    for (const skin of skins) {
        if (predicate && !predicate(skin)) continue;
        total++;

        const tags = parseSkinTags(skin['스킨 태그']);
        if (tags.includes('L2D+'))      l2dPlus++;
        else if (tags.includes('L2D'))  l2d++;
        if (tags.includes('듀얼'))      dual++;
        if (tags.includes('쁘띠모션')) petitMotion++;

        const gems = skin['재화'];
        if (gems != null) totalGems += gems;

        const skinId   = String(skin['클뜯 id']);
        const dateStr  = releaseSortKey(state.skinReleaseDates[skinId]);
        if (dateStr) {
            if (!latestDate || dateStr > latestDate) latestDate = dateStr;
        }

        const typeLabel = skin['스킨 타입 - 한글'] || '기본';
        skinTypes[typeLabel] = (skinTypes[typeLabel] || 0) + 1;
    }

    let daysSinceLast = null;
    if (latestDate) {
        const today     = new Date();
        const latest    = new Date(latestDate);
        const diffMs    = today - latest;
        daysSinceLast   = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    }

    return {
        total,
        'L2D+':      l2dPlus,
        'L2D':       l2d,
        '듀얼':      dual,
        '쁘띠모션':  petitMotion,
        totalGems,
        latestDate,
        daysSinceLast,
        skinTypes,
    };
}

/** Known name mismatches between skin_voiceline_data_subset and ship_info_data */
const SKIN_NAME_ALIASES = new Map([
    ['키즈나 아이·Elegant', '키즈나 아이 - 엘레강트'],
    ['키즈나 아이·Anniversary', '키즈나 아이 - 애니버서리'],
    ['키즈나 아이·SuperGamer', '키즈나 아이 - 슈퍼 게이머'],
]);

function normalizeSkinName(rawName) {
    const aliased = SKIN_NAME_ALIASES.get(rawName);
    return normalizeRomanNumerals(aliased || rawName);
}

/**
 * Consumers read `entry.rarity` / `entry.shipType`, never the `entry.ship` fields: recomputeCombatStats
 * refills them for the 개조 toggle.
 */
function computeShipData() {
    state.shipStats = [];
    for (const ship of state.shipInfoData) {
        if (!ship.name || !ship.rarity) continue;

        const entry = {
            ship,
            combat:      null,
            rarity:      ship.rarity,
            shipType:    ship.type,
            displayName: ship.name,
            isRetrofit:  !!ship.retrofit,
            research:    state.researchTypeByName.get(researchNameKey(ship.name)) || null,
            skin:        null,
            skinFull:    null,
        };
        state.shipStats.push(entry);
    }
    recomputeCombatStats();

    state.shipStatsById = new Map();
    for (const entry of state.shipStats) {
        if (entry.ship.id != null) {
            state.shipStatsById.set(String(entry.ship.id), entry);
        }
    }
}

function computeSkinData() {
    state.skinByShip = new Map();
    for (const skin of state.skinSubsetData) {
        const rawName = skin['함순이 이름'];
        if (!rawName) continue;
        const key = normalizeSkinName(rawName);
        if (!state.skinByShip.has(key)) state.skinByShip.set(key, []);
        state.skinByShip.get(key).push(skin);
    }

    for (const entry of state.shipStats) {
        const skinFull = computeSkinStats(entry.ship.name);
        entry.skinFull = skinFull;
        entry.skin = skinFull;
    }
}

export function getNationalityName(id) {
    const entry = state.nationalityData[String(id)];
    return entry ? entry.name : String(id);
}

export function getShipTypeName(type) {
    const entry = state.shipTypeData[String(type)];
    return entry ? entry.type_name : String(type);
}

export function getAttrKoreanName(statName) {
    if (!statName) return '';
    const lower = statName.toLowerCase();
    const attr = Object.values(state.attrTypeData).find(
        a => a.name === lower || a.name2 === lower
    );
    return attr ? attr.condition : statName;
}

export function getSkinTypeList() {
    return getSkinThemes(state.skinSubsetData);
}

export function recomputeCombatStats() {
    const useRetrofit = state.showRetrofit !== false;
    for (const entry of state.shipStats) {
        const on = useRetrofit && entry.isRetrofit;
        entry.combat      = computeShipStats(entry.ship, on);
        entry.rarity      = on ? (RETROFIT_RARITY[entry.ship.rarity] || entry.ship.rarity) : entry.ship.rarity;
        entry.shipType    = (on && entry.ship.retrofit.type) || entry.ship.type;
        entry.displayName = on ? `${entry.ship.name}·改` : entry.ship.name;
    }
}

export function recomputeSkinStats(predicate) {
    if (!state.skinDataReady) return;
    for (const entry of state.shipStats) {
        entry.skin = predicate
            ? computeSkinStats(entry.ship.name, predicate)
            : entry.skinFull;
    }
}

