import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { areaHits, barrageHitShare, flightTime, hitsPerBullet, splitShellHits } from '../../public/js/engine/damage/bullet-hits.js';
import { barrageBulletCount, attackAttributeKey, resolveWeaponDescriptors, effectiveProficiency, weaponEvents, activeBarrageSkillIds, quietSkillIds, cadenceLabel, resolveBarrageDescriptors, attachedSPBarrageIds } from '../../public/js/simulators/fleet-sim.damage.js';
import { formationTrigger } from '../../public/js/simulators/fleet-sim.calc.js';
import { mergeWeaponWithBase } from '../../public/js/simulators/fleet-sim.data.js';
import { hasFateSimulation } from '../../public/js/simulators/fleet-sim.skills.js';

const approxArr = (a, b, eps = 1e-9) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < eps);

const barrageMap = {
  1: { primal_repeat: 0, senior_repeat: 0 },           // 1 bullet
  8: { primal_repeat: 1, senior_repeat: 2 },           // (1+1)*(2+1) = 6 bullets
};
const bulletMap = {
  1400: { damage_type: [1.0, 0.8, 0.5], ammo_type: 1 },
};
const getBarrage = (id) => barrageMap[id] || null;
const getBullet = (id) => bulletMap[id] || null;

test('barrageBulletCount sums (primal+1)*(senior+1) across barrage_ID', () => {
  assert.equal(barrageBulletCount([1], getBarrage), 1);
  assert.equal(barrageBulletCount([8], getBarrage), 6);
  assert.equal(barrageBulletCount([1, 8], getBarrage), 7);
  assert.equal(barrageBulletCount([], getBarrage), 0);
});

test('attackAttributeKey maps 1/2/4; excludes anti-air(3)/anti-sub(5)', () => {
  assert.equal(attackAttributeKey(1), 'cannon');
  assert.equal(attackAttributeKey(2), 'torpedo');
  assert.equal(attackAttributeKey(4), 'air');
  assert.equal(attackAttributeKey(3), null);
  assert.equal(attackAttributeKey(5), null);
});

test('resolveWeaponDescriptors builds a full descriptor; yields none for anti-air', () => {
  const weapon = {
    damage: 45, corrected: 110, attack_attribute: 1, attack_attribute_ratio: 100,
    reload_max: 240, barrage_ID: [8], bullet_ID: [1400],
  };
  const stats = { firepower: 500, torpedo: 300, aviation: 0 };
  const [{ d, weapon: src }] = resolveWeaponDescriptors(weapon, stats, { getBarrage, getBullet, label: '주포' });
  assert.equal(src, weapon);
  assert.equal(d.attackAttribute, 'cannon');
  assert.equal(d.stat, 500);
  assert.equal(d.damage, 45);
  assert.equal(d.corrected, 110);
  assert.equal(d.ratio, 100);
  assert.equal(d.bulletsPerSalvo, 6);
  assert.deepEqual(d.damageType, [1.0, 0.8, 0.5]);
  assert.equal(d.ammoType, 1);
  assert.equal(d.reloadMax, 240);
  assert.equal(d.label, '주포');

  const aa = resolveWeaponDescriptors({ ...weapon, attack_attribute: 3 }, stats, { getBarrage, getBullet });
  assert.deepEqual(aa, []);
});

test('resolveWeaponDescriptors applies mountCount (포좌) and potential (efficiency); defaults to 1', () => {
  const weapon = {
    damage: 45, corrected: 110, attack_attribute: 1, attack_attribute_ratio: 100,
    reload_max: 240, barrage_ID: [8], bullet_ID: [1400],   // barrage 8 → 6 bullets/wave
  };
  const stats = { firepower: 500, torpedo: 300, aviation: 0 };
  const [{ d }] = resolveWeaponDescriptors(weapon, stats, { getBarrage, getBullet, mountCount: 3, potential: 2 });
  assert.equal(d.bulletsPerSalvo, 18);   // 6 × 3 mounts
  assert.equal(d.potential, 2);
  const [{ d: d1 }] = resolveWeaponDescriptors(weapon, stats, { getBarrage, getBullet });
  assert.equal(d1.bulletsPerSalvo, 6);
  assert.equal(d1.potential, 1);
});

test('mergeWeaponWithBase: leaf overrides base, inherits attack_attribute/barrage/bullet', () => {
  const wp = {
    100: { id: 100, attack_attribute: 1, attack_attribute_ratio: 100, corrected: 120, barrage_ID: [8], bullet_ID: [1400], damage: 10, reload_max: 999 },
    100123: { base: 100, id: 100123, damage: 50, reload_max: 200 },
  };
  const get = (id) => wp[id] || null;
  const m = mergeWeaponWithBase(wp[100123], get);
  assert.equal(m.attack_attribute, 1);
  assert.deepEqual(m.barrage_ID, [8]);
  assert.deepEqual(m.bullet_ID, [1400]);
  assert.equal(m.attack_attribute_ratio, 100);
  assert.equal(m.damage, 50);
  assert.equal(m.reload_max, 200);
  assert.equal(m.corrected, 120);
});

test('mergeWeaponWithBase: leaf corrected wins when present', () => {
  const wp = {
    100: { id: 100, attack_attribute: 1, corrected: 120, damage: 10 },
    100123: { base: 100, id: 100123, damage: 50, corrected: 135 },
  };
  const m = mergeWeaponWithBase(wp[100123], (id) => wp[id] || null);
  assert.equal(m.corrected, 135);
});

test('mergeWeaponWithBase: follows a multi-level base chain', () => {
  const wp = {
    100: { id: 100, attack_attribute: 2, barrage_ID: [1], bullet_ID: [9], damage: 5 },
    200: { base: 100, id: 200, damage: 20 },                  // mid (sparse)
    300: { base: 200, id: 300, damage: 80, reload_max: 150 }, // leaf (sparse)
  };
  const m = mergeWeaponWithBase(wp[300], (id) => wp[id] || null);
  assert.equal(m.attack_attribute, 2);
  assert.deepEqual(m.barrage_ID, [1]);
  assert.equal(m.damage, 80);
  assert.equal(m.reload_max, 150);
});

test('mergeWeaponWithBase: no base → returned unchanged', () => {
  const w = { id: 1, attack_attribute: 1, damage: 5 };
  assert.equal(mergeWeaponWithBase(w, () => null), w);
});

test('effectiveProficiency: MLB base + retrofit deltas only when toggle on (Nevada)', () => {
  const ship = {
    equipment_proficiency: [1.3, 2, 1],
    retrofit: { bonus: { equipment_proficiency_1: 0.05, equipment_proficiency_2: 0.15 } },
  };
  assert.ok(approxArr(effectiveProficiency(ship, true), [1.35, 2.15, 1]));
  assert.deepEqual(effectiveProficiency(ship, false), [1.3, 2, 1]);
});

test('effectiveProficiency: missing data / no retrofit defaults to ×1', () => {
  assert.deepEqual(effectiveProficiency({}, true), [1, 1, 1]);
  assert.deepEqual(effectiveProficiency({ equipment_proficiency: [1.2] }, true), [1.2, 1, 1]);
});

test('activeBarrageSkillIds drops the superseded rung of an upgrade chain', () => {
  const dewey = { skill: {
    12000: { id: 12000, upgrade: null, downgrade: null, requirement: 'Default', weapon_true: false },
    20011: { id: 20011, upgrade: 20012, downgrade: null, requirement: 'Limit Break 1', weapon_true: true },
    20012: { id: 20012, upgrade: null, downgrade: 20011, requirement: 'Limit Break 3', weapon_true: true },
  } };
  assert.deepEqual(activeBarrageSkillIds(dewey, false), ['20012']);
});

test('activeBarrageSkillIds keeps a base rung whose upgrade the ship does not list', () => {
  const ship = { skill: {
    30011: { id: 30011, upgrade: 30012, downgrade: null, requirement: 'Limit Break 1', weapon_true: true },
  } };
  assert.deepEqual(activeBarrageSkillIds(ship, false), ['30011']);
});

test('activeBarrageSkillIds gates a Retrofit skill on the retrofit toggle', () => {
  const ship = { skill: {
    40010: { id: 40010, upgrade: null, downgrade: null, requirement: 'Retrofit', weapon_true: true },
    40020: { id: 40020, upgrade: null, downgrade: null, requirement: 'Limit Break 3', weapon_true: true },
  } };
  assert.deepEqual(activeBarrageSkillIds(ship, false), ['40020']);
  assert.deepEqual(activeBarrageSkillIds(ship, true).sort(), ['40010', '40020']);
});

test('activeBarrageSkillIds keeps the base rung when its successor is Retrofit-gated and the toggle is off (엘드릿지)', () => {
  const ship = { skill: {
    29022: { id: 29022, upgrade: 29023, downgrade: null, requirement: 'Limit Break 3', weapon_true: true },
    29023: { id: 29023, upgrade: null, downgrade: 29022, requirement: 'Retrofit', weapon_true: true },
  } };
  assert.deepEqual(activeBarrageSkillIds(ship, false), ['29022']);
  assert.deepEqual(activeBarrageSkillIds(ship, true), ['29023']);
});

test('the 운명 toggle swaps a barrage between its base and fate rung (드레이크)', () => {
  const drake = { skill: {
    19300: { id: 19300, upgrade: 18300, downgrade: null, requirement: 'Default', weapon_true: true },
    18300: { id: 18300, upgrade: null, downgrade: 19300, requirement: 'Fate Simulation 3', weapon_true: true },
  } };
  assert.deepEqual(activeBarrageSkillIds(drake, false, true), ['18300']);
  assert.deepEqual(activeBarrageSkillIds(drake, false, false), ['19300']);
  assert.deepEqual(activeBarrageSkillIds(drake, false), ['18300'], 'fate defaults to max');
  assert.equal(hasFateSimulation(drake), true);
  assert.equal(hasFateSimulation({ skill: { 19300: { requirement: 'Default' } } }), false);
});

test('a barrage hears a gun or a torpedo when it leaves, not at the start of the battle', () => {
  const at = (d) => weaponEvents([{ slotIndex: 0, attackAttribute: 'cannon', ...d }], 100, 20)
    .map((e) => [Math.round(e.t), e.names.filter((n) => n !== 'onWeaponSteday').join()]);
  const gun = { weaponType: 23, reloadMax: 1200, startsOnCooldown: true };   // 8 seconds
  const both = 'onChargeWeaponFire,onChargeWeaponReady';
  assert.deepEqual(at(gun), [[8, both], [16, both]]);
  // A loaded gun fires at once, but no reload ended there.
  assert.deepEqual(at({ ...gun, readySalvos: 1 }), [[0, 'onChargeWeaponFire'], [8, both], [16, both]]);
  // Each tube is a launch of its own (시만토: "어뢰 공격을 2회 실시할 때마다").
  const tubes = at({ weaponType: 16, reloadMax: 1200, startsOnCooldown: true, mounts: 2 });
  assert.deepEqual(tubes.map(([t]) => t), [8, 8, 16, 16]);
  // The mounts of a 전함 주포 are one salvo. Each mount of the other guns is a shot of its own (클리블랜드, timed in the game).
  assert.equal(at({ ...gun, mounts: 3 }).length, 2);
  assert.deepEqual(at({ weaponType: 2, reloadMax: 1200, mounts: 2, shots: [0, 1, 8, 9] }), [[0, 'onFire'], [1, 'onFire'], [8, 'onFire'], [9, 'onFire']]);
});

test('a salvo says how many of its shells reach the boss, and after how long', () => {
  const events = (d, row) => weaponEvents([{ slotIndex: 0, attackAttribute: 'cannon', reloadMax: 1200, velocity: 4, ...d }], 100, 9, null, row);
  const shells = (d) => events(d).map((e) => e.shells);
  assert.deepEqual(shells({ weaponType: 23, mounts: 3, bulletsPerSalvo: 9 }), [9, 9], 'a 전함 주포 fires all of its mounts at once');
  assert.deepEqual(shells({ weaponType: 2, mounts: 2, bulletsPerSalvo: 8, shots: [0, 1] }), [4, 4], 'each mount is a shot of its own');
  assert.deepEqual(shells({ weaponType: 16, mounts: 2, bulletsPerSalvo: 10, startsOnCooldown: true }), [5, 5], 'and so is each tube');
  assert.deepEqual(shells({ weaponType: 2, mounts: 1, bulletsPerSalvo: 4, shots: [0], excluded: true }), [0], 'out of range of the boss');
  // 24 units a second for a torpedo of velocity 4, over the middle of the distances.
  const [front] = events({ weaponType: 16, mounts: 1, bulletsPerSalvo: 5 });
  assert.equal(front.weaponType, 16);
  assert.ok(Math.abs(front.flight - 42.5 / 24) < 0.01 && Math.abs(events({ weaponType: 16, mounts: 1, bulletsPerSalvo: 5 }, 'main')[0].flight - 97.5 / 24) < 0.01);
  assert.ok(flightTime(0.1, 'vanguard') < 10, 'a shell that starts slow speeds up');
});

test('weaponEvents emits ONE event per salvo carrying every name that salvo raises', () => {
  // slotIndex is 0-based on the descriptor and 1-based on the event, matching the
  // game's own `index` on a BattleBuffCount.
  const events = weaponEvents([
    { slotIndex: 0, weaponType: 23, reloadMax: 240, cycleExtra: 0, attackAttribute: 'cannon' },  // 전함 주포
    { slotIndex: 1, weaponType: 3, reloadMax: 480, cycleExtra: 0, attackAttribute: 'torpedo' },
    { slotIndex: 2, weaponType: 2, reloadMax: 240, cycleExtra: 0, attackAttribute: 'cannon' },   // 부포
    { slotIndex: null, reloadMax: 240, cycleExtra: 0, attackAttribute: 'air' },
  ], 150, 90, { plane: true, startsOnCooldown: true, reloadMax: 240 });

  const slot1 = events.filter((e) => e.slot === 1);
  const slot2 = events.filter((e) => e.slot === 2);
  const slot3 = events.filter((e) => e.slot === 3);
  const air = events.filter((e) => e.attr === 'air');
  assert.ok(slot1.length > slot2.length, 'the faster weapon must fire more often');
  assert.deepEqual(slot1[0].names, ['onChargeWeaponFire', 'onChargeWeaponReady', 'onWeaponSteday']);
  assert.deepEqual(slot2[0].names, ['onTorpedoWeaponFire', 'onWeaponSteday']);
  assert.deepEqual(slot3[0].names, ['onFire', 'onWeaponSteday']);
  const missile = weaponEvents([{ slotIndex: 0, weaponType: 31, reloadMax: 240, cycleExtra: 0, attackAttribute: 'torpedo' }], 150, 90, 0);
  assert.deepEqual(missile[0].names, ['onManualMissileFire', 'onManualMissileReady', 'onWeaponSteday']);
  const auto = weaponEvents([{ slotIndex: 0, weaponType: 32, reloadMax: 240, cycleExtra: 0, attackAttribute: 'torpedo' }], 150, 90, 0);
  assert.deepEqual(auto[0].names, ['onFire', 'onWeaponSteday']);
  assert.equal(air.length, slot1.length - air.length - 1, 'the airstrike opens one cycle in, never at t=0');
  // slot 1 is what the KR-text acceptance gate emits for an air event; production and the gate must not
  // disagree about the event shape.
  assert.equal(air[0].slot, 1);
  // A descriptor with no slot is the air ordnance, which the airstrike schedule owns.
  assert.equal(weaponEvents([{ slotIndex: null, reloadMax: 240, cycleExtra: 0 }], 150, 90, 0).length, 0);
});

test('cadenceLabel renders Korean from the simulated row trigger', () => {
  assert.equal(cadenceLabel({ trigger: 'onBattleBuffCount', countTarget: 15, slot: 1, slots: [1], period: 24 }), '주포 15회마다');
  assert.equal(cadenceLabel({ trigger: 'onBattleBuffCount', countTarget: 10, slot: 2, slots: [2], period: 24 }), '10회 발사마다');
  assert.equal(cadenceLabel({ trigger: 'onBattleBuffCount', countTarget: 8, slot: 1, slots: [1, 3], period: 24 }), '8회 발사마다');
  assert.equal(cadenceLabel({ trigger: 'onBattleBuffCount', countTarget: 8, slots: [2], hits: true, period: 24 }), '8회 명중마다');
  assert.equal(cadenceLabel({ trigger: 'onBattleBuffCount', countTarget: 8, slots: [1], hits: true, period: 24 }), '주포 8회 명중마다');
  // The count is of marks on the enemy, or the hits only start it (르 테리블, 인디애나).
  assert.equal(cadenceLabel({ trigger: 'onBattleBuffCount', countTarget: 4, hits: true, period: 0 }), '명중 누적 시');
  assert.equal(cadenceLabel({ trigger: 'onAttach', hits: true, period: 0, first: 12 }), '명중 누적 시');
  assert.equal(cadenceLabel({ trigger: 'onUpdate', period: 20, first: 20 }), '20초마다');
  assert.equal(cadenceLabel({ trigger: 'onUpdate', period: 20, first: 5 }), '5초 후 20초마다');
  assert.equal(cadenceLabel({ trigger: 'onAttach', period: 0, first: 0.3 }), '전투 시작 시');
  assert.equal(cadenceLabel({ trigger: 'onAttach', period: 0, first: 42 }), '42초 후');
  assert.equal(cadenceLabel({ trigger: 'onAttach', period: 20, first: 20 }), '20초마다');
  assert.equal(cadenceLabel({ trigger: 'onFire', period: 12, first: 12 }), '발사 시 (재사용 12.0초)');
  assert.equal(cadenceLabel({ trigger: 'onFire', period: 0, first: 3 }), '발사 시');
  assert.equal(cadenceLabel({ trigger: 'onTorpedoWeaponFire', period: 0, first: 20 }), '어뢰 발사 시');
  assert.equal(cadenceLabel({ trigger: 'onAllInStrike', period: 0, first: 12 }), '항공 공격 시');
  assert.equal(cadenceLabel({ trigger: 'onStartGame', period: 0, first: 0 }), '전투 시작 시');
  assert.equal(cadenceLabel({ trigger: 'onAttach', period: 0, first: 0 }), '전투 시작 시');
  assert.equal(cadenceLabel(null), '');
});

const countGraph = {
  b: {
    29081: { e: [
      { ty: 'BattleBuffCount', tr: ['onFire'], a: { countType: 29080, countTarget: 15, index: [1] } },
      { ty: 'BattleBuffCastSkill', tr: ['onBattleBuffCount'], a: { skill_id: 29081, countType: 29080 } },
    ] },
    // A gate the sim cannot evaluate: the cast is blocked and the ROOT is disclosed.
    99999: { e: [
      { ty: 'BattleBuffCastSkill', tr: ['onStartGame'], a: { skill_id: 99999, fleetAttr: 'ammo' } },
    ] },
    // Reads fine, fires on a torpedo this loadout does not carry.
    88888: { e: [
      { ty: 'BattleBuffCastSkill', tr: ['onTorpedoWeaponFire'], a: { skill_id: 29081 } },
    ] },
    // Fires a live barrage AND hides an onSink death-rattle the sim never raises.
    77777: { e: [
      { ty: 'BattleBuffCastSkill', tr: ['onStartGame'], a: { skill_id: 29081 } },
      { ty: 'BattleBuffCastSkill', tr: ['onSink'], a: { skill_id: 99999 } },
    ] },
    66666: { e: [
      { ty: 'BattleBuffCastSkill', tr: ['onStartGame'], a: { skill_id: 66666 } },
      { ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 66666, time: 30 } },
    ] },
  },
  s: {
    29081: { e: [{ ty: 'BattleSkillFire', a: { weapon_id: 900 } }] },
    99999: { e: [{ ty: 'BattleSkillFire', a: { weapon_id: 901 } }] },
    66666: { e: [{ ty: 'BattleSkillFire', a: { weapon_id: 902 } }] },
  },
};

const barrageWeapons = {
  900: { damage: 30, corrected: 100, attack_attribute: 1, attack_attribute_ratio: 80,
         reload_max: 0, barrage_ID: [8], bullet_ID: [1400] },
  901: { damage: 30, corrected: 100, attack_attribute: 1, attack_attribute_ratio: 80,
         reload_max: 0, barrage_ID: [8], bullet_ID: [1400] },
  902: { damage: 30, corrected: 100, attack_attribute: 1, attack_attribute_ratio: 80,
         reload_max: 0, barrage_ID: [8], bullet_ID: [1401] },
};

const gunEvery3 = (window = 90) => {
  const out = [];
  for (let t = 3; t <= window; t += 3) {
    out.push({ t, names: ['onFire', 'onChargeWeaponFire', 'onChargeWeaponReady', 'onWeaponSteday'],
      slot: 1, attr: 'cannon' });
  }
  return out;
};

const simDeps = (over = {}) => ({
  graph: countGraph,
  getWeapon: (id) => barrageWeapons[id] || null,
  getBarrage,
  getBullet,
  getSkillName: (id) => ({ 29081: '전탄 발사 - 재블린I' }[id] || ''),
  stats: { firepower: 500, torpedo: 0, aviation: 0 },
  simCtx: {
    window: 90,
    events: gunEvery3(),
    unit: { equipTypes: [1, 6, 8], nationality: 1, shipType: 1, spEquipped: false, allyCount: 6, tags: [] },
  },
  ...over,
});

test('resolveBarrageDescriptors builds one descriptor per fired weapon and discloses the rest', () => {
  const { descriptors, unmodeled, inactive } = resolveBarrageDescriptors(['29081', '99999'], simDeps());
  assert.equal(descriptors.length, 1);
  assert.equal(descriptors[0].activations, 2, '30 salvos over the window, one barrage every 15');
  assert.equal(descriptors[0].potential, 1, 'a barrage is not equipment — no proficiency');
  assert.equal(descriptors[0].cycleExtra, 0, 'a barrage has no gun fire cycle');
  assert.equal(descriptors[0].label, '탄막 · 전탄 발사 - 재블린I');
  assert.equal(descriptors[0].cadence, '주포 15회마다');
  assert.equal(descriptors[0].activationWindow, 90);
  assert.equal(unmodeled, 1, 'the fleetAttr gate is unevaluable, so its root is disclosed');
  assert.equal(inactive, 0);
});

test('resolveBarrageDescriptors counts a zero-activation barrage apart from a disclosed one', () => {
  const { descriptors, unmodeled, inactive } = resolveBarrageDescriptors(['88888', '99999'], simDeps());
  assert.deepEqual(descriptors, []);
  assert.equal(inactive, 1, 'the torpedo trigger read fine; this loadout just never raises it');
  assert.equal(unmodeled, 1, 'only the unevaluable gate is disclosed');
});

test('resolveBarrageDescriptors discloses a root the graph has no node for', () => {
  const { descriptors, unmodeled, inactive } = resolveBarrageDescriptors(['12345'], simDeps());
  assert.deepEqual(descriptors, []);
  assert.equal(unmodeled, 1, 'no node = the condition was never read = 미구현');
  assert.equal(inactive, 0, 'and it must NOT claim the condition read and came out false');
});

test('resolveBarrageDescriptors counts a root unmodeled when every weapon it fired fails to resolve', () => {
  const { descriptors, unmodeled } = resolveBarrageDescriptors(['29081'], simDeps({ getWeapon: () => null }));
  assert.deepEqual(descriptors, []);
  assert.equal(unmodeled, 1);
});

test('resolveBarrageDescriptors suppresses the zero-row note when a sibling fired the same weapons', () => {
  const graph = {
    b: {
      // Cleansed at t=0 by the sibling's cast, so this root never reaches its own cast.
      14170: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 14170, time: 20 } }] },
      14171: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onStartGame'], a: { skill_id: 14170 } }] },
      14172: { e: [{ ty: 'BattleBuffCleanse', tr: ['onAttach'], a: { buff_id_list: [14170] } }] },
    },
    s: { 14170: { e: [{ ty: 'BattleSkillFire', a: { weapon_id: 900 } },
      { ty: 'BattleSkillAddBuff', a: { buff_id: 14172 } }] } },
  };
  const out = resolveBarrageDescriptors(['14170', '14171'], simDeps({ graph }));
  assert.equal(out.descriptors.length, 1, 'the sibling carries the barrage');
  assert.equal(out.inactive, 0, 'no note beside a row that IS this root barrage');
  assert.equal(out.unmodeled, 0);

  const alone = resolveBarrageDescriptors(['88888'], simDeps());
  assert.equal(alone.inactive, 1);
});

test('a root that fires AND hides an unraisable branch still gets its 미구현 note', () => {
  const { descriptors, unmodeled, inactive } = resolveBarrageDescriptors(['77777'], simDeps());
  assert.equal(descriptors.length, 1, 'the live half still contributes its row');
  assert.equal(unmodeled, 1, 'the onSink half is disclosed beside it');
  assert.equal(inactive, 0);
});

test('a burn takes the times of every shot, whichever trigger fired it', () => {
  const dot = { a: 'cannon', int: 3, life: 15.1 };
  const deps = simDeps({
    getBullet: (id) => (id === 1401
      ? { damage_type: [1, 0.8, 0.5], ammo_type: 1,
          attach_buff: [{ buff_id: 311, buff_level: 1, rant: 10000, hit_ignore: 1, group_level: 1 }] }
      : getBullet(id)),
    getDot: (id) => (String(id) === '311' ? dot : null),
  });
  const { descriptors, burns } = resolveBarrageDescriptors(['66666'], deps);
  assert.equal(descriptors.length, 2, 'two triggers on one weapon are two rows');
  const times = burns.flatMap((b) => b.landings.map(({ t }) => Math.round(t))).sort((a, b) => a - b);
  assert.deepEqual(times, [0, 30, 60, 90], 'onStartGame at t=0 plus onUpdate at 30/60/90');
  assert.ok(burns.every((b) => b.landings.every(({ p }) => p === 1)));
});

test('resolveBarrageDescriptors fails safe when the graph never loaded', () => {
  const { descriptors, unmodeled } = resolveBarrageDescriptors(['29081', '99999'], simDeps({ graph: null }));
  assert.deepEqual(descriptors, []);
  assert.equal(unmodeled, 2);
});

test('attachedSPBarrageIds dedupes the per-level ladder and skips the ship own skills', () => {
  // 10703's shape: the same pair repeated once per enhancement level, descending cooldown.
  const ship = {
    skill: { 14170: { weapon_true: true }, 14180: { weapon_true: true, requirement: 'Retrofit' } },
    sp_weapon: {
      attached_weapon_skill_id: [
        { id: 1090141, time: 20 }, { id: 1090142, time: 20 },
        { id: 1090141, time: 10 }, { id: 1090142, time: 10 },
        { id: 14170 },   // already in ship.skill — activeBarrageSkillIds owns it
      ],
    },
  };
  assert.deepEqual(attachedSPBarrageIds(ship), ['1090141', '1090142']);
  assert.deepEqual(attachedSPBarrageIds({ skill: {} }), []);
  assert.deepEqual(
    attachedSPBarrageIds({ skill: { 19300: {}, 18300: {} }, sp_weapon: { attached_weapon_skill_id: [{ id: 1019301, time: 10 }] } }),
    ['1019301']);
});

test('hitsPerBullet: one hit whatever it pierces, none for effect areas, 30 fps ticks for a vortex', () => {
  assert.equal(hitsPerBullet({ type: 1, pierce_count: 99, damage_type: [1, 1, 1] }), 1);
  assert.equal(hitsPerBullet({ type: 9, damage_type: [1, 1, 1] }), 0);
  assert.equal(hitsPerBullet({ type: 7, damage_type: [1, 1, 1] }), 0, 'depth charges: 레겐스부르크 161090');
  assert.equal(hitsPerBullet({ type: 2, damage_type: [0, 0, 0] }), 0);
  assert.equal(hitsPerBullet({ type: 2, damage_type: [1, 0.5, 0.2], extra_param: { diveFilter: [1] } }), 0, 'only submarines: 와카츠키 62440');
  assert.equal(hitsPerBullet({ type: 2, damage_type: [1, 1, 1], extra_param: { diveFilter: [2] } }), 1);
  assert.equal(hitsPerBullet({ type: 5, damage_type: [1, 1, 1], extra_param: { diveFilter: [1, 2] } }), 1, 'only a blast reads the filter: 나나 166721');
  const vortex = (time, interval, extra = {}) => hitsPerBullet({ type: 11, damage_type: [1, 1, 1],
    hit_type: { time, interval }, extra_param: { alert_duration: 0.1, ...extra } });
  assert.equal(vortex(1, 0.2), 4);     // 카리브디스 63550, 메르쿠리 161920: frames 4, 11, 18, 25 of 30
  assert.equal(vortex(2, 0.4), 5);     // 야마이 자매 169880: frames 4, 17, 30, 43, 56 of 60
  assert.equal(vortex(1, 0.2, { noIntervalDMG: true }), 0);
});

const beam = (over = {}) => ({ first_delay: 0, delay: 3, senior_delay: 0.5, delta_delay: 0.2, angle: 0,
  offset_x: 0, offset_z: 0, delta_offset_x: 73, delta_offset_z: 5, ...over });

test('a beam hits every interval while it covers the boss, until it or its buff ends', () => {
  const hits = (over, life = 10, row = 'vanguard') => areaHits({ type: 10 }, beam(over), life, row);
  assert.equal(hits(), 11);                                                 // 릿카 63200: frames 16, 23, … 86 of 90
  assert.equal(hits({ senior_delay: 0, delta_offset_x: 200 }, 3, 'main'), 13);       // 오리가미 169370
  assert.equal(hits({ delay: 2, senior_delay: 0, delta_delay: 0.1, delta_offset_x: 200 }, 2, 'main'), 15); // 코토리 169310
  assert.equal(hits({ delay: 8 }, 6), 24, '라이잘린 160120: her buff takes the 8 s beam off after 6 s');
  assert.equal(hits({ first_delay: 1, delay: 2.6, senior_delay: 0.2, angle: 6 }, 5), 11, '엘드릿지 165060');
  assert.ok(Math.abs(hits({ offset_z: 15 }) - 1.1) < 1e-9, 'beside the boss: the least share');
  assert.ok(Math.abs(hits({ delta_offset_x: 40 }) - 11 * 4 / 8) < 1e-9, 'too short from the far half of the distances');
});

test('a space laser opens on its target and hits every interval', () => {
  const hits = (interval, attack_time, aim_time, life) =>
    areaHits({ type: 14, hit_type: { interval }, extra_param: { attack_time, aim_time } }, beam(), life, 'main');
  assert.equal(hits(0.3, 5, 0, 10), 15);    // 세리 글로스 160221
  assert.equal(hits(0.2, 3, 0, 5), 13);     // 칼라 이데아스 160191
  assert.equal(hits(0.1, 3, 1, 8), 23);     // 호넷·META 167560
  assert.equal(areaHits({ type: 1 }, beam(), 5, 'main'), null, 'a shell is no area');
});

/** Skill 1 mounts weapon 910 with a buff that lasts `life` seconds, every 20 s. */
const mountDeps = (weapon, bullet, life, over = {}) => simDeps({
  graph: { b: {
    1: { e: [{ ty: 'BattleBuffAddBuff', tr: [life ? 'onUpdate' : 'onStartGame'], a: { buff_id: 2, ...(life && { time: 20 }) } }] },
    2: { ...(life && { t: life }), e: [{ ty: 'BattleBuffNewWeapon', tr: ['onAttach', 'onRemove'], a: { weapon_id: 910 } }] },
  }, s: {} },
  getWeapon: () => ({ type: 1, damage: 20, corrected: 100, attack_attribute: 1, attack_attribute_ratio: 100, aim_type: 0,
    reload_max: 2800, barrage_ID: [90], bullet_ID: [90], ...weapon }),
  getBarrage: () => beam({ primal_repeat: 0, senior_repeat: 0 }),
  getBullet: () => ({ damage_type: [1, 0.8, 0.6], ammo_type: 1, extra_param: {}, ...bullet }),
  stats: { firepower: 500, antiair: 300, reload: 200 },
  row: 'vanguard',
  ...over,
});

test('a mounted beam is one row: its hits per mounting, one mounting per cast', () => {
  const { descriptors: [d], unmodeled } = resolveBarrageDescriptors(['1'], mountDeps({ type: 24 }, { type: 10 }, 10));
  assert.equal(d.bulletsPerSalvo, 11);
  assert.equal(d.activations, 4);
  assert.equal(d.cadence, '20초마다');
  assert.equal(unmodeled, 0);
});

test('a mounted shell gun attacks like her own guns: a lunge lands', () => {      // 모가도르 164490, reach 12
  const { descriptors: [d] } = resolveBarrageDescriptors(['1'], mountDeps({}, { type: 1, velocity: 5, range: 12 }, 2));
  assert.equal(d.bulletsPerSalvo, 1);
});

test('a gun mounted for good fires by its own reload all battle', () => {         // 블뤼허 62360
  const { descriptors: [d] } = resolveBarrageDescriptors(['1'],
    mountDeps({ type: 2, attack_attribute: 3, reload_max: 240, auto_aftercast: 0.3 }, { type: 1 }, 0));
  assert.equal(d.activations, undefined);
  assert.equal(d.reloadMax, 240);
  assert.equal(d.initialDelay, 0);
  assert.equal(d.stat, 300, 'her 대공');
  assert.equal(d.cadence, '상시');
});

test('an anti-air gun a skill adds never reaches a boss, and that is no missing barrage', () => {
  const { descriptors, unmodeled, inactive } = resolveBarrageDescriptors(['1'],
    mountDeps({ type: 22, attack_attribute: 3 }, { type: 6 }, 0));
  assert.deepEqual([descriptors, unmodeled, inactive], [[], 0, 0]);
});

test('a barrage of real shells can scale with 대공 or 대잠', () => {                 // 엘베·META 183820, 꼬마 샌디에이고 68510
  for (const [attack_attribute, stat] of [[3, 300], [5, 40]]) {
    const { descriptors: [d] } = resolveBarrageDescriptors(['29081'], simDeps({
      getWeapon: () => ({ ...barrageWeapons[900], attack_attribute }), stats: { firepower: 500, antiair: 300, asw: 40 } }));
    assert.equal(d.stat, stat);
  }
});

test('a mixed volley yields one descriptor per armor/ammo profile, barrage i firing bullet i', () => {
  const bullets = {
    1: { type: 1, damage_type: [1, 0.8, 0.6], ammo_type: 2 },
    2: { type: 1, damage_type: [1.35, 0.95, 0.7], ammo_type: 1 },
    3: { type: 9, damage_type: [1, 1, 1], ammo_type: 1 },
  };
  const run = (bullet_ID, barrage_ID) => resolveWeaponDescriptors(
    { type: 1, attack_attribute: 1, damage: 10, corrected: 100, bullet_ID, barrage_ID },
    { firepower: 100 }, { getBarrage, getBullet: (id) => bullets[id] ?? null },
  ).map(({ d }) => [d.bulletsPerSalvo, d.ammoType]);
  assert.deepEqual(run([1, 2, 1], [8, 1, 1]), [[7, 2], [1, 1]]);
  assert.deepEqual(run([1, 2], [8]), [[6, 2]], 'a bullet with no barrage never fires');
  assert.deepEqual(run([3, 1], [1, 8]), [[6, 2]], 'an effect bullet adds no hit');
  assert.deepEqual(run([3], [1]), [[0, 1]], 'effect-only: fired, nothing to count');
});

test('splitShellHits: where the shell splits decides how many children land', () => {
  const barrages = {
    1: { primal_repeat: 0, senior_repeat: 0 },
    ring: { primal_repeat: 19, senior_repeat: 0, delta_angle: 18 },     // full circle of 20
    back: { primal_repeat: 0, senior_repeat: 0, angle: 180 },
  };
  const child = (over) => ({ type: 1, damage_type: [1, 1, 1], velocity: 10, range: 100, cld_box: [3, 3, 3], acceleration: [], ...over });
  const run = (shell, kid, link = {}) => {
    const parent = { type: 5, damage_type: [1, 1, 1], velocity: 10, cld_box: [3, 3, 3], acceleration: [], ...shell,
      extra_param: { ...shell.extra_param, shrapnel: { 1: { barrage_ID: 'ring', bullet_ID: 'kid', emitterType: 'BattleBulletEmitter', ...link }, FXID: '' } } };
    const parts = splitShellHits(parent, 1, true, { getBarrage: (id) => barrages[id], getBullet: () => kid });
    return Object.fromEntries(parts.map((p) => [p.bullet === kid ? 'kid' : 'shell', p.hits]));
  };
  // Bursts on contact: most of the circle starts inside the hitbox (the rest fly straight back
  // out), and the shell itself deals nothing.
  const contact = run({ pierce_count: 0, range: 100 }, child());
  assert.ok(contact.kid > 10 && !contact.shell, JSON.stringify(contact));
  // Splits early instead: only the few children pointing at the boss, unless they re-aim.
  const early = run({ pierce_count: 99, range: 5 }, child());
  assert.ok(early.kid >= 2 && early.kid < 5 && !early.shell, JSON.stringify(early));
  assert.equal(run({ pierce_count: 99, range: 5 }, child(), { barrage_ID: 1, reaim: true }).kid, 1);
  // Passes through, so it hits once itself.
  assert.equal(run({ pierce_count: 99, range: 100 }, child()).shell, 1);
  // Fired backwards, it brakes, turns round and comes back at the boss.
  const boomerang = child({ velocity: 5.5, acceleration: [{ t: 0, u: -0.05, v: 0 }] });
  assert.equal(run({ pierce_count: 99, range: 1 }, boomerang, { barrage_ID: 'back' }).kid, 1);
  // Bombs and lobbed pellets cannot be traced: a flat 10%.
  assert.ok(Math.abs(run({ pierce_count: 0, range: 100 }, child({ type: 2 })).kid - 2) < 1e-9);
  assert.ok(Math.abs(run({ pierce_count: 0, range: 100, extra_param: { gravity: -0.05 } }, child()).kid - 2) < 1e-9);
  // A hitbox shifted 100 away touches nothing, so the shell flies on to the end of its range.
  assert.ok(run({ pierce_count: 0, range: 5, cld_offset: [100, 0, 100] }, child()).kid < 5);
});

test('skill barrages land what crosses the boss; checked against in-game footage', () => {
  const sim = (name) => JSON.parse(readFileSync(new URL(`../../public/data/sim/${name}.json`, import.meta.url), 'utf8'));
  const [bullets, barrages, weapons] = ['bullet_template', 'barrage_template', 'weapon_property'].map(sim);
  const deps = { getBullet: (id) => bullets[id], getBarrage: (id) => barrages[id], row: 'main' };
  // 플랑드르 162030: two rings of 20, about 7 hits each on video (1,721 and 1,714 HP at ~246).
  const flandre = mergeWeaponWithBase(weapons[162030], (id) => weapons[id]);
  const rings = splitShellHits(bullets[flandre.bullet_ID[0]], flandre.barrage_ID[0], false, deps);
  for (const ring of rings) assert.ok(ring.hits >= 6 && ring.hits <= 11, String(ring.hits));
  // 프리드리히 데어 그로세 160650: 3-4 of 48 on video.
  const fdg = mergeWeaponWithBase(weapons[160650], (id) => weapons[id]);
  const total = (aimed) => resolveWeaponDescriptors(fdg, { firepower: 1 }, { ...deps, aimed })
    .reduce((n, { d }) => n + d.bulletsPerSalvo, 0);
  assert.ok(total(true) >= 3 && total(true) <= 6, String(total(true)));
  assert.equal(total(undefined), 48, 'an equipped weapon is aimed by the player, so it counts in full');
  // Falling short is not a miss, and a lobbed shell lands where it was aimed.
  const one = { getBarrage: () => ({ primal_repeat: 0, senior_repeat: 0 }), row: 'main' };
  const shell = { type: 1, velocity: 10, range: 30, cld_box: [3, 3, 3], acceleration: [], extra_param: {} };
  assert.equal(barrageHitShare(shell, 1, false, one), 1);
  const wide = { ...one, getBarrage: () => ({ primal_repeat: 0, senior_repeat: 0, offset_z: 20 }) };
  assert.equal(barrageHitShare({ ...shell }, 1, false, wide), 0.1);
  assert.equal(barrageHitShare({ ...shell, extra_param: { gravity: -0.05 } }, 1, false, wide), 1);
});

test('attachedSPBarrageIds drops a step an own skill already runs', () => {
  const graph = {
    b: { 1013100: { e: [{ a: { skill_id: 1013101 } }, { a: { buff_id: 1010251 } }] }, 1010251: { e: [] }, 14171: { e: [] } },
    s: { 1013101: { e: [] } },
  };
  const ship = { skill: {}, sp_weapon: { attached_weapon_skill_id: [{ id: 1013101 }, { id: 1010251 }, { id: 14171 }] } };
  assert.deepEqual(attachedSPBarrageIds(ship, ['1013100'], graph), ['14171']);
});

test('activeBarrageSkillIds installs a barrage a maxed 전용 장비 grows out of a passive', () => {
  const ship = { skill: { 1001: { weapon_true: false }, 1002: { weapon_true: false }, 3: { weapon_true: true } } };
  const graph = {
    b: { 1090070: { e: [{ a: { skill_id: 9 } }] }, 1090080: { e: [] } },
    s: { 9: { e: [{ ty: 'BattleSkillFire', a: { weapon_id: 77 } }] } },
  };
  const pairs = [[1001, 1090070], [1002, 1090080]];
  assert.deepEqual(activeBarrageSkillIds(ship, false, true, pairs, graph), ['3', '1090070'],
    'an upgrade that reaches no weapon stays a passive');
  assert.deepEqual(activeBarrageSkillIds(ship, false), ['3']);
});

test('a skill that fires her own weapon once more is a barrage skill, whatever weapon_true says', () => {
  const ship = { skill: { 2051: { weapon_true: false }, 5: { weapon_true: false } } };
  const graph = {
    b: { 2051: { e: [{ a: { skill_id: 2051 } }] }, 5: { e: [{ a: { buff_id: 6 } }] }, 6: { e: [] } },
    s: { 2051: { e: [{ ty: 'BattleSkillWeaponFire', a: { weaponType: 'TorpedoWeapon' } }] } },
  };
  assert.deepEqual(activeBarrageSkillIds(ship, false, true, [], graph), ['2051']);
  assert.deepEqual(quietSkillIds(ship, false, true, [], graph), ['5']);
});

test('formationTrigger counts occupied slots within the row', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => formationTrigger([1, 1, 1, 1, 1, 1], i)),
    ['onFlagShip', 'onUpperConsort', 'onLowerConsort', 'onLeader', 'onCenter', 'onRear']);
  const gaps = [0, 1, 0, 1, 0, 1];
  assert.equal(formationTrigger(gaps, 1), 'onFlagShip');
  assert.equal(formationTrigger(gaps, 5), 'onRear');
  assert.equal(formationTrigger([0, 0, 0, 0, 1, 0], 4), 'onLeader', 'a lone vanguard ship leads, never trails');
  assert.equal(formationTrigger(gaps, 0), null);
});
