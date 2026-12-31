/**
 * aircraft_template.weapon_ID entries are SPARSE weapon records {base, damage, id, reload_max}: `base` points
 * to the full weapon_property entry (attack_attribute, barrage_ID, bullet_ID, corrected,
 * attack_attribute_ratio). Each aircraft_template id is one plane.
 */
import { ATTR_TO_KEY, PERCENT, BASE_ARP, GAME_STEP } from '../engine/damage/constants.js';
import { gunShots } from '../engine/damage/gun-queue.js';
import { weaponSalvoDuration } from '../engine/damage/salvo-timing.js';
import { areaHits, barrageHitShare, flightTime, hitsPerBullet, isSplitShell, splitShellHits, TRACE_DISTANCES } from '../engine/damage/bullet-hits.js';
import { FIRE_TYPES, firedWeapon, runBattleSim } from '../engine/damage/battle-sim.js';
import { dotApplyChance, dotTickDamage, settleBurns } from '../engine/damage/dot.js';
import { defaultWindow } from './fleet-sim.saves.js';
import { openingReload, reloadStretch, weaponCycleInterval } from '../engine/damage/reload.js';
import { salvoTimes } from '../engine/damage/timeline.js';
import {
    BATTLE_START_DELAY, calculateAirAssistReloadMax, calculateReloadTime, computeAccuracy,
    computeClearCheck, makeMetaTarget, makeTarget, simulateFleet,
} from '../engine/damage/index.js';
import {
    getAircraftTemplate, getBarrage, getBullet, getDot, getEffectiveShipType, getGraph,
    getMetaBoss, getSPWeaponById, getShipForSlot, getWeaponProperty, mergeWeaponWithBase,
} from './fleet-sim.data.js';
import {
    ANTI_AIR_DOWN_SKILL, ANTI_AIR_DOWN_TAG, LAUNCH_CUT_SKILL, calculateFleetTechBonuses, calculateShipStats, equipDamageBuffs,
    fleetUnits, gateUnit, getShipBaseList, launchCut, livePassiveIds, passiveStates, resolvePassiveBuffs, scopedDamageBuffs,
    slotLabel, slotLaunchers, sumCritBonuses, sumDamageBuffs,
    sumWeaponModifiers, unmodeledSpEffect,
} from './fleet-sim.calc.js';
import { applySPSkillUpgrade, liveSkillIds, spSkillUpgradePairs } from './fleet-sim.skills.js';

export function attackAttributeKey(attackAttribute) {
    return ATTR_TO_KEY[attackAttribute] ?? null;
}

export function barrageBulletCount(barrageIds, getBarrage) {
    if (!Array.isArray(barrageIds)) return 0;
    let total = 0;
    for (const id of barrageIds) {
        const b = getBarrage(id);
        if (!b) continue;
        total += ((b.primal_repeat || 0) + 1) * ((b.senior_repeat || 0) + 1);
    }
    return total;
}

/**
 * Barrage i fires bullet i (battleweaponunit.lua createMajorEmitter), so one volley can mix HE and AP: one
 * entry per armor/ammo profile. A volley that damages nothing keeps a single 0-hit entry.
 */
function _volleyParts(weapon, first, deps) {
    const ids = [].concat(weapon.bullet_ID);
    const parts = new Map();
    const aimed = deps.aimed ?? weapon.aim_type === 1;
    const add = (bullet, hits) => {
        if (!hits) return;
        const key = `${bullet.damage_type}|${bullet.ammo_type}`;
        if (parts.has(key)) parts.get(key).hits += hits;
        else parts.set(key, { bullet, hits });
    };
    (weapon.barrage_ID || []).forEach((barrageId, i) => {
        const bullet = (i && deps.getBullet(ids[i])) || first;
        const area = deps.life ? areaHits(bullet, deps.getBarrage(barrageId), deps.life, deps.row) : null;
        if (area != null) {
            add(bullet, area);
        } else if (isSplitShell(bullet)) {
            for (const p of splitShellHits(bullet, barrageId, aimed, deps)) add(p.bullet, p.hits);
        } else {
            const share = deps.aimed === undefined ? 1 : barrageHitShare(bullet, barrageId, aimed, deps);
            add(bullet, barrageBulletCount([barrageId], deps.getBarrage) * hitsPerBullet(bullet) * share);
        }
    });
    return parts.size ? [...parts.values()] : [{ bullet: first, hits: 0 }];
}

const ATTR_KEY_TO_STAT = { cannon: 'firepower', torpedo: 'torpedo', air: 'aviation', antiair: 'antiair', asw: 'asw' };

/** attack_attribute 3 and 5. Equipped, those shoot at planes and submarines, but a skill can fire real shells by them. */
const SKILL_ATTRIBUTES = { 3: 'antiair', 5: 'asw' };

/** `ShipType.CloakShipTypeList` (shiptype.lua:248): 경항모 6 / 정규항모 7 / 미구-후열 21. */
export const CLOAK_HULL_TYPES = new Set([6, 7, 21]);

/**
 * A LIST: a STRIKE_AIRCRAFT weapon fires PLANES (battlehiveunit.lua SingleFire), so it yields one descriptor
 * per ordnance. The paired `weapon` is what the DOT lane reads `bullet_ID`/`barrage_ID` off: for a hive the
 * ordnance, never the bulletless launcher.
 */
export function resolveWeaponDescriptors(weapon, stats, deps) {
    if (!weapon) return [];
    if (weapon.type === STRIKE_AIRCRAFT_TYPE) return _hiveOrdnance(weapon, stats, deps);

    // Does it fire PLANES? Ask the DATA, never a type table: STRIKE_AIRCRAFT (10) has an empty bullet_ID,
    // INTERCEPT_AIRCRAFT (11) fills it with AIRCRAFT ids. Keep the order: after the bullet lookup (real guns
    // also carry an aircraft_template entry), before attack_attribute (a launcher's own is often 0).
    const bulletId = Array.isArray(weapon.bullet_ID) ? weapon.bullet_ID[0] : weapon.bullet_ID;
    const bullet = deps.getBullet(bulletId);
    if (!bullet) return _hiveOrdnance(weapon, stats, deps);

    const attackAttribute = attackAttributeKey(weapon.attack_attribute)
        ?? (deps.fromSkill ? SKILL_ATTRIBUTES[weapon.attack_attribute] : null);
    if (!attackAttribute) return [];

    // Queued weapons reload one at a time (manualweaponqueue.lua). For torpedoes that is one tube, `torpedoLanes` for the few
    // ships that do more; the mounts of a 전함 주포 are the shells of one salvo.
    const queued = QUEUED_TYPES.has(weapon.type);
    const tubes = TUBE_TYPES.has(weapon.type);
    const mountCount = tubes ? Math.min(deps.mountCount ?? 1, deps.torpedoLanes ?? 1) : deps.mountCount ?? 1;

    // A queued weapon goes back to the queue as it fires (MANUAL_WEAPON_FIRE), not after its last shell.
    const cycleExtra = queued || deps.reloadMaxOverride != null
        ? 0
        : weaponSalvoDuration(weapon.barrage_ID, deps.getBarrage);

    // battleweaponunit.lua InitialCD is a no-op unless `initial_over_heat == 1`: every 전함 주포 / 어뢰 / 미사일
    // carries it, no 부포 or 구축·경순·중순 주포 does.
    const startsOnCooldown = weapon.initial_over_heat === 1;
    // ponytail: whole salvos only; a ship with two lanes and one loaded tube would need the half one.
    const readySalvos = queued ? (deps.preloadCount || 0) / (tubes ? mountCount : 1) : 0;

    return _volleyParts(weapon, bullet, deps).map(({ bullet: b, hits }) => ({ weapon, d: {
        attackAttribute,
        stat: stats[ATTR_KEY_TO_STAT[attackAttribute]] ?? 0,
        damage: weapon.damage,
        corrected: weapon.corrected,
        ratio: weapon.attack_attribute_ratio,
        potential: deps.potential ?? 1,
        mounts: mountCount,               // 포좌/함재기 수 — display only, bulletsPerSalvo already folds it in
        bulletsPerSalvo: hits * mountCount,
        damageType: b.damage_type,
        ammoType: b.ammo_type,
        reloadMax: deps.reloadMaxOverride ?? weapon.reload_max,
        weaponType: weapon.type,
        velocity: b.velocity,
        cycleExtra,
        // CreateWeaponUnit: on a player's ship `auto_aftercast` replaces `recover_time`.
        block: weapon.auto_aftercast || weapon.recover_time || 0,
        initialDelay: 0,
        startsOnCooldown,
        readySalvos,
        label: deps.label || '무기',
    } }));
}

/**
 * The pipeline sources ship.equipment_proficiency from the MLB sid, and retrofit deltas live ONLY in
 * retrofit.bonus, so adding them never double-counts.
 */
export function effectiveProficiency(ship, useRetrofit) {
    const base = ship.equipment_proficiency || [];
    const bonus = (useRetrofit && ship.retrofit && ship.retrofit.bonus) ? ship.retrofit.bonus : null;
    const out = [];
    for (let i = 0; i < 3; i++) {
        let v = base[i] ?? 1;
        if (bonus) v += bonus['equipment_proficiency_' + (i + 1)] || 0;
        out.push(v);
    }
    return out;
}

/**
 * One class per type, never a union: each overrides TriggerBuffOnFire to raise exactly ONE name. onFire
 * battleweaponunit.lua:688, onChargeWeaponFire battlepointhitweaponunit.lua:191, onTorpedoWeaponFire
 * battletorpedounit.lua:11. onWeaponSteday rides EVERY salvo (battleweaponunit.lua:666,
 * battlepointhitweaponunit.lua:127).
 */
const CHARGE_SALVO = ['onChargeWeaponFire', 'onChargeWeaponReady', 'onWeaponSteday'];
const MISSILE_SALVO = ['onManualMissileFire', 'onManualMissileReady', 'onWeaponSteday'];
const TORPEDO_SALVO = ['onTorpedoWeaponFire', 'onWeaponSteday'];
const GUN_SALVO = ['onFire', 'onWeaponSteday'];
const AIR_SALVO = ['onAllInStrike', 'onAllInStrikeSteady', 'onAirAssistReady'];
const SALVO_TRIGGERS = new Map([
    [23, CHARGE_SALVO],   // POINT_HIT_AND_LOCK — 전함 주포
    [33, CHARGE_SALVO],   // MANUAL_METEOR
    [31, MISSILE_SALVO],  // MANUAL_MISSILE
    [3, TORPEDO_SALVO],   // TORPEDO
    [16, TORPEDO_SALVO],  // MANUAL_TORPEDO — the 구축/경순 어뢰 slot
    [27, TORPEDO_SALVO],  // DISPOSABLE_TORPEDO
]);
const salvoTriggers = (weaponType) => SALVO_TRIGGERS.get(weaponType) || GUN_SALVO;

/**
 * ONE event per salvo, carrying every name it raises: one per name would fire an edge listing two of them
 * twice. Each torpedo tube and each mount of an automatic gun is a launch of its own (timed on 클리블랜드). Air events carry
 * `slot: 1` because the KR-text gate emits that; keep the two alike. `air` is the airstrike as a weapon, null without one.
 * `shells` are the ones that reach the boss. A plane has none: it keeps its hits to itself (battleaircraftunit.lua TriggerBuff).
 */
export function weaponEvents(descriptors, reloadStat, window, air = null, row = 'vanguard') {
    const sources = descriptors.filter((d) => d.slotIndex != null).map((d) => ({
        d, names: salvoTriggers(d.weaponType), slot: d.slotIndex + 1, attr: d.attackAttribute,
        times: TUBE_TYPES.has(d.weaponType) ? d.mounts ?? 1 : 1,   // the mounts of an automatic gun are in `shots`
        weaponType: d.weaponType, flight: flightTime(d.velocity, row),
        shells: d.excluded ? 0 : d.bulletsPerSalvo / (TUBE_TYPES.has(d.weaponType) || d.shots ? d.mounts ?? 1 : 1),
    }));
    if (air) sources.push({ d: air, names: AIR_SALVO, slot: 1, attr: 'air', times: 1 });
    return sources.flatMap(({ d, names, times, ...event }) => _salvoTimes(d, reloadStat, window)
        .flatMap(({ t, reloaded }) => Array.from({ length: times }, () => ({
            t, names: reloaded ? names : names.filter((n) => !n.endsWith('Ready')), ...event,
        }))));
}

/** The same for one cast of a barrage that counts its own hits (비토리오 쿠니베르티). */
function _barrageShells(weaponId, aimed, deps) {
    const weapon = mergeWeaponWithBase(deps.getWeapon(weaponId), deps.getWeapon);
    const parts = resolveWeaponDescriptors(weapon, deps.stats, { ...deps, aimed, fromSkill: true, reloadMaxOverride: 0 })
        .filter(({ d }) => !d.plane);
    return parts.length ? {
        shells: parts.reduce((n, { d }) => n + d.bulletsPerSalvo, 0),
        weaponType: weapon.type,
        flight: flightTime(parts[0].d.velocity, deps.row),
    } : null;
}

/**
 * Every weapon id one root COULD fire. Follow exactly the edges `battle-sim.js` follows, and never a REMOVAL
 * edge's payload. `seenB` / `seenS` hand back the nodes walked.
 */
export function reachableWeapons(graph, rootId, seenB = new Set(), seenS = new Set()) {
    const weapons = new Set();
    if (!graph || !graph.b) return weapons;
    const stack = [['b', String(rootId)]];
    while (stack.length) {
        const [kind, id] = stack.pop();
        if (kind === 's') {
            if (seenS.has(id)) continue;
            seenS.add(id);
            for (const e of graph.s[id]?.e || []) {
                if (FIRE_TYPES.has(e.ty) && firedWeapon(e.a) != null) {
                    weapons.add(firedWeapon(e.a));
                } else if (e.ty === 'BattleSkillAddBuff' && e.a.buff_id != null) {
                    stack.push(['b', String(e.a.buff_id)]);
                }
            }
            continue;
        }
        if (seenB.has(id)) continue;
        seenB.add(id);
        for (const e of graph.b[id]?.e || []) {
            if (e.ty === 'BattleBuffNewWeapon') weapons.add(e.a.weapon_id);
            if (e.a.buff_id != null) stack.push(['b', String(e.a.buff_id)]);
            for (const sid of [e.a.skill_id, ...(e.a.skill_id_list || [])]) {
                if (sid != null) stack.push(['s', String(sid)]);
            }
        }
    }
    return weapons;
}

const FIRE_TRIGGERS = new Set(['onFire', 'onChargeWeaponFire', 'onChargeWeaponReady', 'onWeaponSteday']);
const AIR_TRIGGERS = new Set(['onAllInStrike', 'onAllInStrikeSteady', 'onAirAssistReady']);

/** Many live roots count more than one slot (힌덴부르크 30062 [1,3], 얏센 24122 [1,2]): those are no 주포 counter. */
const _mainGunOnly = ({ slots }) => slots?.length === 1 && slots[0] === 1;

/**
 * No proc chance in the string: the sim already folds `rant` into the activation count and period, so a
 * trailing 「70%」 would state the same discount twice.
 */
export function cadenceLabel(row) {
    if (!row) return '';
    const n = row.period;
    if (row.hits) {
        // Without slots the count is of marks on the enemy, and a trigger that is no count only begins with a hit.
        if (row.trigger !== 'onBattleBuffCount' || !row.slots) return '명중 누적 시';
        return `${_mainGunOnly(row) ? '주포 ' : ''}${row.countTarget}회 명중마다`;
    }
    if (row.trigger === 'onBattleBuffCount') {
        return _mainGunOnly(row)
            ? `주포 ${row.countTarget}회마다` : `${row.countTarget}회 발사마다`;
    }
    if (FIRE_TRIGGERS.has(row.trigger)) {
        return n > 0 ? `발사 시 (재사용 ${n.toFixed(1)}초)` : '발사 시';
    }
    if (row.trigger === 'onTorpedoWeaponFire') {
        return n > 0 ? `어뢰 발사 시 (재사용 ${n.toFixed(1)}초)` : '어뢰 발사 시';
    }
    if (AIR_TRIGGERS.has(row.trigger)) return '항공 공격 시';
    if (row.trigger === 'onStartGame') return '전투 시작 시';
    if (row.life === Infinity) return '상시';
    if (!(n > 0)) return row.first > 1 ? `${row.first.toFixed(0)}초 후` : '전투 시작 시';
    return row.first != null && Math.abs(row.first - n) > 0.5
        ? `${row.first.toFixed(0)}초 후 ${n.toFixed(0)}초마다`
        : `${n.toFixed(0)}초마다`;
}

/** battleskillweaponfire.lua _GetWeapon. */
const OWN_SALVO = {
    TorpedoWeapon: (d) => TUBE_TYPES.has(d.weaponType),
    OtherWeapon: (d) => !d.plane && !QUEUED_TYPES.has(d.weaponType),
    AirAssist: (d) => d.plane,
};

/** What fires when a skill fires her own weapon once more: the first tube or the first mount of that kind, but every plane. */
function _ownSalvo(kind, equipped) {
    const own = equipped.filter(({ d }) => OWN_SALVO[kind]?.(d));
    return own.filter(({ d }) => d.plane || d.slotIndex === own[0].d.slotIndex).map(({ weapon, d }) => {
        const mounts = d.plane ? d.mounts : 1;
        return { weapon, d: { ...d, shots: null, mounts, bulletsPerSalvo: d.bulletsPerSalvo / d.mounts * mounts } };
    });
}

/**
 * ONE `runBattleSim` call for the whole ship, never one per root: roots share tag state and counters.
 * FAILS SAFE when the graph is absent (failed fetch, or stale cached JS beside fresh): every skill counts as
 * unmodelled, because a throw here blanks the whole damage panel.
 */
export function resolveBarrageDescriptors(skillIds, deps) {
    const ids = (skillIds || []).map(String);
    if (!deps.graph || !deps.graph.b) {
        return { descriptors: [], burns: [], unmodeled: ids.length, inactive: 0, unmodeledDots: 0 };
    }
    const { fired, blocked } = runBattleSim(ids.concat(deps.besideIds || []),
        { ...deps.simCtx, shellsOf: (id, aimed) => _barrageShells(id, aimed, deps) }, deps.graph);
    const blockedSet = new Set(blocked.map(String));
    const byRoot = new Map();
    const firedWeapons = new Set();
    for (const row of fired) {
        const k = String(row.skillId);
        if (!byRoot.has(k)) byRoot.set(k, []);
        byRoot.get(k).push(row);
        firedWeapons.add(row.weaponId);
    }

    const descriptors = [];
    let unmodeled = 0;
    let inactive = 0;
    let unmodeledDots = 0;
    const burns = [];
    for (const sid of ids) {
        const rows = byRoot.get(sid) || [];
        if (blockedSet.has(sid)) unmodeled++;
        if (!rows.length) {
            // A root with no graph node installs NOTHING, so no condition was ever read: that is 미구현, not
            // inactive (알렌 M. 섬너 14280, 유미 110110). Check it BEFORE the sibling test, which reads the same
            // absent node.
            if (!deps.graph.b[sid]) unmodeled++;
            else if (!blockedSet.has(sid) && !_movedToSibling(sid, deps.graph, firedWeapons)) inactive++;
            continue;
        }
        const name = deps.getSkillName ? deps.getSkillName(sid) : '';
        let built = false;
        const attached = [];
        for (const row of rows) {
            const again = typeof row.weaponId === 'string';
            const raw = again ? null : deps.getWeapon(row.weaponId);
            if (!again && !raw) continue;
            const label = [again ? '추가 발사' : '탄막', name].filter(Boolean).join(' · ');
            const lasting = row.life === Infinity;
            const resolved = again ? _ownSalvo(row.weaponId, deps.equipped) : resolveWeaponDescriptors(mergeWeaponWithBase(raw, deps.getWeapon), deps.stats, {
                ...deps,
                mountCount: 1,      // the barrage expansion IS the bullet count
                potential: 1,       // not equipment — no slot proficiency
                fromSkill: true,
                reloadMaxOverride: lasting ? null : 0,
                aimed: row.aimed,
                life: row.life,
            });
            // A ship without that weapon fires nothing, and nothing is missing.
            if (again) built = true;
            for (const { d } of resolved) {
                d.label = label;
                // ponytail: a gun mounted for good (블뤼허 15931) does not share the firing queue of the slots.
                if (lasting) d.initialDelay = row.first;
                else {
                    d.activations = row.activations;
                    d.activationWindow = deps.simCtx?.window ?? 0;
                }
                d.cadence = cadenceLabel(row);
                d.sureCrit = row.sureCrit;
                // An effect-only weapon fired but damages nothing: no row, and no
                // 미구현 note either: only the burn it may attach.
                if (d.bulletsPerSalvo) descriptors.push(d);
                built = true;
            }
            for (const { d, weapon: src } of _oncePerWeapon(resolved)) {
                if (d.excluded) continue;
                const shots = lasting ? _salvoTimes(d, deps.stats.reload, deps.simCtx.window) : row.shots;
                attached.push(..._weaponBurns(src, d, shots, name, deps, row.aimed));
            }
        }
        if (!built) { if (!blockedSet.has(sid)) unmodeled++; continue; }
        if (attached.includes(null)) unmodeledDots++;
        burns.push(...attached.filter(Boolean));
    }
    return { descriptors, burns, unmodeled, inactive, unmodeledDots };
}

function _movedToSibling(sid, graph, firedWeapons) {
    const mine = reachableWeapons(graph, sid);
    if (!mine.size) return false;
    for (const w of mine) if (!firedWeapons.has(w)) return false;
    return true;
}

/** A mixed volley is several descriptors of ONE weapon, and the bullet attaches the burn, not the descriptor. */
const _oncePerWeapon = (resolved) =>
    resolved.filter((r, i) => resolved.findIndex((x) => x.weapon === r.weapon) === i);

/**
 * The burns one weapon's bullets attach, for `settleBurns`; `null` stands for one the sim cannot price.
 * shots: [{t, mass?: casts at t}]
 * `barrage_ID` and `bullet_ID` are parallel, and a shell that splits attaches through whichever of its parts carry
 * the buff (삼식탄 34160).
 */
function _weaponBurns(weapon, d, shots, name, deps, aimed) {
    if (typeof deps.getDot !== 'function') return [];
    const bulletIds = [].concat(weapon.bullet_ID ?? []);
    const barrageIds = weapon.barrage_ID || [];
    const mounts = d.mounts ?? 1;
    const perShot = d.shots ? 1 : mounts;
    const burns = [];
    bulletIds.forEach((id, i) => {
        const bullet = deps.getBullet(id);
        if (!bullet) return;
        const parts = isSplitShell(bullet)
            ? splitShellHits(bullet, barrageIds[i] ?? barrageIds[0], aimed ?? weapon.aim_type === 1, deps)
            : [{ bullet, hits: barrageIds.length === bulletIds.length
                ? barrageBulletCount([barrageIds[i]], deps.getBarrage) : d.bulletsPerSalvo / mounts }];
        for (const part of parts) {
            for (const attach of part.bullet.attach_buff || []) {
                const dot = attach && deps.getDot(attach.buff_id);
                if (!dot) continue;
                const tickDamage = dotTickDamage(dot, {
                    level: attach.buff_level,
                    // GetCorrectedDMG of the weapon that fired the bullet (WeaponDamagePreCorrection).
                    correctedDmg: d.damage * (d.potential ?? 1) * d.corrected * PERCENT,
                    stat: deps.stats[ATTR_KEY_TO_STAT[dot.a]] ?? 0,
                });
                burns.push(tickDamage == null ? null : {
                    buffId: attach.buff_id,
                    dot,
                    group: attach.group_level ?? 1,
                    tickDamage,
                    label: name ? `지속 피해 · ${name}` : '지속 피해',
                    landings: shots.map(({ t, mass = 1 }) => {
                        const p = dotApplyChance({
                            rant: attach.rant, bullets: part.hits * perShot,
                            hitRate: deps.hitRate ?? 1, hitIgnore: !!attach.hit_ignore,
                        });
                        return { t, p: mass > 1 ? 1 - (1 - p) ** mass : mass * p };
                    }),
                });
            }
        }
    });
    return burns;
}

/** The salvos `rollUpWeapon` counts; `reloaded` = not one of the `readySalvos`. */
function _salvoTimes(d, reload, window) {
    if (d.shots) return d.shots.map((t) => ({ t, reloaded: true }));
    const start = (d.initialDelay ?? 0) + openingReload(d, reload);
    return [
        ...Array.from({ length: d.readySalvos || 0 }, () => ({ t: 0, reloaded: false })),
        ...salvoTimes(weaponCycleInterval(d, reload), start, window, reloadStretch(d, reload)).map((t) => ({ t, reloaded: true })),
    ];
}

/** One row per burn and skill or slot, once `settleBurns` has given the ship's sources their ticks. */
function _burnRows(burns, window) {
    const rows = new Map();
    for (const b of burns) {
        const key = `${b.buffId}|${b.label}`;
        const row = rows.get(key) ?? { ticks: 0, total: 0, label: b.label, interval: b.dot.int };
        row.ticks += b.ticks;
        row.total += b.ticks * b.tickDamage;
        rows.set(key, row);
    }
    // A burn another ship keeps alive has next to no ticks of its own: no row.
    return [...rows.values()].filter((row) => row.ticks >= 0.05).map((row) => ({
        tickDamage: row.total / row.ticks,   // presence of this field IS the DOT lane marker
        bulletsPerSalvo: 1,
        activations: row.ticks,
        activationWindow: window,
        cadence: `${row.interval}초마다`,
        label: row.label,
    }));
}

/**
 * weapon_property.type (battleconst.lua EquipmentType.STRIKE_AIRCRAFT). INTERCEPT_AIRCRAFT (11, 수상기) is
 * deliberately excluded: for a PLAYER unit it falls through to AddAutoWeapon and is not part of the strike
 * (battleplayerunit.lua AddWeapon).
 */
const STRIKE_AIRCRAFT_TYPE = 10;

/**
 * A plane's strafing autocannon (EquipmentType.ANTI_AIR): CreateWeaponUnit maps it to BattleAntiAirUnit,
 * which only ever shoots aircraft, so it adds no boss DPS. Same exclusion as equip.data.js
 * AIRCRAFT_GUN_WEAPON_TYPE.
 */
const AIRCRAFT_GUN_TYPE = 4;

/** battleplayerunit.lua AddWeapon: the weapons that reload through a queue. Only these can start loaded (setWeapon). */
const TUBE_TYPES = new Set([16, 27]);
const QUEUED_TYPES = new Set([...TUBE_TYPES, 23, 31, 33]);

/**
 * Skills that give a MAIN-FLEET ship's short-range slot the reach to hit a boss. Without one the slot is resolved
 * and displayed, never counted.
 * 부포: 12120 비스마르크 / 19740 플랑드르 / 106320 타마키 / 151610 오미 / 190110 발파라이소
 * a carrier's 부무장 gun: 13340 베아른 / 801220 베아른·META / 13520 이글 / 150760 프리츠 루메이
 * torpedoes: 800350 샤른호르스트·META
 * Those with a condition the sim does not model count unconditionally by decision.
 */
const SECONDARY_REACH_SKILLS = new Set([
    '12120', '19740', '106320', '151610', '190110', '13340', '801220', '13520', '150760', '800350',
]);

/** The shortest `range` any of those skills grants. The back row stands 90+ from the boss (TRACE_DISTANCES). */
const BOSS_REACH = 80;

/** Fleet slots 0–2 are 주력 (back row); 3–5 are 전열. Mirrors MAIN_SLOTS in fleet-sim.calc.js. */
const MAIN_SLOTS = 3;

/**
 * The launcher id IS the aircraft_template id (battlehiveunit.lua SpwanAircraft hands its own `_tmpData.id`
 * to CreateAircraft). Planes = `mountCount` x the hive's OWN barrage expansion: 1 on every equipped launcher,
 * but on a skill hive the barrage IS the count.
 */
function _hiveOrdnance(launcher, stats, deps) {
    if (typeof deps.getAircraft !== 'function') return [];
    const ac = mergeWeaponWithBase(deps.getAircraft(launcher.id), deps.getAircraft);
    if (!ac || !Array.isArray(ac.weapon_ID)) return [];
    const mountCount = (deps.mountCount ?? 1) * barrageBulletCount(launcher.barrage_ID, deps.getBarrage);
    const potential = deps.potential ?? 1;

    const out = [];
    const seen = new Set();
    for (const sparseId of ac.weapon_ID) {
        const sparse = deps.getWeapon(sparseId);
        if (!sparse) continue;
        const baseId = sparse.base || sparseId;
        if (seen.has(baseId)) continue;
        seen.add(baseId);

        const merged = mergeWeaponWithBase(sparse, deps.getWeapon);
        if (!merged || merged.type === AIRCRAFT_GUN_TYPE) continue;

        const attackAttribute = attackAttributeKey(merged.attack_attribute);
        if (!attackAttribute) continue;
        const bulletId = Array.isArray(merged.bullet_ID) ? merged.bullet_ID[0] : merged.bullet_ID;
        const bullet = deps.getBullet(bulletId);
        if (!bullet) continue;
        const barrageExpansion = barrageBulletCount(merged.barrage_ID, deps.getBarrage);
        if (barrageExpansion === 0) continue;

        out.push({ weapon: merged, d: {
            attackAttribute,
            stat: stats[ATTR_KEY_TO_STAT[attackAttribute]] ?? 0,
            damage: merged.damage,
            corrected: merged.corrected,
            ratio: merged.attack_attribute_ratio,
            potential,
            mounts: mountCount,
            bulletsPerSalvo: barrageExpansion * mountCount,
            damageType: bullet.damage_type,
            ammoType: bullet.ammo_type,
            reloadMax: 0,       // the caller fills in the airstrike's
            initialDelay: 0,
            // The air assist ALWAYS opens on cooldown: BattleAllInStrike.InitialCD calls
            // AddCDTimer(GetReloadTime()) flat, with no initial_over_heat test and no preload_count path into
            // it.
            startsOnCooldown: true,
            plane: true,
            label: deps.label || '항공기',
        } });
    }
    return out;
}

/**
 * `airReloadMax` is 0 when the ship has no hive. Derive it from the hives, never from a produced descriptor:
 * an ASW plane is a real hive whose ordnance is anti-sub, so it yields none.
 */
function _resolveEquippedWeapons(ship, slotConfig, shipType, stats, baseList, prof, preload, dropSecondary) {
    const equips = slotConfig.equips || [];
    const deps = {
        getBarrage,
        getBullet,
        getWeapon: getWeaponProperty,
        getAircraft: getAircraftTemplate,
    };
    const surface = [];
    const air = [];
    const equipped = [];
    const fired = [];
    const hiveReloads = [];

    for (let i = 0; i < 3; i++) {
        const mountCount = baseList[i] ?? 1;
        const potential = prof[i] ?? 1;
        const launchers = slotLaunchers(ship, equips[i], i, shipType);
        if (!launchers.length) continue;
        const hives = launchers.filter((w) => w.type === STRIKE_AIRCRAFT_TYPE);

        if (hives.length) {
            for (const hive of hives) {
                for (let n = 0; n < mountCount; n++) hiveReloads.push(hive.reload_max);
                const resolved = resolveWeaponDescriptors(hive, stats, { ...deps, mountCount, potential });
                for (const { d } of resolved) {
                    d.equipSlot = i;
                    air.push(d);
                }
                equipped.push(...resolved);
                fired.push(..._oncePerWeapon(resolved));
            }
            continue;
        }

        const resolved = resolveWeaponDescriptors(launchers[0], stats, {
            ...deps,
            label: slotLabel(ship, i, launchers[0]),
            preloadCount: preload[i] ?? 0,
            torpedoLanes: ship.torpedo_lanes,
            mountCount,
            potential,
        });
        for (const { d } of resolved) {
            d.slotIndex = i;
            d.equipSlot = i;
            // Out of range of the boss, but still fired: it keeps its row and keeps feeding onFire barrage
            // triggers; only its own damage is held out of the total.
            if (dropSecondary && launchers[0].range < BOSS_REACH) d.excluded = true;
            surface.push(d);
        }
        equipped.push(...resolved);
        fired.push(..._oncePerWeapon(resolved));
    }

    const airReloadMax = calculateAirAssistReloadMax(hiveReloads);
    for (const d of air) d.reloadMax = airReloadMax;
    return { weapons: surface.concat(air), equipped, fired, airReloadMax };
}

/**
 * reloadByWeaponType multiplies the raw reload before the stat formula, so it lands on `reloadMax`, not on
 * `stats.reload`. `cycleExtra` is deliberately untouched: no reload modifier scales the firing animation. 숙련도
 * filters mirror `calcEnhancement` (battlebuffaddproficiency.lua).
 */
export function _applyWeaponModifiers(weapons, mods, equipLabels = []) {
    if (!mods) return;
    for (const d of weapons) {
        const kind = d.plane ? 'airAssist' : d.weaponType;
        const steps = (mods.reloadSteps || []).filter((s) => s.wtype === kind);
        const raw = d.reloadMax;
        const reload = mods.reloadByWeaponType[kind];
        if (reload) d.reloadMax = Math.max(0, raw * (1 + reload));
        if (steps.length) {
            const lasting = d.reloadMax;
            // The opening cooldown is a weapon's first reload, and a salvo that was ready at the start is its first salvo.
            const opening = d.startsOnCooldown ? 1 : 0;
            d.reloadAfter = (n) => Math.max(-lasting,
                raw * steps.reduce((sum, s) => sum + s.change(n + (d.readySalvos || 0), n + opening), 0));
        }
        if (d.plane && mods.readyAirstrikes) d.readySalvos = mods.readyAirstrikes;
        const slotRatio = d.slotIndex != null ? mods.damageBySlot[d.slotIndex + 1] : undefined;
        if (slotRatio) d.slotDamageRatio = slotRatio;
        if (d.equipSlot == null) continue;
        const labels = equipLabels[d.equipSlot] || [];
        for (const p of mods.proficiency || []) {
            if (p.slots && !p.slots.includes(d.equipSlot + 1)) continue;
            if (p.labels && !p.labels.every((t) => labels.includes(t))) continue;
            d.potential = Math.max(0, (d.potential ?? 1) + p.value);
        }
    }
}

/** battleconst.lua EquipmentType: the types whose shells raise onTorpedoWeaponBulletCreate. */
const TORPEDO_TYPES = new Set([3, 16, 27]);

/** `by` names the event a bonus hangs on, `slots` the 1-based weapon index, -1 for whatever a skill fires. */
const _reachesShot = (b, d) => (!b.slots || b.slots.includes(d.equipSlot == null ? -1 : d.equipSlot + 1))
    && (!b.by || (d.plane ? b.by === 'plane' : b.by === 'bullet' || (b.by === 'torpedo' && TORPEDO_TYPES.has(d.weaponType))));

export function _applyDamageBuffs(weapons, shipWide) {
    for (const d of weapons) {
        const near = (shipWide.scoped || []).filter((b) => _reachesShot(b, d)).map(({ by, ...b }) => b);
        const sums = near.length ? sumDamageBuffs(near, shipWide) : shipWide;
        // Both are damageRatioBullet in the Lua, so they land on the same term. A barrage descriptor has
        // no slotIndex and picks up only the ship-wide half.
        d.damageRatio = (sums.bullet || 0) + (d.slotDamageRatio || 0);
        d.attrDamageRatio = { cannon: sums.cannon, torpedo: sums.torpedo, air: sums.air }[d.attackAttribute] || 0;
        d.armorDamageRatio = sums.byArmor;
        d.tagDamageRatio = sums.byTag;
        d.ammoDamageRatio = sums.byAmmo?.[d.ammoType] || 0;
    }
}

export function _applyCritBonuses(weapons, bonuses) {
    for (const d of weapons) {
        const reach = bonuses.filter((b) => _reachesShot(b, d));
        const sum = (attr) => reach.reduce((n, b) => n + (b.attr === attr ? b.value : 0), 0);
        d.critRate = sum('cri') + (d.sureCrit ? 1 : 0);
        d.critDamage = sum('criDamage');
    }
}

/** Each of `launches` (seconds) adds `change` to the reload it falls into, once. */
export function _cutByLaunches(d, reloadStat, change, launches) {
    const own = d.reloadAfter || (() => 0);
    const seconds = (reload) => calculateReloadTime(reload, reloadStat);
    d.reloadAfter = (n, start) => {
        const before = own(n, start);
        const at = launches.find((t) => t >= start && t < start + seconds(d.reloadMax + before));
        // Too late for all of it: ready one step after the launch, which so never reaches the next reload.
        return at == null ? before : Math.max(before + change, (at + GAME_STEP - start) / seconds(1) - d.reloadMax);
    };
}

/** Gives every automatic gun its `shots`. A mixed volley is several descriptors of one gun. */
function _queueGuns(weapons, reloadStat, window) {
    const mounted = weapons.filter((d) => d.slotIndex != null);
    const launches = mounted.filter((d) => QUEUED_TYPES.has(d.weaponType))
        .flatMap((d) => _salvoTimes(d, reloadStat, window).map((s) => s.t)).sort((a, b) => a - b);
    const guns = mounted.filter((d) => !QUEUED_TYPES.has(d.weaponType));
    const slots = [...new Set(guns.map((d) => d.slotIndex))];
    const shots = gunShots(slots.map((slot) => {
        const d = guns.find((g) => g.slotIndex === slot);
        const stretch = reloadStretch(d, reloadStat);
        const reload = calculateReloadTime(d.reloadMax, reloadStat);
        return {
            mounts: d.mounts, block: d.block, volley: d.cycleExtra, ready: openingReload(d, reloadStat),
            reload: (n, t) => reload + (stretch ? stretch(n, t) : 0),
        };
    }), launches, window);
    for (const d of guns) d.shots = shots[slots.indexOf(d.slotIndex)];
}

/**
 * `fleetSlot` below 3 is 주력, whose short-range slots are held out of the total; it defaults to the vanguard so a
 * caller that doesn't know the row never silently drops damage. Only the DOT lane reads `hitRate`. `battle`
 * ({ fleet, slot, formation, targetArmor, targetTags }) only answers barrage gates, and an absent one leaves its barrages
 * out. `launches` are the airstrikes of 요크타운Ⅱ, in and out.
 */
export function resolveShipWeapons(slotConfig, ship, stats, window = 90, damageBuffs = null, fleetSlot = MAIN_SLOTS, hitRate = 1, battle = {}, launches = []) {
    const useRetrofit = slotConfig.retrofit !== false && !!ship.retrofit;
    const shipType = getEffectiveShipType(ship, useRetrofit);
    const baseList = (getShipBaseList(ship, useRetrofit)) || [];
    const prof = effectiveProficiency(ship, useRetrofit);
    const preload = ship.preload_count || [];
    const dropSecondary = fleetSlot < MAIN_SLOTS && !hasSecondaryReach(ship, useRetrofit, slotConfig.fate !== false);
    const { weapons, equipped, fired, airReloadMax } = _resolveEquippedWeapons(ship, slotConfig, shipType, stats, baseList, prof, preload, dropSecondary);
    const air = airReloadMax > 0 ? { plane: true, reloadMax: airReloadMax, startsOnCooldown: true } : null;
    const own = gateUnit(ship, slotConfig);
    const unit = {
        ...own,
        tags: [...own.tags, ...(battle.fleet?.find((u) => u.slot === battle.slot)?.given || [])],
        // battleconst.lua UltimateBonus.GunnerCountMod, on a max-star GNR hull.
        barrageCounterMod: ship.lb_bonus === 'GNR' ? 2 : 1,
        allyCount: 6,
        ...battle,
        enemyDistances: TRACE_DISTANCES[fleetSlot < MAIN_SLOTS ? 'main' : 'vanguard'],
    };
    // BEFORE the barrage block: weaponEvents spaces a weapon's salvos by its own reloadMax, so a barrage
    // triggered by 주포 발사 would otherwise be paced against the unmodified cadence.
    _applyWeaponModifiers(air ? [...weapons, air] : weapons, damageBuffs && damageBuffs.weaponMods, unit.equipLabels);
    const cut = air && launches.length ? launchCut(ship) * airReloadMax : 0;
    if (cut) for (const d of [...weapons.filter((w) => w.plane), air]) _cutByLaunches(d, stats.reload, cut, launches);
    _queueGuns(weapons, stats.reload, window);

    const graph = getGraph();
    const inGraph = (id) => !!graph?.b?.[String(id)];
    const liveIds = [ship, useRetrofit, slotConfig.fate !== false, spSkillUpgradePairs(slotConfig.spWeapon, getSPWeaponById), graph];
    const liveBarrageIds = activeBarrageSkillIds(...liveIds);
    const ownIds = expandBarrageSkillIds(ship, liveBarrageIds, inGraph);
    const skillIds = ownIds.concat(unit.spEquipped ? attachedSPBarrageIds(ship, ownIds, graph) : []);
    const row = fleetSlot < MAIN_SLOTS ? 'main' : 'vanguard';
    const burnDeps = { getBarrage, getBullet, getDot, stats, row, hitRate };
    const {
        descriptors, burns, unmodeled, inactive, unmodeledDots: barrageDots,
    } = resolveBarrageDescriptors(skillIds, {
        ...burnDeps,
        graph,
        besideIds: quietSkillIds(...liveIds).filter((id) => !skillIds.includes(id)),
        getWeapon: getWeaponProperty,
        getAircraft: getAircraftTemplate,
        equipped,
        getSkillName: (id) => graph?.b?.[String(id)]?.n || '',
        simCtx: {
            window,
            events: weaponEvents(weapons, stats.reload, window, air, row),
            hitRate,
            unit,
        },
    });

    // After the modifiers, which move both the salvo count and the 숙련도 a burn scales with.
    let unmodeledDots = barrageDots;
    for (const { d, weapon } of fired) {
        if (d.excluded) continue;
        const attached = _weaponBurns(weapon, d, _salvoTimes(d, stats.reload, window), d.label, burnDeps);
        if (attached.includes(null)) unmodeledDots++;
        burns.push(...attached.filter(Boolean));
    }

    // Damage multipliers ride EVERY weapon the ship fires, barrages included — the
    // Lua reads them off the attacker at damage time, not off the weapon.
    const all = weapons.concat(descriptors);

    // 항공 저항 관통 (battleformulas.lua:128) needs `airResistPierceActive`, which ONLY Cloak() raises
    // (battleattr.lua:166), and only CloakShipTypeList hulls get it (battlefleetvo.lua:685). They start
    // cloaked and effectively never lapse. Key on the HULL, never the attribute: 항공전함 carries aircraft and is
    // not a cloak hull.
    if (CLOAK_HULL_TYPES.has(shipType)) {
        for (const d of all) {
            if (d.attackAttribute === 'air') d.airResistPierce = BASE_ARP;
        }
    }
    if (damageBuffs) {
        _applyDamageBuffs(all, damageBuffs);
        _applyCritBonuses(all, damageBuffs.crit || []);
    }
    const strikes = air ? _salvoTimes(air, stats.reload, window).map((s) => s.t) : [];
    return { weapons: all, burns, unmodeled, inactive, unmodeledDots, strikes };
}

export function hasSecondaryReach(ship, useRetrofit, useFate = true) {
    return liveSkillIds(ship, useRetrofit, useFate).some((sid) => SECONDARY_REACH_SKILLS.has(sid));
}

export function activeBarrageSkillIds(ship, useRetrofit, useFate = true, pairs = [], graph = null) {
    const skills = ship?.skill || {};
    const live = liveSkillIds(ship, useRetrofit, useFate);
    return applySPSkillUpgrade(live, pairs, (id) => !!graph?.b?.[id])
        .filter((id, i) => skills[live[i]].weapon_true || reachableWeapons(graph, id).size > 0);
}

/** Her live skills that fire nothing. A barrage can wait for a tag or a count of theirs (세리 글로스 109130, 109140). */
export function quietSkillIds(ship, useRetrofit, useFate = true, pairs = [], graph = null) {
    return applySPSkillUpgrade(liveSkillIds(ship, useRetrofit, useFate), pairs, (id) => !!graph?.b?.[id])
        .filter((id) => graph?.b?.[id] && !reachableWeapons(graph, id).size);
}

/**
 * `attached_weapon_skill_id` REPEATS once per enhancement level with a descending cooldown: dedupe by id and
 * ignore `time`.
 * ponytail: ships listing several distinct ids are taken at face value, which over-counts if a pair is really
 * alternative rungs. Needs a KR-text pass to split.
 */
export function attachedSPBarrageIds(ship, ownIds = [], graph = null) {
    const own = ship?.skill || {};
    const seenB = new Set();
    const seenS = new Set();
    for (const id of ownIds) reachableWeapons(graph, id, seenB, seenS);
    const ids = new Set();
    for (const a of ship?.sp_weapon?.attached_weapon_skill_id || []) {
        const id = String(a?.id ?? '');
        if (id && !own[id] && !seenB.has(id) && !seenS.has(id)) ids.add(id);
    }
    return [...ids];
}

/**
 * Swap only when the graph has no buff for the skill's own id. DO NOT WIDEN THIS: an attached id skips
 * supersession, so a dropped rung comes back and resets the shared `countType` counter (위치타·META 801301
 * beside 801302). Ids WITHOUT a graph node fall back to the parent, so 미구현 counts one per skill the player
 * sees.
 */
export function expandBarrageSkillIds(ship, liveIds, hasRecord) {
    const skills = ship?.skill || {};
    const out = [];
    for (const sid of liveIds) {
        const attached = hasRecord(sid)
            ? [] : (skills[sid]?.attached_weapon_skill_id || []);
        const resolved = attached
            .map((a) => String(a?.id ?? ''))
            .filter((id) => id && hasRecord(id));
        out.push(...(resolved.length ? resolved : [sid]));
    }
    return [...new Set(out)];
}

function _buildTarget(targetOpts) {
    if (targetOpts.kind === 'meta' && targetOpts.bossId != null) {
        const boss = getMetaBoss(targetOpts.bossId);
        if (boss) return makeMetaTarget(boss, targetOpts.tier ?? null, targetOpts.overrides || {});
        // Boss data absent (e.g. a share link from an older roster): fall back to a preset, but flag it so
        // the panel can say so.
        const missing = makeTarget(targetOpts.presetKey || 'heavy', targetOpts.overrides || {});
        missing.bossMissing = true;
        return missing;
    }
    return makeTarget(targetOpts.presetKey || 'heavy', targetOpts.overrides || {});
}

/**
 * `ships` must stay POSITIONAL (slots 0–2 are 주력, 3–5 전열): compacting it mis-resolves every
 * vanguard/main/flagship-targeted 지휘 skill. resolvePassiveBuffs expects SHIP DATA OBJECTS (from
 * getShipForSlot), NOT slot configs.
 */
export async function simulateFleetDamage(ships, targetOpts) {
    const target = _buildTarget(targetOpts);
    const techBonuses = calculateFleetTechBonuses();
    const slots = ships || [];
    const fleetShips = slots.map((s, i) => (s && s.gid ? getShipForSlot(s.gid, i) : null));
    const limit = targetOpts.window ?? defaultWindow(targetOpts.kind);
    const window = Math.max(1, limit - BATTLE_START_DELAY);

    const holds = (i, id) => !!fleetShips[i] && livePassiveIds(fleetShips[i], slots[i]).includes(id);
    if (slots.some((_, i) => holds(i, ANTI_AIR_DOWN_SKILL))) target.tags = [...target.tags, ANTI_AIR_DOWN_TAG];
    // 요크타운Ⅱ first: her airstrikes shorten the reloads of the others.
    const order = slots.map((_, i) => i).sort((a, b) => holds(b, LAUNCH_CUT_SKILL) - holds(a, LAUNCH_CUT_SKILL));
    let launches = [];

    const units = fleetUnits(fleetShips, slots, true);
    const bySlot = [];
    const barrageGapsByRef = new Map();
    for (const i of order) {
        const slot = slots[i];
        if (!slot) continue;
        const computed = _computeStatsForSlot(slot, i, fleetShips, techBonuses, slots);
        if (!computed) continue;
        const { ship, stats, damageBuffs } = computed;
        const profile = {
            accuracy: stats.accuracy,
            luck:     stats.luck,
            level:    slot.level || 125,
            reload:   stats.reload,
        };
        const { hitRate } = computeAccuracy(profile, target);
        const { weapons, burns, unmodeled, inactive, unmodeledDots, strikes } =
            resolveShipWeapons(slot, ship, stats, window, damageBuffs, i, hitRate,
                { fleet: units, slot: i, formation: units.find((u) => u.slot === i).formation, targetArmor: target.armorType, targetTags: target.tags }, launches);
        if (holds(i, LAUNCH_CUT_SKILL)) launches = strikes;
        barrageGapsByRef.set(slot.gid, { unmodeled, inactive, unmodeledDots, spEffect: unmodeledSpEffect(slot),
            passives: [...passiveStates(fleetShips, i, slots).values()].filter((s) => s === 'unknown').length });
        bySlot[i] = { ref: slot.gid, profile, weapons, burns };
    }
    const engineShips = bySlot.filter(Boolean);

    const settled = settleBurns(engineShips.flatMap((s) => s.burns), window);
    for (const s of engineShips) s.weapons.push(..._burnRows(s.burns, window));

    const injureFromDots = settled.reduce((sum, { dot, uptime }) => sum + (dot.inj || 0) * uptime / window, 0);
    if (injureFromDots) {
        target.injureFromDots = injureFromDots;
        target.injureRatio = (target.injureRatio || 0) + injureFromDots;
    }

    const full = simulateFleet(engineShips, target, { window });
    const clearCheck = computeClearCheck({
        damageAt: full.damageAt,
        bossHp: target.hp,
        timeLimit: limit,
        startDelay: BATTLE_START_DELAY,
    });

    const killAt = clearCheck.clears
        ? Math.max(1, clearCheck.ttkSeconds - BATTLE_START_DELAY)
        : window;
    const sim = killAt < window ? simulateFleet(engineShips, target, { window: killAt }) : full;

    for (const s of sim.perShip) {
        const gaps = barrageGapsByRef.get(s.ref) || {};
        s.unmodeledBarrages = gaps.unmodeled || 0;
        s.inactiveBarrages = gaps.inactive || 0;
        s.unmodeledDots = gaps.unmodeledDots || 0;
        s.unmodeledSpEffect = !!gaps.spEffect;
        s.uncheckedPassives = gaps.passives || 0;
    }
    return { ...sim, target, clearCheck, timeLimit: limit };
}

function _computeStatsForSlot(slot, slotIndex, fleetShips, techBonuses, slots) {
    const ship = fleetShips[slotIndex];
    if (!ship) return null;

    const passiveBuffs = resolvePassiveBuffs(ship, fleetShips, slotIndex, slots);

    const res = calculateShipStats(slot, techBonuses, passiveBuffs, ship);
    if (!res) return null;
    return {
        ship,
        stats: res.stats,
        damageBuffs: {
            ...sumDamageBuffs([...passiveBuffs, ...equipDamageBuffs(slot)]),
            scoped: scopedDamageBuffs(passiveBuffs),
            weaponMods: sumWeaponModifiers(passiveBuffs),
            crit: sumCritBonuses(passiveBuffs),
        },
    };
}
