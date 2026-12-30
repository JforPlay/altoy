import { getStorageItem } from '../utils.js';
import { DEVICE_EQUIP_TYPES, statTableKey } from '../ship-stat-table.js';
import {
    getShipByGid, getEquipFullById, getWeaponProperty, getSPWeaponById, getEffectiveShipType,
    getDedicatedSPWeapon, getEquipById, mergeWeaponWithBase,
} from './fleet-sim.data.js';
import {
    TECH_STAT_BY_ATTR_ID, shipTypeTechCaps, shipTypeTechFromProgress, effectiveShipTypeTech,
} from './fleet-sim.tech.js';
import { liveSkillIds, spSkillUpgradePairs, applySPSkillUpgrade } from './fleet-sim.skills.js';
import { HULL_LOCKED_WEAPONS } from '../engine/damage/constants.js';
import { TRACE_DISTANCES } from '../engine/damage/bullet-hits.js';
import { evalGate, fleetCount } from '../engine/damage/battle-sim.gates.js';
import { unitTags } from '../engine/damage/targets.js';

let state;

export function setup(stateRef) {
    state = stateRef;
}

export const DISPLAY_STATS = [
    { key: 'health',    label: '내구', battleAttr: 'durability' },
    { key: 'firepower', label: '포격', battleAttr: 'cannonPower' },
    { key: 'aviation',  label: '항공', battleAttr: 'airPower' },
    { key: 'torpedo',   label: '뇌장', battleAttr: 'torpedoPower' },
    { key: 'antiair',   label: '대공', battleAttr: 'antiAirPower' },
    { key: 'evasion',   label: '기동', battleAttr: 'dodgeRate' },
    { key: 'accuracy',  label: '명중', battleAttr: 'attackRating' },
    { key: 'reload',    label: '장전', battleAttr: 'loadSpeed' },
];

/** Deliberately excludes 내구 (always non-zero, so it would take a slot on every card) and 기동/명중 (secondary). */
const VITAL_STATS = ['firepower', 'aviation', 'torpedo', 'antiair', 'reload'];

/**
 * An offensive vital below this share of the ship's own biggest one is noise that wraps the strip onto a
 * second row. 장전 is exempt: it is a cadence stat in a different unit, and the test would drop it off any
 * high-firepower battleship.
 */
const VITAL_MIN_SHARE = 0.15;

export function pickVitalStats(stats, max = 5) {
    if (!stats) return [];
    const peak = Math.max(...VITAL_STATS.map((k) => (k === 'reload' ? 0 : stats[k] || 0)));
    const out = [];
    for (const key of VITAL_STATS) {
        if (out.length >= max) break;
        const value = stats[key];
        if (!value) continue;
        if (key !== 'reload' && value < peak * VITAL_MIN_SHARE) continue;
        const meta = DISPLAY_STATS.find((s) => s.key === key);
        if (!meta) continue;
        out.push({ key, label: meta.label, value: Math.floor(value) });
    }
    return out;
}

const AFFINITY_BONUSES = {
    other:   1.0,
    friendly: 1.01,
    crush:   1.03,
    love:    1.06,
    oath:    1.09,
    oath200: 1.12,
};

const NO_AFFINITY_STATS = new Set(['speed', 'luck']);

const EQUIP_ATTR_TO_STAT = {
    cannon:       'firepower',
    firepower:    'firepower',
    torpedo:      'torpedo',
    antiaircraft: 'antiair',
    antiair:      'antiair',
    air:          'aviation',
    aviation:     'aviation',
    reload:       'reload',
    hit:          'accuracy',
    accuracy:     'accuracy',
    dodge:        'evasion',
    evasion:      'evasion',
    durability:   'health',
    health:       'health',
    speed:        'speed',
    luck:         'luck',
    antisub:      'asw',
    asw:          'asw',
};

const BATTLE_ATTR_TO_STAT = {
    durability:   'health',
    cannonPower:  'firepower',
    airPower:     'aviation',
    torpedoPower: 'torpedo',
    antiAirPower: 'antiair',
    dodgeRate:    'evasion',
    attackRating: 'accuracy',
    loadSpeed:    'reload',
    antiSubPower: 'asw',
};

/**
 * The 진영 `add` table and the 함종 `add_*_attr` fields share one id space: keep the single source in
 * fleet-sim.tech.js.
 */
const ATTR_TYPE_ID_TO_STAT = TECH_STAT_BY_ATTR_ID;

/**
 * Game's calcFloor: math.floor(x + 1e-9) (mathssupport.lua:190).
 * Epsilon guards against IEEE 754 rounding (e.g., 584.0 represented as 583.9999999998).
 */
const calcFloor = (x) => Math.floor(x + 1e-9);

/** battleconst.lua UltimateBonus.AuxBoostValue. */
const AUX_BOOST = 0.3;

const RELOAD_K1 = 6;
const RELOAD_K2 = 100;
const RELOAD_K3 = 3.14;

/** 항공 지원 combined reload multiplier — battleconfig.lua AIR_ASSIST_RELOAD_RATIO = 220 × PERCENT */
const AIR_ASSIST_RELOAD_RATIO = 2.2;

/**
 * weapon_property.type (battleconst.lua EquipmentType.STRIKE_AIRCRAFT). Mirrors STRIKE_AIRCRAFT_TYPE in
 * fleet-sim.damage.js.
 */
const STRIKE_AIRCRAFT_TYPE = 10;

/** By `weapon_property.type`: what a hull's slot holds varies within the hull (앵커리지 어뢰, 뉴올리언스 부포). */
const WEAPON_LABELS = {
    3: '어뢰', 16: '어뢰', 31: '미사일', 32: '미사일', 11: '수상기', 22: '대공', 30: '대공',
};

/** A submarine's deck gun sits behind her torpedoes and is still her 주포. */
export function slotLabel(ship, slotIndex, weapon) {
    return WEAPON_LABELS[weapon.type]
        ?? (slotIndex === 0 || ship.equip_1?.includes(SUB_TORPEDO_EQUIP_TYPE) ? '주포' : '부포');
}

const SUB_TORPEDO_EQUIP_TYPE = 13;

export function calculateShipStats(slotConfig, fleetTechBonuses, fleetPassiveBuffs,
    ship = getShipByGid(slotConfig?.gid)) {
    if (!slotConfig || !slotConfig.gid || !ship) return null;

    const level = slotConfig.level || 125;
    const affinityKey = slotConfig.affinity || 'love';
    const affinityMultiplier = AFFINITY_BONUSES[affinityKey] ?? 1.0;

    const useRetrofit = slotConfig.retrofit !== false;
    const baseStats = _getStatsForLB(ship, 'base', useRetrofit);
    const growthStats = _getStatsForLB(ship, 'growth', useRetrofit);
    if (!baseStats || !growthStats) return null;

    const stats = {};
    const ALL_STAT_KEYS = ['health', 'firepower', 'torpedo', 'antiair', 'aviation', 'reload', 'accuracy', 'evasion', 'speed', 'luck', 'asw'];

    for (const key of ALL_STAT_KEYS) {
        const base = baseStats[key] || 0;
        const growth = growthStats[key] || 0;
        stats[key] = base + growth * (level - 1) / 1000;
    }

    const enhance = ship.enhance || {};
    const useFate = slotConfig.fate !== false;
    for (const key of ALL_STAT_KEYS) {
        if (key === 'luck' && !useFate) continue;
        stats[key] += (enhance[key] || 0);
    }

    // Game order (ship.lua:1046,1080-1094,1438): (base + growth + enhance) × affinity + retrofit_transforms →
    // calcFloor, once.
    for (const key of ALL_STAT_KEYS) {
        const mult = NO_AFFINITY_STATS.has(key) ? 1.0 : affinityMultiplier;
        stats[key] = stats[key] * mult;
    }

    if (useRetrofit && ship.retrofit && ship.retrofit.bonus) {
        for (const [key, value] of Object.entries(ship.retrofit.bonus)) {
            const statKey = EQUIP_ATTR_TO_STAT[key] || key;
            if (stats[statKey] !== undefined && typeof value === 'number') {
                stats[statKey] += value;
            }
        }
    }

    for (const key of ALL_STAT_KEYS) {
        stats[key] = calcFloor(stats[key]);
    }

    const breakdown = {};
    for (const key of ALL_STAT_KEYS) {
        breakdown[key] = { base: stats[key], equip: 0, aux: 0, tech: 0, buffFlat: 0, buffRatio: 0, buffRatioPercent: 0 };
    }

    const equips = slotConfig.equips || [];
    for (let i = 0; i < equips.length; i++) {
        const equipConfig = equips[i];
        if (!equipConfig || !equipConfig.id) continue;

        const equipBonuses = _getEquipStatBonuses(equipConfig.id, equipConfig.level);
        const boost = ship.lb_bonus === 'AUX'
            && DEVICE_EQUIP_TYPES.has(getEquipFullById(equipConfig.id)?.type) ? AUX_BOOST : 0;
        for (const [statKey, value] of Object.entries(equipBonuses)) {
            if (stats[statKey] !== undefined) {
                stats[statKey] += value * (1 + boost);
                breakdown[statKey].equip += value;
                breakdown[statKey].aux += value * boost;
            }
        }
    }

    const spWeaponStats = _getSPWeaponStatBonuses(slotConfig);
    for (const [statKey, value] of Object.entries(spWeaponStats)) {
        if (stats[statKey] !== undefined) {
            stats[statKey] += value;
            breakdown[statKey].equip += value;
        }
    }

    if (fleetTechBonuses) {
        const techBonus = _getFleetTechBonusForShip(getEffectiveShipType(ship, useRetrofit), fleetTechBonuses);
        for (const [statKey, value] of Object.entries(techBonus)) {
            if (stats[statKey] !== undefined) {
                stats[statKey] += value;
                breakdown[statKey].tech += value;
            }
        }
    }

    // The game calls SetBaseAttr here: the base for ratio buffs, so it must include every flat bonus (equip,
    // SP weapon, fleet tech).
    const baseAttrStats = {};
    for (const key of ALL_STAT_KEYS) {
        baseAttrStats[key] = stats[key];
    }

    // FlashByBuff: _attr[stat] = baseAttr[stat] + accumulated_buff_total, in floats. Ratio buffs: number *
    // baseAttr * 0.0001 (battlebuffaddattrratio.lua:19).
    if (fleetPassiveBuffs && fleetPassiveBuffs.length > 0) {
        for (const buff of fleetPassiveBuffs) {
            const statKey = BATTLE_ATTR_TO_STAT[buff.attr];
            if (!statKey || stats[statKey] === undefined) continue;

            if (buff.type === 'flat') {
                stats[statKey] += buff.value;
                breakdown[statKey].buffFlat += buff.value;
            } else if (buff.type === 'ratio') {
                const ratioAdd = buff.value * baseAttrStats[BATTLE_ATTR_TO_STAT[buff.from] ?? statKey] * 0.0001;
                stats[statKey] += ratioAdd;
                if (buff.from) {        // a percentage of another stat says nothing beside this one
                    breakdown[statKey].buffFlat += ratioAdd;
                    continue;
                }
                breakdown[statKey].buffRatio += ratioAdd;
                breakdown[statKey].buffRatioPercent += buff.value * 0.01;
            }
        }
    }

    for (const key of ALL_STAT_KEYS) {
        stats[key] = calcFloor(stats[key]);
        breakdown[key].buffFlat = calcFloor(breakdown[key].buffFlat);
        breakdown[key].buffRatio = calcFloor(breakdown[key].buffRatio);
        breakdown[key].aux = calcFloor(breakdown[key].aux);
    }

    // The card's 장전 readout and the damage panel's 사속 column are two separate walks that must agree, so the
    // weapon-scoped reload modifiers have to reach BOTH.
    const reloads = _calculateReloads(ship, slotConfig, stats.reload, sumWeaponModifiers(fleetPassiveBuffs));

    return { stats, reloads, breakdown };
}

/** A string, so it can never collide with the numeric faction group ids 1–4. */
export const SHIPTYPE_TECH_KEY = 'shiptype';

function _trackerProgress() {
    const raw = getStorageItem('shipgirlTrackerProgress', null);
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

let _techCaps = null;
export function getShipTypeTechCaps() {
    if (!_techCaps) _techCaps = shipTypeTechCaps(state.shipGroupData);
    return _techCaps;
}

export function calculateShipTypeTechBonuses() {
    if (!state.shipGroupData) return {};
    const derived = shipTypeTechFromProgress(state.shipGroupData, _trackerProgress());
    return effectiveShipTypeTech(derived, state.techOverride || {}, getShipTypeTechCaps());
}

/** Null only when NEITHER system has anything: a manual 함종 override with no tracker data is a valid state. */
export function calculateFleetTechBonuses() {
    const nation = _nationTechBonuses();
    const byShipType = calculateShipTypeTechBonuses();
    if (!nation && !Object.keys(byShipType).length) return null;
    return {
        ...(nation || {}),
        [SHIPTYPE_TECH_KEY]: { name: '함종 기술', bonusByShipType: byShipType },
    };
}

function _nationTechBonuses() {
    const progress = _trackerProgress();
    if (!progress) return null;

    if (!state.shipGroupData || !state.nationalityData || !state.fleetTechData) return null;

    const scoreByNatId = {};
    for (const [gidStr, bits] of Object.entries(progress)) {
        const shipGroup = state.shipGroupData[gidStr];
        if (!shipGroup) continue;

        const natId = shipGroup.nationality;
        if (natId == null) continue;

        if (!scoreByNatId[natId]) scoreByNatId[natId] = 0;

        // `pt_upgrage` is the data's own spelling.
        if (bits & 1) scoreByNatId[natId] += (shipGroup.pt_get || 0);
        if (bits & 2) scoreByNatId[natId] += (shipGroup.pt_level || 0);
        if (bits & 4) scoreByNatId[natId] += (shipGroup.pt_upgrage || 0);
    }

    const result = {};

    for (let groupId = 1; groupId <= 4; groupId++) {
        const natInfo = state.nationalityData[String(groupId)];
        if (!natInfo) continue;

        const score = scoreByNatId[groupId] || 0;
        if (score === 0) continue;

        let currentLevel = 0;
        let activeTechEntry = null;

        for (let level = 1; level <= 9; level++) {
            const techId = `${groupId}00${level}`;
            const techEntry = state.fleetTechData[techId];
            if (!techEntry) continue;

            if (score >= techEntry.pt) {
                currentLevel = level;
                activeTechEntry = techEntry;
            } else {
                break;
            }
        }

        if (currentLevel === 0 || !activeTechEntry) continue;

        const bonusByShipType = {};

        for (const [shipTypes, attrType, value] of activeTechEntry.add) {
            const statKey = ATTR_TYPE_ID_TO_STAT[attrType];
            if (!statKey) continue;

            for (const typeId of shipTypes) {
                if (!bonusByShipType[typeId]) bonusByShipType[typeId] = {};
                bonusByShipType[typeId][statKey] = (bonusByShipType[typeId][statKey] || 0) + value;
            }
        }

        result[groupId] = {
            name: natInfo.name,
            level: currentLevel,
            score,
            bonusByShipType,
        };
    }

    return Object.keys(result).length > 0 ? result : null;
}

/** Slots 0–2 = 주력 (main), 3–5 = 전열 (vanguard), as in the two card grids of fleet-sim.astro. */
const MAIN_SLOTS = 3;

/**
 * The trigger battledataproxy.lua TirggerBattleStartBuffs raises on the ship in `slot`, or null. Both rows
 * count OCCUPIED slots, so a gap moves everyone up: 주력 1/2/3 = 기함 / 상단 / 하단 요함; 선봉 first = 리더, last of 2+ =
 * 후미, middle of 3.
 */
export function formationTrigger(fleet, slot) {
    const main = slot < MAIN_SLOTS;
    const row = [0, 1, 2].map((i) => (main ? i : i + MAIN_SLOTS)).filter((i) => fleet[i]);
    const at = row.indexOf(slot);
    if (at < 0) return null;
    if (main) return ['onFlagShip', 'onUpperConsort', 'onLowerConsort'][at];
    if (at === 0) return 'onLeader';
    return at === row.length - 1 ? 'onRear' : 'onCenter';
}

const POST_OF_MODE = {
    flagship: 'onFlagShip', upper: 'onUpperConsort', lower: 'onLowerConsort',
    leader: 'onLeader', center: 'onCenter', rear: 'onRear',
};

/** battledataproxy.lua SubmarineStrike: the posts of a 잠수함대, by order. */
const SUB_POSTS = ['onSubLeader', 'onUpperSubConsort', 'onLowerSubConsort'];

/** Every recipient but "self" and "fleet". A group without rows (잠수함대, 지원함대) has no 주력 and no 전열. */
const PLACES = {
    vanguard: (unit) => unit.row === 'vanguard',
    main: (unit) => unit.row === 'main',
    ...Object.fromEntries(Object.entries(POST_OF_MODE).map(([mode, post]) => [mode, (unit) => unit.formation === post])),
};

/** ship.lua getEquipmentSkillEffects: a 특수장비 installs this passive at every enhancement level. */
const spEffectId = (cfg) => getSPWeaponById(cfg?.spWeapon?.id)?.effect_id;

export function unmodeledSpEffect(cfg) {
    const id = spEffectId(cfg);
    return !!id && !state.passiveSkillData?.[id];
}

const _equipLevel = (eq) => {
    const levels = eq && getEquipFullById(eq.id)?.levels;
    return levels && levels[Math.min(Math.max(0, eq.level || 0), levels.length - 1)];
};

/** battleunitdatafunction.lua GetEquipSkill. Every one of these buffs has `stack: 1`: a second copy adds nothing. */
const _gearSkillIds = (cfg) => (cfg?.equips || [])
    .flatMap((eq) => (_equipLevel(eq)?.skill_id || []).map(([id]) => id));

export function livePassiveIds(ship, cfg) {
    const ids = applySPSkillUpgrade(
        liveSkillIds(ship, cfg?.retrofit !== false, cfg?.fate !== false),
        spSkillUpgradePairs(cfg?.spWeapon, getSPWeaponById),
        (id) => !!state.passiveSkillData[String(id)],
    );
    const worn = [spEffectId(cfg), ..._gearSkillIds(cfg)].filter((id) => id && state.passiveSkillData[id]);
    return [...ids, ...new Set(worn.map(String))];
}

/** What a ship brings to a condition: the loadout, the hull and its tags. */
export function gateUnit(ship, cfg) {
    const equips = (cfg?.equips || []).map((e) => getEquipById(e?.id));
    const dedicated = getDedicatedSPWeapon(ship.gid);
    const shipType = getEffectiveShipType(ship, cfg?.retrofit !== false && !!ship.retrofit);
    return {
        equipIds: equips.map((e) => Number(e?.id ?? 0)),
        equipTypes: equips.map((e) => e?.type ?? 0),
        equipLabels: equips.map((e) => e?.label || []),
        nationality: ship.nationality,
        shipType,
        spEquipped: !!dedicated && Number(cfg?.spWeapon?.id) === Number(dedicated.id),
        tags: unitTags(shipType, ship.nationality, ship.tag_list),
    };
}

/** [skill id, skill, row] for every row of a ship's live passives. */
function _liveRows(ship, cfg) {
    if (!ship?.skill) return [];
    return livePassiveIds(ship, cfg).map(String).flatMap((id) => {
        const skill = state.passiveSkillData[id];
        return ((skill && _getMaxLevelBuffs(skill)) || []).map((row) => [id, skill, row]);
    });
}

/**
 * `gateUnit` of every occupied slot, with the tags the fleet's passives hand out at the start (볼가 15340, the gear
 * 열정의 μ티켓): the conditions read those too. `given` are the ones from an ally or the gear, the only ones the barrage
 * sim does not hand out itself.
 */
export function fleetUnits(allFleetShips, slotConfigs, positional, sub = false) {
    const fleet = allFleetShips.flatMap((ship, slot) => {
        if (!ship) return [];
        const row = positional ? (slot < MAIN_SLOTS ? 'main' : 'vanguard') : null;
        return [{
            ...gateUnit(ship, slotConfigs?.[slot]), slot, row,
            formation: positional ? formationTrigger(allFleetShips, slot) : null,
            enemyDistances: TRACE_DISTANCES[row] ?? null,
            rows: _liveRows(ship, slotConfigs?.[slot]),
        }];
    });
    if (sub) fleet.forEach((unit, i) => { unit.formation = SUB_POSTS[i]; });
    for (const unit of fleet) Object.assign(unit, { fleet, tags: new Set(unit.tags), given: new Set() });
    for (const giver of fleet) {
        const gear = _gearSkillIds(slotConfigs?.[giver.slot]).map(String);
        for (const [id, skill, row] of giver.rows) {
            if (row.attr !== 'tag' || _rowState(row.gates, giver) !== true) continue;
            for (const unit of fleet) {
                if (!_reaches(row, skill, giver, unit)) continue;
                unit.tags.add(row.value);
                if (giver !== unit || gear.includes(id)) unit.given.add(row.value);
            }
        }
    }
    return fleet;
}

/** true | false | 'unknown' for a row's `gates` or `needs`: any one that holds is enough. A list has to hold as a whole. */
function _rowState(gates, unit) {
    if (!gates) return true;
    const read = gates.map((gate) => {
        const parts = [gate].flat().map((g) => evalGate(g, unit, unit.tags));
        return parts.includes(false) ? false : parts.every((p) => p === true) || 'unknown';
    });
    if (read.includes(true)) return true;
    return read.every((r) => r === false) ? false : 'unknown';
}

/** battleunit.lua SetBuffStack: one stack per ship the row's (only) condition finds, `row.stack` at most. */
const _stacks = (row, unit) => (row.stack
    ? Math.min(row.stack, fleetCount([row.gates[0]].flat().at(-1), unit)) : 1);

/**
 * Every live passive of one ship: true = at least one row counts, false = no condition holds, 'unknown' = a row is
 * left out because its condition cannot be checked.
 */
export function passiveStates(allFleetShips, slot, slotConfigs = null) {
    const out = new Map();
    if (!state.passiveSkillData) return out;
    const unit = fleetUnits(allFleetShips, slotConfigs, true).find((u) => u.slot === slot);
    for (const [id, , row] of unit?.rows || []) {
        if (row.attr === 'tag') continue;
        const read = _rowState(row.gates, unit);
        const was = out.get(id);
        out.set(id, [read, was].includes('unknown') ? 'unknown' : read || !!was);
    }
    return out;
}

/**
 * A ship holds one copy of a buff, whoever gives it, and a buff that stacks adds up to `most` (battleunit.lua AddBuff).
 * `src` names the buff, or the group of buffs of which only the best counts. Bonuses and penalties are kept apart
 * (battlebuffaddattr.lua UpdateAttrAdd).
 */
function _oneCopyEach(rows) {
    const held = new Map();
    for (const { src, most, ...row } of rows) {
        const { attr, type, from, by, wtype, slots, labels, value } = row;
        const key = src == null ? row : [src, attr, type, from, by, wtype, slots, labels, value > 0].join('|');
        const was = held.get(key);
        if (!was) { held.set(key, { row, most: Math.abs(most) }); continue; }
        was.most = Math.max(was.most, Math.abs(most));
        was.row.value = Math.sign(value) * Math.min(was.most, Math.abs(was.row.value + value));
    }
    return [...held.values()].map((h) => h.row);
}

/**
 * `allFleetShips` MUST be positional (6 entries, null for an empty slot): vanguard/main/flagship targeting
 * reads WHERE a ship sits, and a compacted list silently shifts ships between rows. Without `slotConfigs`, 개장
 * and 운명 both default on. `targetSlot` -1 is a group without rows; `sub` says it is the 잠수함대, which has a flagship.
 */
export function resolvePassiveBuffs(targetShip, allFleetShips, targetSlot = -1, slotConfigs = null, sub = false) {
    if (!targetShip || !allFleetShips || !state.passiveSkillData) return [];

    const positional = targetSlot >= 0;
    const fleet = fleetUnits(allFleetShips, slotConfigs, positional, sub);
    const receiver = fleet.find((u) => (positional ? u.slot === targetSlot : allFleetShips[u.slot].gid === targetShip.gid));
    if (!receiver) return [];
    return _oneCopyEach(fleet.flatMap((giver) => giver.rows
        .filter(([, skill, row]) => row.attr !== 'tag' && _rowState(row.gates, giver) === true && _reaches(row, skill, giver, receiver))
        .map(([skill, , row]) => ({
            attr: row.attr, value: row.value * _stacks(row, giver), type: row.type, src: row.src,
            most: row.most ?? row.value * (row.stack || 1),
            skill, wtype: row.wtype, first: row.first, slots: row.slots, labels: row.labels, by: row.by, from: row.from,
        }))));
}

/**
 * Does this row reach `receiver`? Per CLAUSE, not per skill: the skill-level `target_mode` / `target_types` are the
 * BROADEST of its clauses (키어사지's 펑셔널 기믹 BOOST buffs herself and, separately, every carrier). The extractor omits a
 * clause's own values only when they equal the skill's, so an empty `nats` is a real answer (소유즈 17600).
 */
function _reaches(row, skill, giver, receiver) {
    const [mode, exceptSelf] = (row.target || skill.target_mode).split(/(?=_except_self$)/);
    if (_rowState(row.needs, receiver) !== true) return false;
    if (mode === 'self') return giver === receiver;
    if (exceptSelf && giver === receiver) return false;
    if (mode !== 'fleet' && !PLACES[mode]?.(receiver)) return false;      // an unknown mode too: never guess a recipient

    const among = (wanted, has) => !wanted?.length || wanted.some(has);
    return among(row.types || skill.target_types, (t) => t === receiver.shipType)
        && among(row.nats || skill.target_nationality, (n) => n === receiver.nationality)
        && among(row.tags || skill.target_ship_tags, (t) => receiver.tags.has(String(t)));
}

/**
 * One-weapon bonuses of a ship's skill the page holds only one side of, so they do not count:
 * 152990 시노프: 주포 장전 시간 +25%, without the extra 주포 포좌
 */
const HALF_READ_SKILLS = new Set(['152990']);

/**
 * Skills that change a reload as salvos leave: the share added to the reload after the n-th one, 0 = the opening
 * cooldown. The buff comes on `onChargeWeaponFire`, when that reload is already running, and stretches it
 * (battleweaponunit.lua FlushReloadMax). Kept by hand: the data has no word for "after the 4th salvo" and holds their
 * rows as if they always counted.
 * 6780 연장 406mm 주포 Mk4, 6450 381mm Model1934, 17890 콘고(μ장비) (her buff ignores its second stack), 106160 루나
 */
const SALVO_RELOAD = {
    6780: { wtype: 23, change: (n) => (n >= 4 ? 0.35 : 0) },
    6450: { wtype: 23, change: (n) => (n % 3 === 2 ? 0.3 : 0) },
    17890: { wtype: 23, change: (n) => (n >= 1 ? -0.1 : 0) },
    106160: { wtype: 'airAssist', change: (n) => (n < 2 ? -0.5 : 0.5) },
};

/**
 * 16230 요크타운Ⅱ: each of her airstrikes shortens the airstrike reload an ally is in, once per reload (buff_16231,
 * buff_16232). By hand: the data keeps no buff that is not there at the start.
 */
export const LAUNCH_CUT_SKILL = '16230';
export const launchCut = (ship) => (ship.tag_list?.includes('Yorktown-Class') ? -0.1
    : ship.tag_list?.includes('Essex-Class-No-Yorktown') ? -0.08 : 0);

/**
 * Skills that keep the enemy's 대공 lowered all battle long, which is the mark 렉싱턴Ⅱ's bonus (151900) asks for. Many more
 * lower it for a while: check how long before adding one. 16210 요크타운Ⅱ: 12 seconds, every 12 seconds.
 */
export const ANTI_AIR_DOWN_SKILL = '16210';
export const ANTI_AIR_DOWN_TAG = 'enemyantiAirPowerDownTag';

/**
 * `weaponReloadRatio` scales ONE weapon class's own reload_max (by `weapon_property.type`), NOT the 장전 stat;
 * `slotDamageRatio` is a damageRatioBullet on one 1-based EQUIP SLOT. The `airAssist` key scales the whole
 * airstrike. `proficiency` is returned unsummed, because its filters name the loadout. `reloadSteps` are the changes
 * that do not last: SALVO_RELOAD, and the rows for the `first` reloads only (`change(n, nth)`: the reload after the
 * n-th salvo is the weapon's nth). `readyAirstrikes` come on top at the start.
 */
export function sumWeaponModifiers(buffs) {
    const reloadByWeaponType = {};
    const damageBySlot = {};
    const proficiency = [];
    const live = new Set((buffs || []).map((b) => b.skill));
    const reloadSteps = Object.keys(SALVO_RELOAD).filter((id) => live.has(id)).map((id) => SALVO_RELOAD[id]);
    let readyAirstrikes = 0;
    for (const b of buffs || []) {
        if (b.attr === 'proficiencyRatio') { proficiency.push(b); continue; }
        if (b.attr === 'airstrikeReady') { readyAirstrikes += b.value; continue; }
        if (HALF_READ_SKILLS.has(b.skill)) continue;
        if (b.attr === 'weaponReloadRatio') {
            if (SALVO_RELOAD[b.skill]) continue;
            if (b.first) {
                reloadSteps.push({ wtype: b.wtype, change: (n, nth) => (nth <= b.first ? b.value : 0) });
                continue;
            }
            reloadByWeaponType[b.wtype] = (reloadByWeaponType[b.wtype] || 0) + b.value;
        } else if (b.attr === 'slotDamageRatio') {
            for (const slot of b.slots || []) {
                damageBySlot[slot] = (damageBySlot[slot] || 0) + b.value;
            }
        }
    }
    return { reloadByWeaponType, damageBySlot, proficiency, reloadSteps, readyAirstrikes };
}

const FLAT_DAMAGE_KEY = {
    damageRatioBullet: 'bullet',
    damageRatioByCannon: 'cannon',
    damageRatioByAir: 'air',
    damageRatioByBulletTorpedo: 'torpedo',
};

/** WSL `fleet_sim_skill_process.py` emits the attr name verbatim; the suffix IS the key. */
const INDEXED_DAMAGE_BUCKET = [
    ['damageToArmorRateEnhance_', 'byArmor'],
    ['damageRatioByAmmoType_', 'byAmmo'],
    ['DMG_TAG_EHC_', 'byTag'],
];

/** Not ship stats: never sum these into 화력/항공 (battleformulas.lua:156, :124-128). Added to `start` when given. */
export function sumDamageBuffs(buffs, start = {}) {
    const out = { bullet: 0, cannon: 0, air: 0, torpedo: 0, ...start,
        byArmor: { ...start.byArmor }, byAmmo: { ...start.byAmmo }, byTag: { ...start.byTag } };
    const land = (attr, value) => {
        const flat = FLAT_DAMAGE_KEY[attr];
        if (flat) { out[flat] += value; return; }
        for (const [prefix, bucket] of INDEXED_DAMAGE_BUCKET) {
            if (!attr.startsWith(prefix)) continue;
            const key = attr.slice(prefix.length);
            out[bucket][key] = (out[bucket][key] || 0) + value;
            return;
        }
    };
    for (const b of buffs || []) if (b.attr && !b.by) land(b.attr, b.value || 0);
    return out;
}

/** The damage bonuses that reach some of the shots only: `_applyDamageBuffs` adds each to the weapons it names. */
export const scopedDamageBuffs = (buffs) => (buffs || []).filter((b) => b.by && !['cri', 'criDamage'].includes(b.attr));

export function computeHighlights(allStats) {
    if (!allStats || allStats.length === 0) return {};

    const highlights = {};
    const statKeys = DISPLAY_STATS.map(s => s.key);

    for (const statKey of statKeys) {
        let maxVal = 0;
        const maxIndices = new Set();

        for (let i = 0; i < allStats.length; i++) {
            const stats = allStats[i];
            if (!stats) continue;

            const val = stats[statKey] || 0;
            if (val <= 0) continue;

            if (val > maxVal) {
                maxVal = val;
                maxIndices.clear();
                maxIndices.add(i);
            } else if (val === maxVal) {
                maxIndices.add(i);
            }
        }

        if (maxVal > 0 && maxIndices.size > 0) {
            highlights[statKey] = maxIndices;
        }
    }

    return highlights;
}

function _getStatsForLB(ship, field, useRetrofit) {
    const statObj = ship[field];
    if (!statObj) return null;

    const key = statTableKey(ship, useRetrofit);
    return (key && statObj[key]) || null;
}

/**
 * Read `mounts`, which multiplies bullets-per-wave. For a 전함 주포 `base_list` is the charge-stack cap (주포 장전
 * 상한) and never multiplies bullets; the fallback only keeps older cached ship data working.
 */
export function getShipBaseList(ship, useRetrofit) {
    return _getStatsForLB(ship, 'mounts', useRetrofit)
        ?? _getStatsForLB(ship, 'base_list', useRetrofit);
}

const EXTRA_STAT_LABELS = { luck: '행운', asw: '대잠' };

export function spRandomRolls(spWeapon) {
    const out = [];
    for (const n of [1, 2]) {
        const value = spWeapon?.[`r${n}`];
        const key = EQUIP_ATTR_TO_STAT[spWeapon?.[`attr_${n}`]];
        if (!value || !key) continue;
        const label = DISPLAY_STATS.find((s) => s.key === key)?.label || EXTRA_STAT_LABELS[key] || key;
        out.push({ label, value });
    }
    return out;
}

function _getSPWeaponStatBonuses(slotConfig) {
    const bonuses = {};

    const spConfig = slotConfig.spWeapon;
    if (!spConfig || !spConfig.id) return bonuses;

    const spWeapon = getSPWeaponById(spConfig.id);
    if (spWeapon && spWeapon.levels) {
        const levelIdx = Math.min(spConfig.level || 0, spWeapon.levels.length - 1);
        const lvl = spWeapon.levels[Math.max(0, levelIdx)];
        const stat1 = EQUIP_ATTR_TO_STAT[spWeapon.attr_1];
        const stat2 = EQUIP_ATTR_TO_STAT[spWeapon.attr_2];
        const v1 = (lvl.v1 || 0) + (spWeapon.r1 || 0);
        const v2 = (lvl.v2 || 0) + (spWeapon.r2 || 0);
        if (stat1 && v1) bonuses[stat1] = (bonuses[stat1] || 0) + v1;
        if (stat2 && v2) bonuses[stat2] = (bonuses[stat2] || 0) + v2;
    }

    return bonuses;
}

function _getEquipStatBonuses(equipId, enhanceLevel) {
    const bonuses = {};

    const equipFull = getEquipFullById(equipId);
    if (!equipFull || !equipFull.attr_info || !equipFull.levels) return bonuses;

    // Data levels include base as index 0, so visible +13 maps to index 13.
    const levelIdx = Math.max(0, enhanceLevel || 0);
    const levelData = equipFull.levels[Math.min(levelIdx, equipFull.levels.length - 1)];
    if (!levelData) return bonuses;

    // Map attr_info[i].key → attr_{index}_value from levelData
    // Note: attr_info[i].index specifies which attr_N_value field to read
    // (index does NOT always equal positional order)
    for (let i = 0; i < equipFull.attr_info.length; i++) {
        const attrInfo = equipFull.attr_info[i];
        const attrKey = attrInfo.key;
        const statKey = EQUIP_ATTR_TO_STAT[attrKey];
        if (!statKey) continue;

        const idx = attrInfo.index || (i + 1);
        const valueField = `attr_${idx}_value`;
        const rawValue = levelData[valueField];
        if (rawValue == null) continue;

        const parsed = parseFloat(rawValue);
        if (!isNaN(parsed)) {
            bonuses[statKey] = (bonuses[statKey] || 0) + parsed;
        }
    }

    return bonuses;
}

export function equipDamageBuffs(slotConfig) {
    let antiSiren = 0;
    for (const eq of slotConfig?.equips || []) antiSiren += _equipLevel(eq)?.anti_siren || 0;
    return antiSiren ? [{ attr: 'DMG_TAG_EHC_N_99', value: antiSiren / 10000, type: 'flat' }] : [];
}

function _getFleetTechBonusForShip(shipType, fleetTechBonuses) {
    const combined = {};

    for (const groupData of Object.values(fleetTechBonuses)) {
        const byType = groupData.bonusByShipType;
        if (!byType || !byType[shipType]) continue;

        for (const [statKey, value] of Object.entries(byType[shipType])) {
            combined[statKey] = (combined[statKey] || 0) + value;
        }
    }

    return combined;
}

/** 91식, 1식, 6CRH 철갑탄: the game keeps the best one (cast `group` 6190; 6960 removes the other two). */
const AP_SHELL_SKILLS = new Set(['6190', '6200', '6960']);

/** Crit rows as they are, for `_applyCritBonuses`: which shots one reaches depends on the weapon. */
export function sumCritBonuses(buffs) {
    const rows = (buffs || []).filter((b) => b.attr === 'cri' || b.attr === 'criDamage');
    const best = Math.max(...rows.filter((b) => AP_SHELL_SKILLS.has(b.skill)).map((b) => b.value));
    return rows.filter((b) => !AP_SHELL_SKILLS.has(b.skill) || b.value === best);
}

function _getMaxLevelBuffs(passiveSkill) {
    const levels = passiveSkill.levels;
    if (!levels) return null;

    let maxLevel = 0;
    for (const key of Object.keys(levels)) {
        const num = parseInt(key, 10);
        if (!isNaN(num) && num > maxLevel) {
            maxLevel = num;
        }
    }

    if (maxLevel === 0) return null;
    return levels[String(maxLevel)] || null;
}

function _calculateReloads(ship, slotConfig, reloadStat, weaponMods = null) {
    const equips = slotConfig.equips || [];
    const useRetrofit = slotConfig.retrofit !== false && !!ship.retrofit;
    const shipType = getEffectiveShipType(ship, useRetrofit);
    const baseList = getShipBaseList(ship, useRetrofit) || [];

    const rows = [];
    const hiveReloads = [];
    let airSlot = -1;

    for (let i = 0; i < 3; i++) {
        const launchers = slotLaunchers(ship, equips[i], i, shipType);
        if (!launchers.length) continue;

        const hives = launchers.filter((w) => w.type === STRIKE_AIRCRAFT_TYPE);
        if (hives.length) {
            const planes = baseList[i] ?? 1;
            for (const hive of hives) {
                if (hive.reload_max == null) continue;
                for (let n = 0; n < planes; n++) hiveReloads.push(hive.reload_max);
            }
            if (airSlot < 0) airSlot = i;
            continue;
        }

        const weapon = launchers[0];
        const reloadMax = weapon?.reload_max;
        if (reloadMax == null) continue;
        const mod = weaponMods ? (weaponMods.reloadByWeaponType[weapon.type] || 0) : 0;
        rows.push({
            slot: i,
            label: slotLabel(ship, i, weapon),
            seconds: _reloadFormula(reloadMax * (1 + mod), reloadStat),
        });
    }

    if (hiveReloads.length) {
        const avg = hiveReloads.reduce((sum, v) => sum + v, 0) / hiveReloads.length;
        rows.push({
            slot: airSlot,
            label: '항공',
            seconds: _reloadFormula(avg * AIR_ASSIST_RELOAD_RATIO * (1 + (weaponMods?.reloadByWeaponType.airAssist || 0)), reloadStat),
        });
    }

    return rows.sort((a, b) => a.slot - b.slot).map(({ label, seconds }) => ({ label, seconds }));
}

export function slotLaunchers(ship, equipConfig, slotIndex, shipType) {
    if (equipConfig && equipConfig.id) {
        return _slotWeapons(equipConfig.id, equipConfig.level)
            .filter((w) => (HULL_LOCKED_WEAPONS[w.type] ?? shipType) === shipType);
    }

    const defaultId = (ship.default_equip_list || [])[slotIndex];
    if (!defaultId) return [];
    const weapon = mergeWeaponWithBase(getWeaponProperty(defaultId), getWeaponProperty);
    return weapon ? [weapon] : [];
}

/**
 * An aircraft equip carries several entries (a STRIKE and an INTERCEPT variant of the same plane). MERGE WITH
 * THE BASE: a levelled entry carries only {base,id,reload_max}, and `type` lives on the template.
 */
function _slotWeapons(equipId, enhanceLevel) {
    const equipFull = getEquipFullById(equipId);
    if (!equipFull || !equipFull.levels) return [];

    const levelIdx = Math.max(0, enhanceLevel || 0);
    const levelData = equipFull.levels[Math.min(levelIdx, equipFull.levels.length - 1)];
    if (!levelData) return [];

    // weapon_id can be null, empty array, a number, or an array of numbers
    const wid = levelData.weapon_id;
    if (!wid) return [];
    const ids = Array.isArray(wid) ? wid : [wid];
    return ids
        .map((id) => mergeWeaponWithBase(getWeaponProperty(id), getWeaponProperty))
        .filter(Boolean);
}

function _reloadFormula(reloadMax, shipReload) {
    const denominator = RELOAD_K1 * Math.sqrt((shipReload + RELOAD_K2) * RELOAD_K3);
    if (denominator === 0) return 0;
    const seconds = reloadMax / denominator;
    return Math.round(seconds * 100) / 100;
}
