import { fetchJSONWithCache, DATA_FOR_TOY_BASE } from '../utils.js';
import { combinedSurfaceDps } from './equip.compare.logic.js';
import { weaponSalvoDuration } from '../engine/damage/salvo-timing.js';

let state;
let upgradeTemplatePromise = null;

const DATA_CACHE_MAX_AGE = 24 * 60 * 60 * 1000;

export function setup(stateRef) {
    state = stateRef;
}

function loadJsonState(stateKey, promiseKey, url, warningMessage, onLoad = null) {
    if (state[stateKey]) return Promise.resolve(state[stateKey]);
    if (state[promiseKey]) return state[promiseKey];

    state[promiseKey] = fetchJSONWithCache(url, { maxAge: DATA_CACHE_MAX_AGE })
        .then(data => {
            state[stateKey] = data;
            if (typeof onLoad === 'function') onLoad(data);
            return data;
        })
        .catch(error => {
            console.warn(warningMessage, error);
            state[promiseKey] = null;
            return null;
        });

    return state[promiseKey];
}

export async function loadLiteData() {
    state.equipData = await fetchJSONWithCache('data/equip/equip_data_lite.json', { maxAge: DATA_CACHE_MAX_AGE });
    state.filteredData = [...state.equipData];
}

export async function loadFullData() {
    return loadJsonState(
        'fullEquipData',
        'fullEquipDataPromise',
        'data/equip/equip_data_full.json',
        'Failed to load full equipment data:'
    );
}

export async function loadStatisticsData() {
    return loadJsonState(
        'statisticsData',
        'statisticsDataPromise',
        'data/equip/equip_data_statistics.json',
        'Failed to load statistics data:'
    );
}

/** Soft-fail on purpose: missing commentary must never blank the equip list. */
export async function loadHearingData() {
    if (state.hearingLoaded) return state.hearing;
    if (state.hearingPromise) return state.hearingPromise;

    state.hearingPromise = fetchJSONWithCache('data/equip/equip_hearing.json', { maxAge: DATA_CACHE_MAX_AGE })
        .then(data => {
            state.hearing = data?.entries || {};
            state.hearingLoaded = true;
            return state.hearing;
        })
        .catch(error => {
            console.warn('Failed to load hearing data:', error);
            state.hearing = {};
            state.hearingPromise = null;
            return state.hearing;
        });

    return state.hearingPromise;
}

export function getHearingEntry(id) {
    return state.hearing?.[String(id)] || null;
}

export async function loadEquipCodeData() {
    return loadJsonState('equipCodeData', 'equipCodeDataPromise', 'data/mapping/equip_data_code.json', 'Failed to load equipment code data:');
}

export async function loadWeaponData() {
    return loadJsonState('weaponData', 'weaponDataPromise', 'data/sim/weapon_chunks/equips.json', 'Failed to load weapon data:', clearResolvedWeapons);
}

let upgradeEquipIds = null;

export async function loadUpgradeTemplateData() {
    if (upgradeEquipIds) return upgradeEquipIds;
    if (upgradeTemplatePromise) return upgradeTemplatePromise;

    upgradeTemplatePromise = fetchJSONWithCache('data/equip/equip_upgrade_template.json', { maxAge: DATA_CACHE_MAX_AGE })
        .then(templates => {
            upgradeEquipIds = new Set();
            for (const tmpl of Object.values(templates)) {
                if (tmpl.equipments) {
                    for (const [, , equipId] of tmpl.equipments) {
                        upgradeEquipIds.add(equipId);
                    }
                }
            }
            return upgradeEquipIds;
        })
        .catch(error => {
            console.warn('Failed to load upgrade template data:', error);
            upgradeTemplatePromise = null;
            return null;
        });

    return upgradeTemplatePromise;
}

export function isInUpgradeTree(equipId) {
    return upgradeEquipIds ? upgradeEquipIds.has(equipId) : false;
}

export async function ensureCompareData() {
    await Promise.all([
        loadFullData(),
        loadStatisticsData(),
        loadEquipCodeData(),
        loadWeaponData(),
    ]);
}

export async function ensureDetailData() {
    await Promise.all([
        ensureCompareData(),
        loadWeaponNameData(),
        loadUpgradeTemplateData(),
    ]);
}

const EQUIP_BASE_URL = `${DATA_FOR_TOY_BASE}/equips`;
const SP_WEAPON_BASE_URL = `${DATA_FOR_TOY_BASE}/spweapon`;

export function getEquipIconUrl(iconId) {
    if (!iconId || iconId === '1') return '';
    return `${EQUIP_BASE_URL}/${iconId}.webp`;
}

export function getSPWeaponIconUrl(iconId) {
    if (!iconId) return '';
    return `${SP_WEAPON_BASE_URL}/${iconId}.webp`;
}

export function getRarityBgUrl(rarity) {
    return `${DATA_FOR_TOY_BASE}/weaponframes/bg${rarity - 1}.webp`;
}

export function getUniqueTypes() {
    if (!state.equipData) return [];
    const types = new Map();
    for (const equip of state.equipData) {
        if (!types.has(equip.type)) {
            types.set(equip.type, {
                id: equip.type,
                name: equip.type_name || `타입 ${equip.type}`,
                name2: equip.type_name2 || '',
            });
        }
    }
    return [...types.values()].sort((a, b) => a.id - b.id);
}

export function getUniqueNationalities() {
    if (!state.equipData) return [];
    const nations = new Map();
    for (const equip of state.equipData) {
        if (equip.nationality && !nations.has(equip.nationality)) {
            nations.set(equip.nationality, {
                id: equip.nationality,
                name: equip.nation_name || `진영 ${equip.nationality}`,
                code: equip.nation_code || '',
            });
        }
    }
    return [...nations.values()].sort((a, b) => a.id - b.id);
}

export function getUniqueLabels() {
    if (!state.equipData) return [];
    const labelSet = new Set();
    for (const equip of state.equipData) {
        if (equip.label) {
            for (const l of equip.label) {
                labelSet.add(l);
            }
        }
    }
    return [...labelSet].sort();
}

export async function getFullEquipData(equipId) {
    if (!state.fullEquipData) {
        await loadFullData();
    }
    if (!state.fullEquipData) return null;
    return state.fullEquipData[String(equipId)] || null;
}

export function getLevelStatistics(levelId) {
    if (!state.statisticsData) return null;
    return state.statisticsData[String(levelId)] || null;
}

export function getWeaponProperty(weaponId) {
    if (!state.weaponData) return null;
    return resolveWeaponProperty(weaponId);
}

const resolvedWeaponPropertyCache = new Map();

export function clearResolvedWeapons() {
    resolvedWeaponPropertyCache.clear();
}

function resolveWeaponProperty(weaponId, seen = new Set()) {
    const key = String(weaponId);
    if (resolvedWeaponPropertyCache.has(key)) {
        return resolvedWeaponPropertyCache.get(key);
    }

    const entry = state.weaponData.weapons[key];
    if (!entry) return null;

    if (entry.base == null || seen.has(key)) {
        resolvedWeaponPropertyCache.set(key, entry);
        return entry;
    }

    seen.add(key);
    const base = resolveWeaponProperty(entry.base, seen);
    if (!base) {
        resolvedWeaponPropertyCache.set(key, entry);
        return entry;
    }

    const resolved = { ...base };
    for (const [prop, value] of Object.entries(entry)) {
        if (value != null) resolved[prop] = value;
    }
    resolvedWeaponPropertyCache.set(key, resolved);
    return resolved;
}

export function getBulletTemplate(bulletId) {
    return state.weaponData?.bullets[String(bulletId)] || null;
}

export function getAircraftTemplate(aircraftId) {
    return state.weaponData?.aircraft[String(aircraftId)] || null;
}

export function getBarrageTemplate(barrageId) {
    return state.weaponData?.barrages[String(barrageId)] || null;
}

/**
 * A barrage fires (senior_repeat+1) waves of (primal_repeat+1) bullets each; `delay` spaces bullets within a
 * wave, `senior_delay` spaces the waves.
 */
export function getFiringPattern(weaponProperty) {
    if (!weaponProperty || !Array.isArray(weaponProperty.barrage_ID)) return null;

    const phrases = [];
    for (const barrageId of weaponProperty.barrage_ID) {
        const barrage = getBarrageTemplate(barrageId);
        if (!barrage) continue;

        const waves = (barrage.senior_repeat || 0) + 1;
        const bulletsPerWave = (barrage.primal_repeat || 0) + 1;
        const total = waves * bulletsPerWave;
        if (total <= 1) continue;

        const delay = barrage.delay || 0;
        const seniorDelay = barrage.senior_delay || 0;
        const intraMatters = bulletsPerWave > 1 && delay > 0;
        const interMatters = waves > 1 && seniorDelay > 0;

        let phrase;
        if (!intraMatters && !interMatters) {
            phrase = `${total}발 동시 발사`;
        } else if (intraMatters && !interMatters) {
            phrase = `${total}발 · ${delay}s 간격 연사`;
        } else if (!intraMatters && bulletsPerWave === 1) {
            phrase = `${total}발 · ${seniorDelay}s 간격 연사`;
        } else if (!intraMatters) {
            phrase = `${bulletsPerWave}발씩 ${seniorDelay}s 간격, ${waves}회 연사`;
        } else {
            phrase = `${bulletsPerWave}발씩 ${waves}회 · 묶음간 ${seniorDelay}s / 탄간 ${delay}s`;
        }
        phrases.push(phrase);
    }

    if (!phrases.length) return null;
    return [...new Set(phrases)].join(' + ');
}

export function getBulletCount(weaponProperty) {
    const ids = weaponProperty && weaponProperty.barrage_ID;
    if (!Array.isArray(ids)) return 1;
    let total = 0;
    for (const id of ids) {
        const b = getBarrageTemplate(id);
        if (b) total += ((b.primal_repeat || 0) + 1) * ((b.senior_repeat || 0) + 1);
    }
    return total || 1;
}

/** Rarity → max enhance level index. Some equips carry synthetic max-enhance
 *  level entries beyond the real cap; those must not be selectable. */
const ENHANCE_CAP = { 2: 3, 3: 6, 4: 11, 5: 13, 6: 13 };

export function getVisibleLevelCount(equip) {
    const rarityCap = (ENHANCE_CAP[equip.rarity] ?? 13) + 1;
    return Math.min(equip.levels.length, rarityCap);
}

export function formatLevel(index) {
    return index === 0 ? '0' : `+${index}`;
}

export const AIRCRAFT_TYPES = new Set([7, 8, 9, 12, 15]);

export function getMergedWeaponProperty(baseWpId, currentWpId) {
    const baseWp = baseWpId ? getWeaponProperty(baseWpId) : null;
    const currentWp = currentWpId ? getWeaponProperty(currentWpId) : null;

    if (!baseWp && !currentWp) return null;
    if (!baseWp) return currentWp;
    if (!currentWp) return baseWp;

    const merged = { ...baseWp };
    for (const [key, val] of Object.entries(currentWp)) {
        if (val != null) merged[key] = val;
    }
    return merged;
}

export function getMergedAircraftTemplate(baseAcId, currentAcId) {
    const baseAc = baseAcId ? getAircraftTemplate(baseAcId) : null;
    const currentAc = currentAcId ? getAircraftTemplate(currentAcId) : null;

    if (!baseAc && !currentAc) return null;
    if (!baseAc) return currentAc;
    if (!currentAc) return baseAc;

    const merged = { ...baseAc };
    for (const [key, val] of Object.entries(currentAc)) {
        if (val != null) merged[key] = val;
    }
    return merged;
}

export function getMergedWeaponProperties(equip, level) {
    const weaponIds = level.weapon_id;
    if (!weaponIds || !weaponIds.length) return [];

    const baseIds = equip.levels[0].weapon_id || [];

    if (AIRCRAFT_TYPES.has(equip.type)) {
        const results = [];
        const seen = new Set();
        for (let i = 0; i < weaponIds.length; i++) {
            const aircraft = getAircraftTemplate(weaponIds[i]);
            if (!aircraft || !aircraft.weapon_ID) continue;
            const baseAircraft = getAircraftTemplate(baseIds[i] || baseIds[0]);
            const baseAcWeaponIds = baseAircraft ? (baseAircraft.weapon_ID || []) : [];
            for (let j = 0; j < aircraft.weapon_ID.length; j++) {
                const acWid = aircraft.weapon_ID[j];
                const acBaseWid = baseAcWeaponIds[j] || baseAcWeaponIds[0];
                if (seen.has(acBaseWid)) continue;
                seen.add(acBaseWid);
                const merged = getMergedWeaponProperty(acBaseWid, acWid);
                if (merged) {
                    merged._weaponId = acWid;
                    results.push(merged);
                }
            }
        }
        return results;
    }

    return weaponIds.map((wid, i) => {
        const baseWpId = baseIds[i] || baseIds[0];
        const merged = getMergedWeaponProperty(baseWpId, wid);
        if (merged) merged._weaponId = wid;
        return merged;
    }).filter(Boolean);
}

export function getPrimaryWeaponProperty(equip, level) {
    const weaponIds = level.weapon_id;
    if (!weaponIds || !weaponIds.length) return null;

    const baseWid = (equip.levels[0].weapon_id || [])[0];
    return getMergedWeaponProperty(baseWid, weaponIds[0]);
}

export function reloadMaxToSeconds(reloadMax) {
    return reloadMax != null ? Math.floor((reloadMax / 150) * 100) / 100 : null;
}

const AIRCRAFT_GUN_WEAPON_TYPE = 4;

function weaponArmorMods(wp) {
    for (const bid of (wp.bullet_ID || [])) {
        const bullet = getBulletTemplate(bid);
        if (bullet && bullet.damage_type && bullet.damage_type.length >= 3) return bullet.damage_type;
    }
    return null;
}

export function getTheoreticalSurfaceDps(equip, level) {
    const weapons = getMergedWeaponProperties(equip, level);
    if (!weapons.length) return null;

    const isAircraft = AIRCRAFT_TYPES.has(equip.type);
    const airstrikeReload = isAircraft ? reloadMaxToSeconds(getPrimaryWeaponProperty(equip, level)?.reload_max) : null;

    const descriptors = weapons.map(wp => ({
        damage: wp.damage,
        coefficient: wp.corrected,
        bullets: getBulletCount(wp),
        mods: weaponArmorMods(wp),
        reloadSeconds: reloadMaxToSeconds(wp.reload_max),
        cycleExtra: weaponSalvoDuration(wp.barrage_ID, getBarrageTemplate) + (wp.auto_aftercast || 0),
        isGun: wp.type === AIRCRAFT_GUN_WEAPON_TYPE,
    }));

    const dps = combinedSurfaceDps(descriptors, { isAircraft, airstrikeReload });
    if (!dps) return null;

    const contributing = descriptors.filter(d => d.mods && !(isAircraft && d.isGun));
    return { dps, mods: contributing.length === 1 ? contributing[0].mods : null };
}

export async function loadWeaponNameData() {
    return loadJsonState('weaponNameData', 'weaponNameDataPromise', 'data/equip/weapon_name.json', 'Failed to load weapon name data:');
}

export function getWeaponName(weaponId) {
    if (!state.weaponNameData) return null;
    const entry = state.weaponNameData[String(weaponId)];
    if (!entry) return null;
    if (entry.name) return entry.name;
    if (entry.base) {
        const base = state.weaponNameData[String(entry.base)];
        return base ? base.name : null;
    }
    return null;
}

export function getSkillData(skillId) {
    return state.weaponData?.skills[String(skillId)] || null;
}

export const SP_RARITY_TO_EQUIP = { 2: 3, 3: 4, 4: 5 };
export const SP_RARITY_NAMES = { 2: 'R', 3: 'SR', 4: 'SSR' };

const SP_TYPE_NAMES = {
    1: '듀얼 소드/해머', 2: '철검', 3: '크로스보우', 4: '대검', 5: '랜스/쿠나이',
    6: '지휘도/보건', 7: '헌팅 보우/셉터', 8: '단검/쿠나이', 9: '특수(순양)', 10: '특수(풍범)',
};

export const SP_ATTR_NAMES = {
    cannon: '포격', torpedo: '뇌장', antiaircraft: '대공', air: '항공',
    reload: '장전', hit: '명중', dodge: '기동', durability: '내구',
    speed: '속력', luck: '행운', antisub: '대잠',
};

export async function loadSPWeaponData() {
    return loadJsonState('spWeaponData', 'spWeaponDataPromise', 'data/sim/spweapon_data.json', 'Failed to load SP weapon data:');
}

/**
 * `unique` is 0 for a generic SP weapon, above 0 for a dedicated one. The 900+ type offset avoids collision
 * with regular equip types.
 */
export function normalizeSPWeapons() {
    if (!state.spWeaponData || !state.spWeaponData.weapons) return [];

    const weapons = state.spWeaponData.weapons;
    const result = [];

    for (const [id, w] of Object.entries(weapons)) {
        const mappedRarity = SP_RARITY_TO_EQUIP[w.rarity] || w.rarity;
        const maxLevel = w.levels ? w.levels[w.levels.length - 1] : null;
        const maxAttrs = [];
        if (maxLevel) {
            if (w.attr_1 && maxLevel.v1) maxAttrs.push({ key: w.attr_1, name: SP_ATTR_NAMES[w.attr_1] || w.attr_1, value: maxLevel.v1 });
            if (w.attr_2 && maxLevel.v2) maxAttrs.push({ key: w.attr_2, name: SP_ATTR_NAMES[w.attr_2] || w.attr_2, value: maxLevel.v2 });
        }

        const typeName = SP_TYPE_NAMES[w.type] || `SP타입${w.type}`;
        const uniqueLabel = w.unique ? ' (전용)' : '';

        result.push({
            id: `sp_${id}`,
            _spId: id,
            _isSPWeapon: true,
            name: w.name + uniqueLabel,
            icon: w.icon,
            type: 900 + w.type,
            type_name: '특수 장비',
            type_name2: `특수 장비 — ${typeName}`,
            rarity: mappedRarity,
            rarity_name: SP_RARITY_NAMES[w.rarity] || '',
            nationality: 0,
            nation_name: '',
            nation_code: '',
            level_count: w.levels ? w.levels.length : 1,
            max_attrs: maxAttrs,
            label: [],
            unique: w.unique || 0,
        });
    }

    return result;
}

export function getSPWeaponRawData(spId) {
    if (!state.spWeaponData || !state.spWeaponData.weapons) return null;
    return state.spWeaponData.weapons[String(spId)] || null;
}

export function replaceEquipCodes(text) {
    if (!text || !state.equipCodeData) return text || '';
    return String(text).replace(/<\[([A-Z]+)\]>/g, (match, code) => {
        const entry = state.equipCodeData[code];
        return entry ? entry.text : match;
    });
}
