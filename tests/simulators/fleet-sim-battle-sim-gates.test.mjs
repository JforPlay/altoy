import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evalGate, KNOWN_GATE_KEYS } from '../../public/js/engine/damage/battle-sim.gates.js';
import { runBattleSim } from '../../public/js/engine/damage/battle-sim.js';

const unit = (o = {}) => ({
  equipTypes: [1, 3, 11], nationality: 3, shipType: 4, spEquipped: false, allyCount: 6, ...o,
});

test('an effect with no gate args passes', () => {
  assert.equal(evalGate({ skill_id: 9, time: 20 }, unit(), new Set()), true);
});

// 크론시타트 15290's two arms: check_weapon type:[3] minWeaponNumber:1 vs type:[11].
test('check_weapon counts equipped slots of the named types', () => {
  const t = new Set();
  assert.equal(evalGate({ check_weapon: true, type: [3], minWeaponNumber: 1 }, unit(), t), true);
  assert.equal(evalGate({ check_weapon: true, type: [5], minWeaponNumber: 1 }, unit(), t), false);
  assert.equal(evalGate({ check_weapon: true, type: [3], maxWeaponNumber: 0 }, unit(), t), false);
});

// 워싱턴 1011000's branch-2 fork: maxTargetNumber:0 is the "does NOT have the tag"
// arm, minTargetNumber:1 the "has it" arm.
test('ship_tag_list reads the tags stamped during the run', () => {
  const has = new Set(['BB56SPweapon']);
  const args = (min, max) => ({
    check_target: ['TargetSelf', 'TargetShipTag'], ship_tag_list: ['BB56SPweapon'],
    ...(min != null ? { minTargetNumber: min } : {}), ...(max != null ? { maxTargetNumber: max } : {}),
  });
  assert.equal(evalGate(args(1, null), unit(), has), true);
  assert.equal(evalGate(args(null, 0), unit(), has), false);
  assert.equal(evalGate(args(1, null), unit(), new Set()), false);
  assert.equal(evalGate(args(null, 0), unit(), new Set()), true);
});

// hpUpperBound alone defaults hpLowerBound to 0, so it reads "at or below N"; hpLowerBound alone defaults
// hpUpperBound to 1. Those are 800380 피의 희생's two arms.
test('the HP interval is evaluated at a pinned 100%', () => {
  assert.equal(evalGate({ hpUpperBound: 0.2 }, unit(), new Set()), false);
  assert.equal(evalGate({ hpUpperBound: 1, hpLowerBound: 0.2 }, unit(), new Set()), true);
  assert.equal(evalGate({ hpLowerBound: 0.45 }, unit(), new Set()), true);
  assert.equal(evalGate({ hpUpperBound: 0.45, hpLowerBound: 0 }, unit(), new Set()), false);
  assert.equal(evalGate({ hpUpperBound: 0.2, hpOutInterval: true }, unit(), new Set()), true);
});

test('nationality and ship_type_list read the roster under check_target', () => {
  const ct = (o) => ({ check_target: ['TargetSelf', 'TargetShipTag'], minTargetNumber: 1, ...o });
  assert.equal(evalGate(ct({ nationality: [3] }), unit(), new Set()), true);
  assert.equal(evalGate(ct({ nationality: [7] }), unit(), new Set()), false);
  assert.equal(evalGate(ct({ ship_type_list: [4, 5] }), unit(), new Set()), true);
  assert.equal(evalGate(ct({ ship_type_list: [1] }), unit(), new Set()), false);
});

test('check_spweapon reads whether the dedicated SP weapon is equipped', () => {
  assert.equal(evalGate({ check_spweapon: true }, unit({ spEquipped: true }), new Set()), true);
  assert.equal(evalGate({ check_spweapon: true }, unit({ spEquipped: false }), new Set()), false);
});

// Without check_target these keys select the buff's RECIPIENT, so the answer is 'unknown': false would
// silently delete 사우스다코타's and 하쿠호's cross-ship pairing barrages.
test('a standalone discriminator is a recipient filter, so it is unknown', () => {
  const t = new Set(['Washington']);
  assert.equal(evalGate({ ship_tag_list: ['Washington'] }, unit(), t), 'unknown');
  assert.equal(evalGate({ ship_tag_list: ['Nobody'] }, unit(), t), 'unknown');
  assert.equal(evalGate({ nationality: [3] }, unit(), t), 'unknown');
  assert.equal(evalGate({ check_target: ['TargetSelf', 'TargetShipTag'],
                          ship_tag_list: ['Washington'], minTargetNumber: 1 }, unit(), t), true);
});

test('check_weapon honours the 1-based index slot restriction', () => {
  const u = unit({ equipTypes: [1, 3, 11] });
  assert.equal(evalGate({ check_weapon: true, type: [3], index: [2], minWeaponNumber: 1 }, u, new Set()), true);
  assert.equal(evalGate({ check_weapon: true, type: [3], index: [1], minWeaponNumber: 1 }, u, new Set()), false);
  assert.equal(evalGate({ check_weapon: true, type: [11], index: [3], minWeaponNumber: 1 }, u, new Set()), true);
});

test('check_weapon requires ALL of the listed labels on one slot', () => {
  const u = unit({ equipTypes: [1, 3, 11], equipLabels: [['CL', 'MG'], ['DD', 'MG'], ['USS', 'CV']] });
  const g = (label, extra = {}) => ({ check_weapon: true, label, minWeaponNumber: 1, ...extra });
  assert.equal(evalGate(g(['CL', 'MG']), u, new Set()), true);
  assert.equal(evalGate(g(['MG']), u, new Set()), true);
  assert.equal(evalGate(g(['CL', 'HE']), u, new Set()), false);
  assert.equal(evalGate(g(['SN']), u, new Set()), false);
  assert.equal(evalGate(g(['DD', 'MG'], { index: [2] }), u, new Set()), true);
  assert.equal(evalGate(g(['DD', 'MG'], { index: [1] }), u, new Set()), false);
  assert.equal(evalGate({ check_weapon: true, label: ['MG'], maxWeaponNumber: 0 }, u, new Set()), false);
  assert.equal(evalGate({ check_weapon: true, label: ['SN'], maxWeaponNumber: 0 }, u, new Set()), true);
});

test('a label gate finds nothing when the unit carries no labels', () => {
  assert.equal(evalGate({ check_weapon: true, label: ['MG'], minWeaponNumber: 1 }, unit(), new Set()), false);
});

test('check_weapon does not count empty slots', () => {
  const empty = unit({ equipTypes: [0, 0, 0], equipLabels: [[], [], []] });
  assert.equal(evalGate({ check_weapon: true, minWeaponNumber: 1 }, empty, new Set()), false);
  assert.equal(evalGate({ check_weapon: true, minWeaponNumber: 1 }, unit(), new Set()), true);
  assert.equal(evalGate({ check_weapon: true, maxWeaponNumber: 0 }, empty, new Set()), true);
});

// hp is pinned at 1, so an out-of-interval test with a bare lower bound sits exactly on
// the boundary where the Lua's two non-strict comparisons diverge from a naive negation.
test('the out-of-interval test is the Lua formula, not the negation of the in-test', () => {
  assert.equal(evalGate({ hpLowerBound: 0.2, hpOutInterval: true }, unit(), new Set()), true);
  assert.equal(evalGate({ hpUpperBound: 0.9, hpLowerBound: 0.2, hpOutInterval: true }, unit(), new Set()), true);
});

test('a battlefield-state gate is unknown, not a pass and not a fail', () => {
  for (const a of [{ fleetAttr: 'Judgement=12' }, { stack_require: 3 },
                   { effectAttachData: ['BattleBuffRecordShield<=0'] }, { killer: 1 }, { dungeonTypeList: [2] },
                   { check_target: 'TargetHarmNearest', minTargetNumber: 1 },
                   { check_target: ['TargetAllHarm', 'TargetShipTag'], ship_tag_list: ['ignited'], minTargetNumber: 1 }]) {
    assert.equal(evalGate(a, unit(), new Set()), 'unknown', JSON.stringify(a));
  }
});

test('check_target counts the ally fleet when it names no tag', () => {
  assert.equal(evalGate({ check_target: ['TargetAllHelp'], minTargetNumber: 1 }, unit(), new Set()), true);
});

// One boss, fought first, never landing a hit on the ship: 젠커 151322's 2+/1- fork,
// 마그데부르크 14990's 0-2 / 2-4 / 4+ ladder, 모가미 1090171's two shield arms.
test('the enemy head-count, win streak and shield gates read a first boss fight', () => {
  const ok = (a) => evalGate(a, unit(), new Set());
  assert.equal(ok({ check_target: ['TargetAllHarm'], minTargetNumber: 2 }), false);
  assert.equal(ok({ check_target: 'TargetAllHarm', maxTargetNumber: 1 }), true);
  assert.deepEqual([[0, 2], [2, 4], [4, 100]].map((streakRange) => ok({ streakRange })), [true, false, false]);
  assert.equal(ok({ effectAttachData: ['BattleBuffShield>0'] }), true);
  assert.equal(ok({ effectAttachData: ['BattleBuffShield<=0'] }), false);
});

// 괴츠 152336 (range 100) from 후열; the 엘빙 15560 fork's two arms must sum to one cast.
test('a nearest-enemy range gate answers with the share of boss distances in range', () => {
  const at = (enemyDistances, a) => evalGate({ check_target: 'TargetHarmNearest', ...a }, unit({ enemyDistances }), new Set());
  const main = [90, 95, 100, 105];
  assert.equal(at(main, { range: 100, minTargetNumber: 1 }), 0.5, 'the Lua test is strict: 100 is out');
  assert.equal(at(main, { range: 85, minTargetNumber: 1 }), false);
  assert.equal(at(main, { range: 65, maxTargetNumber: 0 }), true);
  assert.equal(at([25, 30, 35, 40], { range: 30, minTargetNumber: 1 })
    + at([25, 30, 35, 40], { range: 30, maxTargetNumber: 0 }), 1);
  assert.equal(at(main, { minTargetNumber: 1 }), 'unknown', 'a graph without range still discloses');
});

test('armor_type reads the target, and weapon_group the base equip id', () => {
  const armor = { check_target: ['TargetSelf', 'TargetShipArmor'], minTargetNumber: 1, armor_type: 3 };
  assert.equal(evalGate(armor, unit({ targetArmor: 3 }), new Set()), true);
  assert.equal(evalGate(armor, unit({ targetArmor: 1 }), new Set()), false);
  assert.equal(evalGate(armor, unit(), new Set()), 'unknown', 'no target supplied');
  const hellcat = { check_weapon: true, minWeaponNumber: 1, weapon_group: [17300, 17320] };
  assert.equal(evalGate(hellcat, unit({ equipIds: [17320, 0, 0] }), new Set()), true);
  assert.equal(evalGate(hellcat, unit({ equipIds: [17000, 0, 0] }), new Set()), false);
});

// 프랭클린 151062: the stronger airstrike while a 전함, 경항모 or 항모 is on the field (buff_151068 marks it).
test('a mark the enemy carries for its hull type reads the target', () => {
  const ask = (own, n) => evalGate({ check_target: ['TargetAllFoe', 'TargetShipTag'], ship_tag_list: ['FranklinSP'], ...n },
    unit({ targetTags: own }), new Set(['T_7']));
  for (const type of [5, 6, 7]) {
    assert.equal(ask([`T_${type}`, 'N_99'], { minTargetNumber: 1 }), true);
    assert.equal(ask([`T_${type}`, 'N_99'], { maxTargetNumber: 0 }), false);
  }
  assert.equal(ask(['T_3', 'N_99'], { minTargetNumber: 1 }), false);
  assert.equal(ask(['T_3', 'N_99'], { maxTargetNumber: 0 }), true);
  assert.equal(evalGate({ check_target: ['TargetAllFoe', 'TargetShipTag'], ship_tag_list: ['xiafeihp'], minTargetNumber: 1 },
    unit({ targetTags: ['T_5'] }), new Set()), false, '조프르: only an enemy under 25% HP');
});

// 모가도르 17943: her slash (164470, buff_17945) marks the boss 0.5 s before the stab asks for the mark.
test("a mark the ship's own shot has just left is there", () => {
  const ask = (tag, n) => evalGate({ check_target: ['TargetAllHarm', 'TargetShipTag'], ship_tag_list: [tag], ...n }, unit(), new Set());
  assert.equal(ask('MJDE1AIM', { minTargetNumber: 1 }), true);
  assert.equal(ask('MJDE1AIM', { maxTargetNumber: 0 }), false);
  assert.equal(ask('ShadowClaw', { minTargetNumber: 1 }), 'unknown');
});

// evalGate silently PASSES a gate key it names in NEITHER list, and nothing else in the suite can see it.
test('every gate key in the published graph is one evalGate knows about', () => {
  const graph = JSON.parse(readFileSync(new URL('../../public/data/sim/fleet_sim_graph.json', import.meta.url)));
  // `delay` and `buff_id_list` are the two removal classes' own control args, not conditions on the caster,
  // so they belong here and not in KNOWN_GATE_KEYS.
  const CONTROL = new Set(['skill_id', 'skill_id_list', 'buff_id', 'time', 'rant', 'quota',
    'initialCD', 'countType', 'countTarget', 'count', 'index', 'buff_level', 'target',
    'repeat_count', 'range', 'keep', 'tag', 'tag_list', 'weapon_id',
    'delay', 'buff_id_list', 'operation',
    // scales a BattleBuffCount threshold (the GNR max-star bonus), gates nothing
    'gunnerBonus',
    // about the shot itself: aimed at its target, a certain crit
    'aim', 'cri',
    // the index its hits are counted by, and the stacks a cast takes off
    'equip_index', 'consume_count']);
  const fires = Object.fromEntries(graph.s['17970'].e.map((e) => [e.a.weapon_id, e.a.aim]));
  assert.deepEqual(fires, { 66150: undefined, 164500: 1 }, '콜로라도: 빅세븐 flies straight, the follow-up aims');
  assert.deepEqual(graph.s['109090'].e.filter((e) => e.a.weapon_id).map((e) => e.a.cri), [1, undefined],
    '파트리샤: only the 참격 of 홍염참 is a certain crit');
  const seen = new Set();
  for (const node of [...Object.values(graph.b), ...Object.values(graph.s)]) {
    for (const e of node.e) for (const k of Object.keys(e.a)) if (!CONTROL.has(k)) seen.add(k);
  }
  const unknown = [...seen].filter((k) => !KNOWN_GATE_KEYS.has(k));
  assert.deepEqual(unknown, [], `gate keys evalGate ignores: ${unknown.join(', ')}`);
});

// End to end on the published graph: a range-gated barrage re-arms on its own cooldown.
// 괴츠 reads 1 if a share is split on onUpdate; 와타라세 reads 2,341 without the skill `delay`.
test('a range-gated barrage keeps its cooldown for the whole fight', () => {
  const graph = JSON.parse(readFileSync(new URL('../../public/data/sim/fleet_sim_graph.json', import.meta.url)));
  const casts = (root, enemyDistances) => {
    const { fired, blocked } = runBattleSim([root], { window: 78, events: [], unit: unit({ enemyDistances }) }, graph);
    assert.deepEqual(blocked, []);
    return Math.round(fired[0].activations);
  };
  assert.equal(casts('152330', [90, 95, 100, 105]), 6, '괴츠: every 15 s');
  assert.equal(casts('150430', [25, 30, 35, 40]), 8, '와타라세: every 10 s');
});
