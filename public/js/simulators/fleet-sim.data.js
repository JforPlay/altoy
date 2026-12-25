import { fetchJSON, fetchJSONWithCache, DATA_FOR_TOY_BASE } from '../utils.js';
import { buildTierMaps } from '../equip/equip-code.js';
import { rowForm } from '../ship-stat-table.js';

let state;

let shipByGid = {};
let equipById = {};

export function setup(stateRef) {
    state = stateRef;
}

export async function loadAllData() {
    const [shipData, equipLiteData, shipTypeData, nationalityData, equipTypeData] = await Promise.all([
        fetchJSONWithCache('data/ship_info_data.json', { maxAge: 86400000 }),
        fetchJSON('data/equip/equip_data_lite.json'),
        fetchJSON('data/mapping/ship_type_mapping.json'),
        fetchJSON('data/mapping/nationality_mapping.json'),
        fetchJSON('data/mapping/equip_data_by_type.json'),
    ]);

    state.shipData = shipData;
    state.equipLiteData = equipLiteData;
    state.shipTypeData = shipTypeData;
    state.nationalityData = nationalityData;
    state.equipTypeData = equipTypeData;

    _buildShipIndex(shipData);
    _buildEquipIndex(equipLiteData);

    const [equipFullData, weaponTables, passiveSkillData, fleetTechData, shipGroupData, spWeaponData,
           metaBossData, presetData, dotData, battleGraph] = await Promise.all([
        _loadCached('data/equip/equip_data_full.json'),
        _loadCached('data/sim/weapon_chunks/fleet_sim.json'),
        _loadCached('data/sim/fleet_sim_passive_skills.json'),
        _loadCached('data/shipgirl/fleet_tech_template.json'),
        _loadCached('data/ship_group_data.json'),
        _loadCached('data/sim/spweapon_data.json'),
        _loadCached('data/meta_bosses.json'),
        _loadCached('data/fleet_sim_presets.json'),
        _loadCached('data/sim/fleet_sim_dots.json'),
        _loadCached('data/sim/fleet_sim_graph.json'),
    ]);

    state.equipFullData = equipFullData;
    state.weaponPropertyData = weaponTables?.weapons;
    state.passiveSkillData = passiveSkillData;
    state.fleetTechData = fleetTechData;
    state.shipGroupData = shipGroupData;
    state.spWeaponData = spWeaponData;
    state.barrageData = weaponTables?.barrages;
    state.bulletData = weaponTables?.bullets;
    state.aircraftData = weaponTables?.aircraft;
    state.metaBossData = metaBossData;
    state.dotData = dotData;
    state.battleGraph = battleGraph;
    state.presets = Array.isArray(presetData?.presets) ? presetData.presets : [];

    _buildSPWeaponIndex(spWeaponData);

    _buildEquipForbiddenIndex(equipFullData);
}

async function _loadCached(url) {
    try {
        return await fetchJSONWithCache(url, { maxAge: 86400000 });
    } catch (error) {
        console.warn(`Failed to load ${url}:`, error);
        return null;
    }
}

function _buildShipIndex(shipData) {
    shipByGid = {};
    if (!Array.isArray(shipData)) return;
    for (const ship of shipData) {
        if (ship.gid != null) {
            shipByGid[ship.gid] = ship;
        }
    }
}

function _buildEquipIndex(equipLiteData) {
    equipById = {};
    if (!Array.isArray(equipLiteData)) return;
    for (const equip of equipLiteData) {
        if (equip.id != null) {
            equipById[equip.id] = equip;
        }
    }
}

let equipForbiddenMap = {};

function _buildEquipForbiddenIndex(equipFullData) {
    equipForbiddenMap = {};
    if (!equipFullData) return;
    for (const [id, equip] of Object.entries(equipFullData)) {
        if (!equip.levels || !equip.levels.length) continue;
        const forbidden = equip.levels[0].ship_type_forbidden;
        if (forbidden && forbidden.length > 0) {
            equipForbiddenMap[id] = new Set(forbidden);
        }
    }
}

export function getShipByGid(gid) {
    return shipByGid[gid] || null;
}

/** Slots 0–2 are 주력. Mirrors MAIN_SLOTS in fleet-sim.calc.js. */
const MAIN_SLOTS = 3;

export function getShipForSlot(gid, slot) {
    return rowForm(getShipByGid(gid), slot >= 0 && slot < MAIN_SLOTS);
}

export function getEquipById(id) {
    return equipById[id] || null;
}

export function getEquipFullById(id) {
    if (!state.equipFullData) return null;
    return state.equipFullData[String(id)] || null;
}

export function getWeaponProperty(weaponId) {
    if (!state.weaponPropertyData) return null;
    return state.weaponPropertyData[String(weaponId)] || null;
}

/**
 * Every equip-resolved weapon in the data is sparse, so this merge is mandatory: leveled entries carry only
 * {base, damage, id, reload_max, [corrected]}, the base template the rest. Some bases are themselves sparse,
 * hence the recursion.
 */
export function mergeWeaponWithBase(weapon, getWeapon, depth = 0) {
    if (!weapon || weapon.base == null || depth > 10) return weapon;
    const base = getWeapon(weapon.base);
    if (!base) return weapon;
    const resolvedBase = mergeWeaponWithBase(base, getWeapon, depth + 1);
    return { ...resolvedBase, ...weapon };
}

export function getBarrage(barrageId) {
    if (!state.barrageData) return null;
    return state.barrageData[String(barrageId)] || null;
}

export function getBullet(bulletId) {
    if (!state.bulletData) return null;
    return state.bulletData[String(bulletId)] || null;
}

export function getAircraftTemplate(weaponId) {
    if (!state.aircraftData) return null;
    return state.aircraftData[String(weaponId)] || null;
}

export function getMetaBoss(bossId) {
    if (!state.metaBossData) return null;
    return state.metaBossData[String(bossId)] || null;
}

export function getAllMetaBosses() {
    if (!state.metaBossData) return [];
    return Object.values(state.metaBossData);
}

export function getGraph() {
    return state.battleGraph;
}

export function getDot(buffId) {
    return state.dotData ? (state.dotData[String(buffId)] || null) : null;
}

const EQUIP_ICON_BASE = `${DATA_FOR_TOY_BASE}/equips`;
const EQUIP_FRAME_BASE = `${DATA_FOR_TOY_BASE}/weaponframes`;
const SHIP_SKIN_BASE = `${DATA_FOR_TOY_BASE}/skin_icon`;
const SP_WEAPON_ICON_BASE = `${DATA_FOR_TOY_BASE}/spweapon`;

export function getEquipIconUrl(iconId) {
    if (!iconId || iconId === '1') return '';
    return `${EQUIP_ICON_BASE}/${iconId}.webp`;
}

export function getRarityBgUrl(rarity) {
    return `${EQUIP_FRAME_BASE}/bg${(rarity || 1) - 1}.webp`;
}

export function getShipPortraitUrl(skinId) {
    if (!skinId) return '';
    return `${SHIP_SKIN_BASE}/${skinId}.webp`;
}

export function getSPWeaponIconUrl(iconId) {
    if (!iconId) return '';
    return `${SP_WEAPON_ICON_BASE}/${iconId}.webp`;
}

export function getShipsByPosition(position) {
    if (!state.shipData || !state.shipTypeData) return [];

    const matchingTypes = new Set();
    for (const [typeId, typeInfo] of Object.entries(state.shipTypeData)) {
        if (typeInfo.position === position) {
            matchingTypes.add(Number(typeId));
        }
    }

    return state.shipData
        .map(ship => (matchingTypes.has(ship.retrofit?.rear?.type) ? rowForm(ship, true) : ship))
        .filter(ship => matchingTypes.has(ship.type));
}

export function getSlotAllowedTypes(ship, equipIndex, isRetrofit) {
    if (!ship) return [];
    const slotKey = `equip_${equipIndex + 1}`;
    if (isRetrofit && ship.retrofit && Array.isArray(ship.retrofit[slotKey])) {
        return ship.retrofit[slotKey];
    }
    return ship[slotKey] || [];
}

export function getEffectiveShipType(ship, isRetrofit) {
    if (!ship) return null;
    if (isRetrofit && ship.retrofit && ship.retrofit.type != null) {
        return ship.retrofit.type;
    }
    return ship.type;
}

export function getSlotName(ship, equipIndex, isRetrofit) {
    if (!state.equipTypeData || !ship) return `슬롯 ${equipIndex + 1}`;
    const allowedTypes = getSlotAllowedTypes(ship, equipIndex, isRetrofit);
    if (!allowedTypes.length) return `슬롯 ${equipIndex + 1}`;

    if (allowedTypes.length === 1) {
        const typeInfo = state.equipTypeData[String(allowedTypes[0])];
        return typeInfo?.type_name2 || typeInfo?.type_name || `슬롯 ${equipIndex + 1}`;
    }

    const names = [];
    const seen = new Set();
    for (const typeId of allowedTypes) {
        const info = state.equipTypeData[String(typeId)];
        const name = info?.type_name || `${typeId}`;
        if (!seen.has(name)) {
            seen.add(name);
            names.push(name);
        }
    }
    return names.join('/');
}

const ENHANCE_CAP = { 2: 3, 3: 6, 4: 11, 5: 13, 6: 13 };

export function getMaxEnhanceLevel(equip) {
    if (!equip) return 0;
    const dataMax = (equip.level_count || 1) - 1;
    const rarityCap = ENHANCE_CAP[equip.rarity] ?? 13;
    return Math.min(dataMax, rarityCap);
}

let spWeaponById = {};
let spWeaponTypeMap = {};   // spweapon_type → [ship_type_ids]
let shipTypeToSPTypes = {};

function _buildSPWeaponIndex(spWeaponData) {
    spWeaponById = {};
    spWeaponTypeMap = {};
    shipTypeToSPTypes = {};
    if (!spWeaponData) return;

    if (spWeaponData.weapons) {
        for (const [id, weapon] of Object.entries(spWeaponData.weapons)) {
            spWeaponById[id] = weapon;
        }
    }

    if (spWeaponData.type_map) {
        spWeaponTypeMap = spWeaponData.type_map;
        for (const [spType, shipTypes] of Object.entries(spWeaponTypeMap)) {
            for (const st of shipTypes) {
                if (!shipTypeToSPTypes[st]) shipTypeToSPTypes[st] = [];
                shipTypeToSPTypes[st].push(Number(spType));
            }
        }
    }
}

export function getSPWeaponById(id) {
    return spWeaponById[String(id)] || null;
}

export function getDedicatedSPWeapon(gid) {
    for (const [id, weapon] of Object.entries(spWeaponById)) {
        if (weapon.unique === gid) return { id, ...weapon };
    }
    return null;
}

export function getGenericSPWeapons(shipType) {
    const spTypes = shipTypeToSPTypes[shipType];
    if (!spTypes || spTypes.length === 0) return [];

    const spTypeSet = new Set(spTypes);
    return Object.entries(spWeaponById)
        .filter(([, w]) => w.unique === 0 && spTypeSet.has(w.type))
        .map(([id, w]) => ({ id, ...w }));
}

let equipCodeMaps = null;

export function getEquipCodeMaps() {
    if (!equipCodeMaps && state.equipFullData && state.spWeaponData) {
        equipCodeMaps = buildTierMaps(state.equipFullData, state.spWeaponData.weapons);
    }
    return equipCodeMaps;
}

export function getEquipsByAllowedTypes(allowedTypes, shipType) {
    if (!state.equipLiteData || !Array.isArray(allowedTypes) || allowedTypes.length === 0) return [];

    const typeSet = new Set(allowedTypes);
    return state.equipLiteData.filter(equip => {
        if (!typeSet.has(equip.type)) return false;
        if (shipType != null) {
            const forbidden = equipForbiddenMap[String(equip.id)];
            if (forbidden && forbidden.has(shipType)) return false;
        }
        return true;
    });
}
