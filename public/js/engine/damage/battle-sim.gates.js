/**
 * A key missing here silently PASSES: the cast fires on an unevaluated condition with no note. Decide what a
 * new key means before adding it.
 */
export const KNOWN_GATE_KEYS = new Set([
  'check_target', 'minTargetNumber', 'maxTargetNumber', 'check_weapon',
  // The graph carries it as a per-type KEEP arg, so the published-graph test cannot see it; the 숙련도 install
  // gates do emit it.
  'minWeaponNumber', 'maxWeaponNumber', 'type', 'index', 'label', 'ship_tag_list', 'ship_type_list',
  'nationality', 'hpUpperBound', 'hpLowerBound', 'hpOutInterval', 'hpSigned',
  'check_spweapon', 'exceptCaster', 'streakRange', 'effectAttachData', 'armor_type',
  'weapon_group',
  'group', 'bulletTrigger', 'posts', 'range',
]);

/**
 * `group` and `bulletTrigger` need no branch in evalGate (battlebuffcastskill.lua). `group`: a cast
 * suppresses itself when another live effect on the target shares its `group.id` at a HIGHER `group.level`;
 * not modelled. `bulletTrigger` names the bullet event that invokes castSkill: when it fires, not whether.
 */

const UNKNOWN_KEYS = [
  'fleetAttr', 'fleetAttrConsume', 'fleetAttrDelta', 'stack_require', 'killer', 'damageReason', 'deathCause', 'dungeonTypeList',
  'attrCompare', 'attrInterval', 'attrLowerBound', 'attrUpperBound', 'targetMaxHPRatio',
  'be_hit_condition', 'cloak', 'check_target_gap', 'weaponType',
  // onFoeAircraftDying (battlebuffeffect.lua): the shot-down aircraft must be inside the fleet's AA weapon
  // range, which is spatial state.
  'inside',
];
for (const k of [...UNKNOWN_KEYS, 'fleetPos']) KNOWN_GATE_KEYS.add(k);

const ENEMY_TOKENS = new Set([
  'TargetAllHarm', 'TargetHarm', 'TargetHarmRandom', 'TargetHarmNearest',
  'TargetLowestHP', 'TargetHighestHP', 'TargetHighestHPRatio', 'TargetHPCompare',
  'TargetAttrCompare', 'TargetShipArmor',
]);

/** Marks an enemy gets for its hull type alone: 프랭클린's buff_151068. */
const HULL_MARKS = { FranklinSP: ['T_5', 'T_6', 'T_7'] };

/**
 * Marks the ship's own shot leaves on the enemy just before she asks for them: 모가도르's slash (buff_17945).
 * ponytail: its 절창 (`crack`, 12 seconds of every 12) counts from the start, the first slash comes at 12 seconds.
 */
const OWN_MARKS = new Set(['MJDE1AIM', 'crack']);

const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

function _matchCount(a, unit, tags) {
  if (arr(a.ship_tag_list).length) {
    return arr(a.ship_tag_list).some((t) => tags.has(String(t))) ? 1 : 0;
  }
  if (arr(a.ship_type_list).length) {
    return arr(a.ship_type_list).includes(unit.shipType) ? 1 : 0;
  }
  if (arr(a.nationality).length) {
    return arr(a.nationality).includes(unit.nationality) ? 1 : 0;
  }
  if (a.armor_type != null) return a.armor_type === unit.targetArmor ? 1 : 0;
  return Math.max(0, (unit.allyCount || 1) - (a.exceptCaster ? 1 : 0));
}

/**
 * battletargetchoise.lua, token by token: each one starts the list or narrows what the token before it left.
 * `null` = a token the composition cannot answer. `unit.fleet` holds the occupied slots in order. `tags` are the
 * live ones of `unit` herself; the others keep those of the battle start.
 */
export function fleetCount(a, unit, tags = null) {
  const inFleet = (list) => list || unit.fleet;
  const allies = (list) => inFleet(list).filter((m) => !a.exceptCaster || m.slot !== unit.slot);
  const types = arr(a.ship_type_list);
  const nations = arr(a.nationality);
  const wanted = arr(a.ship_tag_list).map(String);
  const main = (m) => m.slot < 3;
  const at = (post) => unit.fleet.filter((m) => m.formation === `on${post}`);
  const tagsOf = (m) => (tags && m.slot === unit.slot ? tags : m.tags);
  const STEPS = {
    TargetSelf: () => unit.fleet.filter((m) => m.slot === unit.slot),
    TargetAllHelp: allies,
    // The enemies too in the game, but the data always narrows it to one side.
    TargetEntityUnit: () => unit.fleet,
    TargetNationality: (list) => inFleet(list).filter((m) => nations.includes(m.nationality)),
    TargetNationalityFriendly: (list) => (list || allies()).filter((m) => nations.includes(m.nationality)),
    TargetShipType: (list) => inFleet(list).filter((m) => types.includes(m.shipType)),
    TargetShipTypeFriendly: (list) => (list || allies()).filter((m) => types.includes(m.shipType)),
    TargetShipTag: (list) => inFleet(list).filter((m) => wanted.some((t) => tagsOf(m).has(t))),
    TargetPlayerVanguardFleet: (list) => inFleet(list).filter((m) => !main(m)),
    TargetPlayerMainFleet: (list) => inFleet(list).filter(main),
    TargetPlayerFlagShip: () => at('FlagShip'),
    TargetPlayerLeaderShip: () => at('Leader'),
    TargetFleetIndex: () => at(a.fleetPos),
  };
  let list;
  for (const token of arr(a.check_target)) {
    if (!STEPS[token]) return null;
    list = STEPS[token](list);
  }
  return list.length;
}

/**
 * With `unit.fleet` a `check_target` counts the real fleet. Without it only the ship itself is known.
 */
export function evalGate(a, unit, tags) {
  if (!a) return true;
  for (const k of UNKNOWN_KEYS) if (a[k] != null) return 'unknown';
  // TargetFleetIndex's slot selector: usually ANOTHER ship, and a lone unit knows only its own post.
  if (a.fleetPos != null && !unit.fleet) return 'unknown';

  // The 진형 post the ship has to hold (`formationTrigger`).
  if (a.posts && !a.posts.includes(unit.formation)) return false;

  if (a.check_spweapon && !unit.spEquipped) return false;

  // battlebuffcastskill.lua GetWinningStreak: `lo <= DefeatCount < hi`.
  if (a.streakRange && !(a.streakRange[0] <= 0 && 0 < a.streakRange[1])) return false;

  // What is left of the holder's shield as it is removed: unhit, so "> 0". BattleBuffRecordShield counts
  // absorbed damage, a different question: unknown.
  for (const c of arr(a.effectAttachData)) {
    if (c === 'BattleBuffShield<=0') return false;
    if (c !== 'BattleBuffShield>0') return 'unknown';
  }

  if (a.hpUpperBound != null || a.hpLowerBound != null) {
    const up = a.hpUpperBound != null ? a.hpUpperBound : 1;
    const lo = a.hpLowerBound != null ? a.hpLowerBound : 0;
    // Literal from hpIntervalRequire (battlebuffeffect.lua:703): two independent NON-STRICT comparisons, not
    // the negation of the in-interval test. They differ exactly at hp === up or hp === lo.
    const ok = a.hpOutInterval ? (up <= 1 || 1 <= lo) : (1 <= up && lo <= 1);
    if (!ok) return false;
  }

  if (a.check_weapon) {
    const types = arr(a.type);
    const slots = arr(a.index);
    const groups = arr(a.weapon_group);
    const labels = arr(a.label).map(String);
    const equipLabels = unit.equipLabels || [];
    let n = 0;
    for (let i = 0; i < (unit.equipTypes || []).length; i++) {
      if (!unit.equipTypes[i]) continue;
      if (groups.length && !groups.includes((unit.equipIds || [])[i])) continue;
      if (slots.length && !slots.includes(i + 1)) continue;
      if (types.length && !types.includes(unit.equipTypes[i])) continue;
      if (labels.length && !labels.every((t) => (equipLabels[i] || []).includes(t))) continue;
      n += 1;
    }
    if (n < (a.minWeaponNumber || 0)) return false;
    if (a.maxWeaponNumber != null && n > a.maxWeaponNumber) return false;
  }

  if (a.check_target) {
    const tokens = arr(a.check_target);
    if (tokens.length === 1 && tokens[0] === 'TargetHarmNearest' && a.range != null
        && unit.enemyDistances?.length && !arr(a.ship_tag_list).length) {
      const met = unit.enemyDistances.filter((d) => {
        const n = d < a.range ? 1 : 0;
        return n >= (a.minTargetNumber || 0) && n <= (a.maxTargetNumber ?? Infinity);
      }).length / unit.enemyDistances.length;
      return met === 1 ? true : met === 0 ? false : met;
    }
    const headCount = tokens[0] === 'TargetAllHarm' && (tokens.length === 1 && !arr(a.ship_tag_list).length
      || arr(a.ship_tag_list).some((t) => OWN_MARKS.has(t)));
    const armor = tokens.includes('TargetShipArmor') && tokens.includes('TargetSelf')
      && a.armor_type != null && unit.targetArmor != null;
    if (!headCount && !armor && tokens.some((t) => ENEMY_TOKENS.has(t))) return 'unknown';
    // Any other tag asked of the enemy comes from a hit or its HP, and reads as absent.
    const foe = tokens.includes('TargetAllFoe')
      && new Set([...OWN_MARKS, ...Object.keys(HULL_MARKS).filter((mark) => HULL_MARKS[mark].some((t) => unit.targetTags?.includes(t)))]);
    const n = headCount ? 1 : unit.fleet && !armor && !foe ? fleetCount(a, unit, tags) : _matchCount(a, unit, foe || tags);
    if (n === null) return 'unknown';
    if (n < (a.minTargetNumber || 0)) return false;
    if (a.maxTargetNumber != null && n > a.maxTargetNumber) return false;
    return true;
  }

  if (a.armor_type != null) return 'unknown';

  // Without check_target these keys do NOT gate the cast: castSkill casts anyway, and they filter who
  // RECEIVES the buff. A one-ship sim cannot say whether that is this ship. Never return `false` here: the
  // weapons (사우스다코타 11011, 하쿠호 151541) would vanish with no note.
  if (arr(a.ship_tag_list).length || arr(a.ship_type_list).length || arr(a.nationality).length) {
    return 'unknown';
  }
  return true;
}
