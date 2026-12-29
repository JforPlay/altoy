import { getStorageItem } from '../utils.js';
import { DEVICE_EQUIP_TYPES, statTableKey } from '../ship-stat-table.js';
import {
    getShipByGid, getEquipFullById, getWeaponProperty, getSPWeaponById, getEffectiveShipType,
    mergeWeaponWithBase,
} from './fleet-sim.data.js';
import {
    TECH_STAT_BY_ATTR_ID, shipTypeTechCaps, shipTypeTechFromProgress, effectiveShipTypeTech,
} from './fleet-sim.tech.js';
import { liveSkillIds, spSkillUpgradePairs, applySPSkillUpgrade } from './fleet-sim.skills.js';
import { HULL_LOCKED_WEAPONS } from '../engine/damage/constants.js';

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
                const ratioAdd = buff.value * baseAttrStats[statKey] * 0.0001;
                stats[statKey] += ratioAdd;
                breakdown[statKey].buffRatio += ratioAdd;
                breakdown[statKey].buffRatioPercent += buff.value * 0.01;
            }
        }
    }

    for (const key of ALL_STAT_KEYS) {
        stats[key] = calcFloor(stats[key]);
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
 * The FIRST OCCUPIED main-fleet slot, not slot 0: battlefleetvo.lua appendMainUnit flags the first unit
 * appended to `_mainList`, which is built from occupied slots.
 */
function _flagshipSlot(allFleetShips) {
    for (let i = 0; i < MAIN_SLOTS; i++) if (allFleetShips[i]) return i;
    return -1;
}

/**
 * The game's TargetPlayerVanguardFleet / TargetPlayerMainFleet / TargetPlayerFlagShip tokens
 * (battletargetchoise.lua).
 */
function _modeCoversSlot(mode, slot, allFleetShips) {
    if (slot < 0) return false;
    if (mode === 'vanguard') return slot >= MAIN_SLOTS;
    if (mode === 'main') return slot < MAIN_SLOTS;
    if (mode === 'flagship') return slot === _flagshipSlot(allFleetShips);
    return false;
}

const POSITIONAL_MODES = new Set(['vanguard', 'main', 'flagship']);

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

/**
 * Gear skills whose record holds only part of what the gear does:
 * 60380 정예 항공 정비 만쥬: the airstrike time, not its 피해 +4%
 * 6780 연장 406mm 주포 Mk4: the slower reload, which starts at the 4th salvo, not its 주포 +10%
 * 6450 381mm Model1934: the 주포 +10%, not the reload +30% on every third salvo
 * 6480 사신의 인: the 주포 +16%, not that it needs an 안샨급
 */
const HALF_READ_GEAR_SKILLS = new Set([60380, 6780, 6450, 6480]);

/** battleunitdatafunction.lua GetEquipSkill. Every one of these buffs has `stack: 1`: a second copy adds nothing. */
const _gearSkillIds = (cfg) => (cfg?.equips || [])
    .flatMap((eq) => (_equipLevel(eq)?.skill_id || []).map(([id]) => id))
    .filter((id) => !HALF_READ_GEAR_SKILLS.has(id));

export function livePassiveIds(ship, cfg) {
    const ids = applySPSkillUpgrade(
        liveSkillIds(ship, cfg?.retrofit !== false, cfg?.fate !== false),
        spSkillUpgradePairs(cfg?.spWeapon, getSPWeaponById),
        (id) => !!state.passiveSkillData[String(id)],
    );
    const worn = [spEffectId(cfg), ..._gearSkillIds(cfg)].filter((id) => id && state.passiveSkillData[id]);
    return [...ids, ...new Set(worn.map(String))];
}

/**
 * `allFleetShips` MUST be positional (6 entries, null for an empty slot): vanguard/main/flagship targeting
 * reads WHERE a ship sits, and a compacted list silently shifts ships between rows. Without `slotConfigs`, 개장
 * and 운명 both default on.
 */
export function resolvePassiveBuffs(targetShip, allFleetShips, targetSlot = -1, slotConfigs = null) {
    if (!targetShip || !allFleetShips || !state.passiveSkillData) return [];

    const buffs = [];

    for (let slot = 0; slot < allFleetShips.length; slot++) {
        const memberShip = allFleetShips[slot];
        if (!memberShip || !memberShip.skill) continue;

        const isSelf = targetSlot >= 0 ? slot === targetSlot : memberShip.gid === targetShip.gid;

        for (const skillId of livePassiveIds(memberShip, slotConfigs?.[slot])) {
            const passiveSkill = state.passiveSkillData[String(skillId)];
            if (!passiveSkill) continue;

            const levelBuffs = _getMaxLevelBuffs(passiveSkill);
            if (!levelBuffs) continue;

            for (const buff of levelBuffs) {
                if (!_clauseApplies(buff, passiveSkill, targetShip, targetSlot, allFleetShips, isSelf)) continue;
                buffs.push({
                    attr: buff.attr, value: buff.value, type: buff.type, src: buff.src,
                    skill: String(skillId), wtype: buff.wtype, slots: buff.slots,
                    labels: buff.labels, gates: buff.gates,
                });
            }
        }
    }

    return buffs;
}

export const UNEVALUABLE_SHIP_TAGS = new Set([
    'Bilibili', 'P3_Harmony', 'QE_supplicate', 'dadan', 'danyaochongzu',
    'keluoladuogai', 'noSeydlitz',
]);

/**
 * Per CLAUSE, not per skill: the skill-level `target_mode` / `target_types` are the BROADEST of its clauses
 * (키어사지's 펑셔널 기믹 BOOST buffs herself and, separately, every carrier). The extractor omits a clause's own
 * values only when they equal the skill's.
 */
function _clauseApplies(buff, skill, targetShip, targetSlot, allFleetShips, isSelf) {
    const mode = buff.target || skill.target_mode;

    if (mode === 'self') return isSelf;
    if (mode === 'fleet_except_self') { if (isSelf) return false; }
    else if (POSITIONAL_MODES.has(mode)) {
        if (!_modeCoversSlot(mode, targetSlot, allFleetShips)) return false;
    } else if (mode !== 'fleet') {
        return false;               // unknown mode — never guess a recipient
    }

    const types = buff.types || skill.target_types;
    if (types && types.length > 0 && !types.includes(targetShip.type)) return false;

    // The skill-level value is the UNION over every clause. An empty `nats` is a real answer (this clause is
    // unfiltered, 소유즈 17600) and must not fall back to it.
    const nats = buff.nats || skill.target_nationality;
    if (nats && nats.length > 0 && !nats.includes(targetShip.nationality)) return false;

    const stags = skill.target_ship_tags;
    if (stags && stags.length > 0
        && !stags.some((t) => UNEVALUABLE_SHIP_TAGS.has(t))
        && !stags.some((t) => (targetShip.tag_list || []).includes(t))) return false;

    return true;
}

/**
 * An ALLOWLIST, read off each skill's KR text: most of these records cut only the first salvo(s), and a
 * removal edge the config walk cannot see ends them.
 * 152340 괴츠 폰 베를리힝겐: 주포 장전 시간 50% 단축 AND that slot's 피해 -45%, never one without the other
 * 18350 / 19350 샹파뉴: 주포 장전 속도 40% 감소
 * 15460 뤼초: 주포 대미지 10% 증가
 * 902100 다시는 울지 않아 (특수장비): 주포 준비 기간 10% 단축, 주포 대미지 15% 감소
 * 6310 호밍 비컨 (장비): 공중 지원 딜레이 시간 4% 단축
 * Kept OUT: 퍼시어스's 항공 reload (its free opening airstrike is not modelled), 비스마르크's 부포 -35% (that 부포 never
 * reaches the boss).
 */
const PERMANENT_WEAPON_MOD_SKILLS = new Set(['152340', '18350', '19350', '15460', '902100', '6310']);

/**
 * `weaponReloadRatio` scales ONE weapon class's own reload_max (by `weapon_property.type`), NOT the 장전 stat;
 * `slotDamageRatio` is a damageRatioBullet on one 1-based EQUIP SLOT. The `airAssist` key scales the whole
 * airstrike. `proficiency` is returned unsummed, because its filters name the loadout.
 */
export function sumWeaponModifiers(buffs) {
    const reloadByWeaponType = {};
    const damageBySlot = {};
    const proficiency = [];
    for (const b of buffs || []) {
        if (b.attr === 'proficiencyRatio') { proficiency.push(b); continue; }
        if (!PERMANENT_WEAPON_MOD_SKILLS.has(b.skill)) continue;
        if (b.attr === 'weaponReloadRatio') {
            reloadByWeaponType[b.wtype] = (reloadByWeaponType[b.wtype] || 0) + b.value;
        } else if (b.attr === 'slotDamageRatio') {
            for (const slot of b.slots || []) {
                damageBySlot[slot] = (damageBySlot[slot] || 0) + b.value;
            }
        }
    }
    return { reloadByWeaponType, damageBySlot, proficiency };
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

/**
 * Not ship stats: never sum these into 화력/항공 (battleformulas.lua:156, :124-128). `src` marks a clause
 * projected by a shared aura buff (BattleBuffField): those do NOT stack, so two carriers granting it
 * contribute the larger, not the sum.
 */
export function sumDamageBuffs(buffs) {
    const out = { bullet: 0, cannon: 0, air: 0, torpedo: 0, byArmor: {}, byAmmo: {}, byTag: {} };
    const bySrc = new Map();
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
    const known = (attr) => !!FLAT_DAMAGE_KEY[attr]
        || INDEXED_DAMAGE_BUCKET.some(([prefix]) => attr.startsWith(prefix));
    for (const b of buffs || []) {
        if (!b.attr || !known(b.attr)) continue;
        const value = b.value || 0;
        if (b.src == null) { land(b.attr, value); continue; }
        const k = `${b.src}:${b.attr}`;
        if (!(bySrc.get(k) >= value)) bySrc.set(k, value);
    }
    for (const [k, v] of bySrc) land(k.slice(k.indexOf(':') + 1), v);
    return out;
}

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
