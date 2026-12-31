import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runBattleSim } from '../../public/js/engine/damage/battle-sim.js';
import { weaponEvents } from '../../public/js/simulators/fleet-sim.damage.js';

const graph = JSON.parse(readFileSync(new URL('../../public/data/sim/fleet_sim_graph.json', import.meta.url)));

/** A 78s window (a META 80s limit minus the 2s approach) with a main gun on slot 1. */
function ctx({ window = 78, mainGunEvery = 3, equipTypes = [1, 6, 8], spEquipped = false, tags = [] } = {}) {
  const events = [];
  // ONE event per salvo carrying every name it raises — an edge listing two of
  // them must fire once, not once per name.
  for (let t = mainGunEvery; t <= window; t += mainGunEvery) {
    events.push({ t, names: ['onFire', 'onChargeWeaponFire', 'onChargeWeaponReady', 'onWeaponSteday'],
                  slot: 1, attr: 'cannon' });
  }
  return { window, events,
    unit: { equipTypes, nationality: 3, shipType: 4, spEquipped, allyCount: 6, tags } };
}

const sum = (rows) => rows.reduce((n, r) => n + r.activations, 0);

test('재블린 29081 fires every 15 main-gun salvos', () => {
  const { fired } = runBattleSim(['29081'], ctx(), graph);
  // 26 salvos in 78s at one every 3s -> floor(26/15) = 1.
  assert.equal(Math.round(sum(fired)), 1);
  assert.ok(fired.some((r) => r.weaponId === 79081), 'fires weapon 79081');
});

// The 8-vs-4 fork is check_weapon type:[3] vs type:[11].
test('크론시타트 15290 takes the 4-salvo arm only with a type-11 gun', () => {
  const eight = runBattleSim(['15290'], ctx({ equipTypes: [3, 6, 8] }), graph);
  const four = runBattleSim(['15290'], ctx({ equipTypes: [11, 6, 8] }), graph);
  assert.ok(sum(four.fired) > sum(eight.fired) * 1.5,
    `4-salvo arm should fire ~2x as often: ${sum(four.fired)} vs ${sum(eight.fired)}`);
});

test('워싱턴 1011000 fires BOTH branches', () => {
  const { fired } = runBattleSim(['1011000'], ctx({ spEquipped: true }), graph);
  const branch1 = fired.filter((r) => r.weaponId === 165400);
  const branch2 = fired.filter((r) => r.weaponId === 66390 || r.weaponId === 66410);
  assert.ok(branch1.length, 'branch 1 (경사 탄막, weapon 165400) missing');
  assert.ok(branch2.length, 'branch 2 (강력한 탄막, skill_11001) missing');
  // Branch 1: opener at 10s then every 20s -> 10, 30, 50, 70 = 4.
  assert.ok(Math.abs(sum(branch1) - 4) < 0.6, `branch 1 ~4, got ${sum(branch1)}`);
  // Branch 2: every 20s at rant 7000 on an onAttach cast (no cooldown) -> ~0.7 each.
  assert.ok(sum(branch2) > 0.5, `branch 2 should fire, got ${sum(branch2)}`);
});

// The BB56SPweapon tag is NOT "has the 전용 장비": buff_11008 stamps it for 15s after an onBulletKill, which the
// sim never raises. So branch 2 must take the maxTargetNumber:0 arm (buff_1011007 -> skill_11001 at 70%).
test('워싱턴 1011000 branch 2 takes the no-kill-state arm, not the kill-state one', () => {
  const { fired } = runBattleSim(['1011000'], ctx({ spEquipped: true }), graph);
  const ids = new Set(fired.map((r) => r.weaponId));
  assert.ok(ids.has(66390) || ids.has(66410), 'skill_11001 arm (강력한 탄막) must fire');
  const killArm = (graph.s['1011003']?.e || [])
    .filter((e) => e.ty === 'BattleSkillFire').map((e) => e.a.weapon_id);
  for (const w of killArm) assert.ok(!ids.has(w), `kill-state weapon ${w} must not fire`);
});

test('알자스 150020 reaches its burst, at 8 volleys per attachment', () => {
  const { fired } = runBattleSim(['150020'], ctx({ equipTypes: [1, 6, 8] }), graph);
  assert.ok(fired.length, '150020 produced no rows — it has no skill_150020, only buff_150020');
  // Assert the BURST (weapon 164530), not the total: two other branches (164520, 164550) clear any `>= 8` bar
  // on their own. The burst is buff_150026's `onUpdate time:0.2 quota:8` inside a 5 s holder that stacks to
  // 2.
  const burst = fired.find((r) => r.weaponId === 164530);
  assert.ok(burst, 'the burst weapon 164530 must fire');
  assert.equal(burst.trigger, 'onUpdate');
  assert.ok(Math.abs(burst.period - 0.2) < 0.01, `burst cadence should be 0.2s, got ${burst.period}`);
  assert.equal(Math.round(burst.activations), 16, 'two full bursts of 8');
});

test('a weapon path behind an unraised trigger is disclosed, not silently zero', () => {
  // 13130 has an onUpdate cast that fires PLUS an onHPRatioUpdate cast that reaches a weapon. NOT 워싱턴
  // 1011000: her `buff_11008` only stamps a tag, a gate INPUT and not a weapon path, so it is rightly not
  // disclosed.
  const { fired, blocked } = runBattleSim(['13130'], ctx(), graph);
  assert.ok(fired.length, 'the live onUpdate branch still fires');
  assert.ok(blocked.includes('13130'), 'the onHPRatioUpdate branch is disclosed');

  // 재블린 29081 is wholly modelled: without it, an implementation that discloses everything would pass every
  // test in this file.
  const jav = runBattleSim(['29081'], ctx(), graph);
  assert.ok(jav.fired.length, '29081 fires');
  assert.deepEqual(jav.blocked, [], '29081 is fully modelled and must NOT be disclosed');
});

test('드미트리 180000 fires once per salvo — its window-closing cleanse survived the prune', () => {
  // Each cast adds buff_190006, whose cleanse of 190008 shuts the `xietongdaji` window on the spot. Without
  // 190006 in the graph the cast fires every tick.
  for (const root of ['180000', '190000']) {
    const { fired } = runBattleSim([root], ctx(), graph);
    assert.equal(Math.round(sum(fired)), 26, `${root} should fire once per main-gun salvo`);
  }
});

test('a 부포 salvo does not trip a 전함 주포 barrage', () => {
  const window = 78;
  // reloadMax 0 + cycleExtra makes weaponCycleInterval exactly `every`, so the two
  // cadences are integers and the activation count can be asserted exactly.
  const mount = (slotIndex, weaponType, every) =>
    ({ slotIndex, weaponType, attackAttribute: 'cannon', reloadMax: 0, cycleExtra: every, initialDelay: 0 });
  const events = weaponEvents([
    mount(0, 23, 25),   // POINT_HIT_AND_LOCK — the 전함 주포
    mount(1, 2, 6),     // SUB_CANNON — the 부포 beside it, four times faster
  ], 0, window, 0);

  const charge = events.filter((e) => e.names.includes('onChargeWeaponFire'));
  const gun = events.filter((e) => e.names.includes('onFire'));
  assert.equal(charge.length, 4, '25s charge salvos at 0/25/50/75');
  assert.equal(gun.length, 14, '6s 부포 salvos at 0..78');
  assert.ok(gun.every((e) => !e.names.includes('onChargeWeaponFire')),
    'a 부포 salvo must not raise onChargeWeaponFire');
  assert.ok(charge.every((e) => !e.names.includes('onFire')),
    'a 전함 주포 salvo must not raise onFire');

  // 카잔 151120 is a bare BattleBuffCastSkill on onChargeWeaponFire with no cooldown, rant or `index`, so the
  // CLASS is the filter: it must count the 4 charge salvos and none of the 14 부포 ones.
  const { fired } = runBattleSim(['151120'], { window, events,
    unit: { equipTypes: [23, 2, 8], nationality: 3, shipType: 5, spEquipped: false, allyCount: 6, tags: [] } }, graph);
  assert.equal(fired.length, 3, '151120 fires three weapons');
  assert.equal(Math.round(sum(fired)), 12, 'three weapons x four charge salvos');
});

// Few texts state a number of casts, and most of those are about a heal or a buff. These four cap the barrage itself.
test('a barrage stops at the number of times her text allows per battle', () => {
  const caps = { 13350: 3, 11760: 2, 10830: 1, 101060: 1 };   // 베아른, 류조, 야마시로, 퍼플 하트
  const events = [];
  for (let t = 3; t <= 300; t += 3) events.push({ t, names: ['onFire', 'onChargeWeaponFire', 'onWeaponSteday'], slot: 1, attr: 'cannon' });
  for (let t = 12; t <= 300; t += 12) events.push({ t, names: ['onAllInStrike', 'onAllInStrikeSteady', 'onAirAssistReady'], slot: 1, attr: 'air' });
  for (const [id, cap] of Object.entries(caps)) {
    const { fired } = runBattleSim([id], { ...ctx(), window: 300, events }, graph);
    assert.ok(fired.length, `${id} fires`);
    for (const r of fired) assert.equal(Math.round(r.activations), cap, `${id} weapon ${r.weaponId}`);
  }
});
