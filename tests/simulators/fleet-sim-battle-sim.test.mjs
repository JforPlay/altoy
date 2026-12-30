import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBattleSim } from '../../public/js/engine/damage/battle-sim.js';

const ctx = (window = 78, events = []) => ({
  window,
  events,
  unit: { equipTypes: [], tags: new Set(), nationality: 0, shipType: 0, spEquipped: false, allyCount: 6 },
});

const g = (b, s) => ({ b, s });
const fireSkill = (wid) => ({ e: [{ ty: 'BattleSkillFire', a: { weapon_id: wid } }] });

test('one salvo raising several trigger names fires a matching edge ONCE', () => {
  const events = [{ t: 10, names: ['onFire', 'onChargeWeaponFire'], slot: 1, attr: 'cannon' }];
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onFire', 'onChargeWeaponFire'], a: { skill_id: 9 } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78, events), graph);
  assert.equal(fired[0].activations, 1);
});

test('a plain onUpdate cast fires once per cooldown, opening one cooldown in', () => {
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, time: 20 } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  assert.equal(fired.length, 1);
  // With no initialCD the cooldown is armed at SetArgs (_nextEffectTime = now + time): the first cast is at
  // t=20, then 40 and 60.
  assert.equal(Math.round(fired[0].activations), 3);
  assert.ok(Math.abs(fired[0].first - 20) < 0.1, `first at ${fired[0].first}`);
  assert.ok(Math.abs(fired[0].period - 20) < 0.5, `period ${fired[0].period}`);
});

test('initialCD arms the edge ready, so the first cast is at t=0', () => {
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, time: 20, initialCD: true } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  assert.equal(Math.round(fired[0].activations), 4);   // 0, 20, 40, 60
  assert.equal(fired[0].first, 0);
});

test('rant on an onUpdate cast widens the period by a frame or two, it does not scale the count', () => {
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, time: 20, rant: 7000 } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  // Not 0.7 x 3 = 2.1.
  assert.ok(fired[0].activations > 2.8, `expected ~3, got ${fired[0].activations}`);
  assert.ok(fired[0].activations <= 3.05, `expected ~3, got ${fired[0].activations}`);
});

test('rant on an onFire cast widens the period by one gap per failure', () => {
  const events = [];
  for (let t = 0; t <= 78; t += 3) events.push({ t, names: ['onFire'], slot: 1, attr: 'cannon' });
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onFire'], a: { skill_id: 9, time: 0, rant: 5000 } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78, events), graph);
  // No cooldown -> every salvo rolls -> 27 salvos x 0.5.
  assert.ok(Math.abs(fired[0].activations - 13.5) < 0.1, `got ${fired[0].activations}`);
});

test('a proc-chance onUpdate edge still reports its real period, not one tick', () => {
  const mk = (rant) => g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, time: 20, ...(rant ? { rant } : {}) } }] } },
    { 9: fireSkill(100) },
  );
  assert.ok(Math.abs(runBattleSim(['1'], ctx(78), mk(0)).fired[0].period - 20) < 0.5);
  assert.ok(Math.abs(runBattleSim(['1'], ctx(78), mk(7000)).fired[0].period - 20) < 0.5);
});

// Measuring would give the salvo gap (3), so the cooldown is the period. With no cooldown, 0 keeps the label
// a bare 「발사 시」.
test('a fire edge reports its cooldown, and 0 when it has none', () => {
  const events = [];
  for (let t = 0; t <= 78; t += 3) events.push({ t, names: ['onFire'], slot: 1, attr: 'cannon' });
  const mk = (time) => g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onFire'], a: { skill_id: 9, time, rant: 5000 } }] } },
    { 9: fireSkill(100) },
  );
  assert.equal(runBattleSim(['1'], ctx(78, events), mk(10)).fired[0].period, 10);
  assert.equal(runBattleSim(['1'], ctx(78, events), mk(0)).fired[0].period, 0);
});

// The proc chance is 1%, NOT 70%: at a high chance the edge self-bounds and the test passes against the very
// bug it exists to catch. Without an epsilon on `mass` the sim schedules a cooldown restore every tick.
test('proc-chance cooldown edges drain restores in O(1) per tick', () => {
  const b = {}, s = {};
  for (let k = 0; k < 50; k++) {
    b[k] = { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 1000 + k, time: 20, rant: 100 } }] };
    s[1000 + k] = fireSkill(100 + k);
  }
  const t0 = Date.now();
  const { fired } = runBattleSim(Object.keys(b), ctx(600), g(b, s));
  const ms = Date.now() - t0;
  assert.equal(fired.length, 50);
  assert.ok(fired[0].activations > 20, `expected ~25 activations, got ${fired[0].activations}`);
  // Half of what the bug takes (12 s), twice what a busy full run takes (3 s).
  assert.ok(ms < 6000, `50 proc-chance edges over 600s took ${ms}ms — restore drain is O(n) again`);
});

test('an onAttach cast re-added on a period reports the PARENT period', () => {
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffAddBuff', tr: ['onUpdate'], a: { buff_id: 2, time: 20 } }] },
      2: { t: 5, e: [{ ty: 'BattleBuffCastSkill', tr: ['onAttach'], a: { skill_id: 9 } }] } },
    { 9: fireSkill(100) },
  );
  assert.ok(Math.abs(runBattleSim(['1'], ctx(78), graph).fired[0].period - 20) < 0.5);
});

test('quota is spent in expected units and stops the edge', () => {
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, time: 20, quota: 1 } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  assert.equal(fired[0].activations, 1);
});

test('a buff lifetime bounds its casts, and 0 means never expires', () => {
  const mk = (life) => g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffAddBuff', tr: ['onStartGame'], a: { buff_id: 2 } }] },
      2: { t: life, e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, time: 10, initialCD: true } }] } },
    { 9: fireSkill(100) },
  );
  assert.equal(Math.round(runBattleSim(['1'], ctx(78), mk(25)).fired[0].activations), 3);   // 0, 10, 20
  assert.equal(Math.round(runBattleSim(['1'], ctx(78), mk(0)).fired[0].activations), 8);    // 0..70
});

// The AddBuff's `time` is a CADENCE, the buff's own `time` is its LIFETIME.
test('an onUpdate AddBuff re-adds on ITS OWN period, giving the child a fresh quota', () => {
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffAddBuff', tr: ['onUpdate'], a: { buff_id: 2, time: 20 } }] },
      2: { t: 1, e: [{ ty: 'BattleBuffCastSkill', tr: ['onAttach'], a: { skill_id: 9, quota: 1 } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  assert.equal(Math.round(fired[0].activations), 3);   // re-added at 20, 40, 60
});

test('rant on an AddBuff scales everything the child buff casts', () => {
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffAddBuff', tr: ['onStartGame'], a: { buff_id: 2, rant: 5000 } }] },
      2: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, time: 20, initialCD: true } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  assert.ok(Math.abs(fired[0].activations - 2) < 0.05, `got ${fired[0].activations}`);   // 4 x 0.5
});

test('a root that fires nothing returns no rows and is not blocked', () => {
  const graph = g({ 1: { t: 0, e: [{ ty: 'BattleBuffAddTag', tr: ['onStartGame'], a: { tag: 'X' } }] } }, {});
  const { fired, blocked } = runBattleSim(['1'], ctx(78), graph);
  assert.deepEqual(fired, []);
  assert.deepEqual(blocked, []);
});

test('a count trigger fires every countTarget salvos, on its own slot only', () => {
  const events = [];
  for (let t = 0; t <= 78; t += 3) events.push({ t, names: ['onFire'], slot: 1, attr: 'cannon' });
  for (let t = 0; t <= 78; t += 2) events.push({ t, names: ['onFire'], slot: 2, attr: 'cannon' });
  const graph = g(
    { 1: { t: 0, e: [
      { ty: 'BattleBuffCount', tr: ['onFire'], a: { countType: 700, countTarget: 15, index: [1] } },
      { ty: 'BattleBuffCastSkill', tr: ['onBattleBuffCount'], a: { countType: 700, skill_id: 9 } },
    ] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78, events), graph);
  // 27 slot-1 salvos / 15 = 1. Slot 2's 40 salvos must not count.
  assert.equal(Math.round(fired[0].activations), 1);
});

// Bands are 0-1 FRACTIONS as in the corpus, not basis points: only that tells the span rule
// (`bands[last][1]`) from a hardcoded 10000 denominator.
test('a random cast splits its mass across the list by band width', () => {
  const mk = (range) => g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffCastSkillRandom', tr: ['onUpdate'],
                       a: { skill_id_list: [9, 8], range, time: 20, initialCD: true } }] } },
    { 9: fireSkill(100), 8: fireSkill(200) },
  );
  const by = (range) => Object.fromEntries(
    runBattleSim(['1'], ctx(78), mk(range)).fired.map((r) => [r.weaponId, r.activations]));

  const full = by([[0, 0.3], [0.3, 1]]);
  assert.ok(Math.abs(full[100] - 1.2) < 0.05, `w100 ${full[100]}`);   // 4 casts x 0.30
  assert.ok(Math.abs(full[200] - 2.8) < 0.05, `w200 ${full[200]}`);   // 4 casts x 0.70

  const part = by([[0, 0.25], [0.25, 0.5]]);
  assert.ok(Math.abs(part[100] - 1.0) < 0.05, `w100 ${part[100]}`);   // 4 x 0.25
  assert.ok(Math.abs(part[200] - 1.0) < 0.05, `w200 ${part[200]}`);   // 4 x 0.25

  // A band running past 1 is the corpus's one data typo (buff 152051): its probability is the overlap with
  // [0,1), 0.67 here, not the raw width and not a clamped 1.0.
  const over = by([[0, 0.33], [0.33, 66]]);
  assert.ok(Math.abs(over[200] - 4 * 0.67) < 0.05, `w200 ${over[200]}`);
});

test('an onStack counter reads the stack LEVEL, not the number of stack events', () => {
  // buff 2 is re-added every 10s and lives 60s, so it stacks 1,2,3 and caps at 3.
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffAddBuff', tr: ['onUpdate'], a: { buff_id: 2, time: 10, initialCD: true } }] },
      2: { t: 60, s: 3, e: [
        { ty: 'BattleBuffCount', tr: ['onStack'], a: { countType: 900, countTarget: 3 } },
        { ty: 'BattleBuffCastSkill', tr: ['onBattleBuffCount'], a: { countType: 900, skill_id: 9 } },
      ] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  // Stacks stay at the cap of 3 from t=20, so every later re-add re-reads 3 and fires again. A tally would
  // fire only every 3rd event.
  assert.ok(fired.length === 1, 'one weapon row expected');
  assert.ok(fired[0].activations >= 5,
    `stack-level read should fire on every re-add past the cap, got ${fired[0].activations}`);
});

// battlebuffaddtag.lua overrides only onAttach and onRemove, so no other trigger touches a tag.
test('a stamped tag is visible to a later gate in the same run', () => {
  const graph = g(
    { 1: { t: 0, e: [
      { ty: 'BattleBuffAddTag', tr: ['onAttach'], a: { tag: 'MyTag' } },
      { ty: 'BattleBuffCastSkill', tr: ['onUpdate'],
        a: { skill_id: 9, time: 20, initialCD: true, check_target: ['TargetSelf', 'TargetShipTag'],
             ship_tag_list: ['MyTag'], minTargetNumber: 1 } },
    ] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  assert.equal(Math.round(fired[0].activations), 4);
});

test('a tag expires with the buff that stamped it', () => {
  const graph = g(
    // buff 2 stamps the tag for 5s and is never re-added; the gated cast is armed
    // ready and would otherwise fire at 0/20/40/60.
    { 1: { t: 0, e: [
      { ty: 'BattleBuffAddBuff', tr: ['onStartGame'], a: { buff_id: 2 } },
      { ty: 'BattleBuffCastSkill', tr: ['onUpdate'],
        a: { skill_id: 9, time: 20, initialCD: true, check_target: ['TargetSelf', 'TargetShipTag'],
             ship_tag_list: ['MyTag'], minTargetNumber: 1 } },
    ] },
      2: { t: 5, e: [{ ty: 'BattleBuffAddTag', tr: ['onAttach', 'onRemove'], a: { tag: 'MyTag' } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  assert.equal(Math.round(fired[0].activations), 1, 't=0 only; the tag is gone by t=20');
});

test('two buffs stamping one tag: the tag outlives the shorter one', () => {
  const graph = g(
    { 1: { t: 0, e: [
      { ty: 'BattleBuffAddBuff', tr: ['onStartGame'], a: { buff_id: 2 } },
      { ty: 'BattleBuffAddBuff', tr: ['onStartGame'], a: { buff_id: 3 } },
      { ty: 'BattleBuffCastSkill', tr: ['onUpdate'],
        a: { skill_id: 9, time: 20, initialCD: true, check_target: ['TargetSelf', 'TargetShipTag'],
             ship_tag_list: ['MyTag'], minTargetNumber: 1 } },
    ] },
      2: { t: 5, e: [{ ty: 'BattleBuffAddTag', tr: ['onAttach', 'onRemove'], a: { tag: 'MyTag' } }] },
      3: { t: 50, e: [{ ty: 'BattleBuffAddTag', tr: ['onAttach', 'onRemove'], a: { tag: 'MyTag' } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  // 0/20/40 fire, 60 does not. A boolean tag gives 1, a permanent one gives 4.
  assert.equal(Math.round(fired[0].activations), 3, `0/20/40, got ${fired[0].activations}`);
});

test('a lockout tag releases when its holder expires', () => {
  const graph = g(
    { 1: { t: 0, e: [
      { ty: 'BattleBuffCastSkill', tr: ['onUpdate'],
        a: { skill_id: 9, check_target: ['TargetSelf', 'TargetShipTag'],
             ship_tag_list: ['Lockout'], maxTargetNumber: 0 } },
    ] },
      2: { t: 10, e: [{ ty: 'BattleBuffAddTag', tr: ['onAttach', 'onRemove'], a: { tag: 'Lockout' } }] } },
    // Firing arms the 10s lockout, so the cast re-opens every 10s: 0/10/20...70 = 8.
    { 9: { e: [{ ty: 'BattleSkillFire', a: { weapon_id: 100 } },
      { ty: 'BattleSkillAddBuff', a: { buff_id: 2 } }] } },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  assert.equal(Math.round(fired[0].activations), 8,
    `a permanent tag fires once, got ${fired[0].activations}`);
});

const tagGate = (tag) => ({ check_target: ['TargetSelf', 'TargetShipTag'], ship_tag_list: [tag], minTargetNumber: 1 });
const editTag = (tag, operation) => ({ ty: 'BattleSkillEditTag', a: { tag, operation } });

// 셰필드·META: her 전탄 발사 (800702) sets the tag, her other barrage (800680) waits for it and takes it off again.
test('a skill that edits a tag opens the cast waiting for it, until it is taken off', () => {
  const graph = g(
    { 1: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, ...tagGate('On') } }] },
      2: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 8, time: 20 } }] } },
    { 8: { e: [editTag('On', 1)] }, 9: { e: [...fireSkill(100).e, editTag('On', -1)] } },
  );
  const { fired, blocked } = runBattleSim(['1', '2'], ctx(78), graph);
  assert.equal(fired[0].activations, 3, 'once for each of 20 / 40 / 60 s');
  assert.deepEqual(blocked, []);
});

// 팬시 150560: 24 hits set the tag, and this sim counts no hits.
test('a cast whose tag comes from an unraised trigger is disclosed, not silently zero', () => {
  const graph = g(
    { 1: { e: [
      { ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, ...tagGate('On') } },
      { ty: 'BattleBuffAddBuff', tr: ['onBulletHit'], a: { buff_id: 2 } },
    ] },
      2: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onAttach'], a: { skill_id: 8 } }] } },
    { 8: { e: [editTag('On', 1)] }, 9: fireSkill(100) },
  );
  assert.deepEqual(runBattleSim(['1'], ctx(78), graph), { fired: [], blocked: ['1'] });
});

// BattleBuffCancelBuff: `count` (default 99999; a literal 0 stays 0, Lua's `or` only replaces nil) counts
// down per trigger and at <= 0 cancels THE BUFF HOLDING IT, at now+`delay`. 애버크롬비 11300: the cancel at t=16
// leaves 15/35/55/75.
test('a delayed BattleBuffCancelBuff turns a periodic adder into a one-shot opener', () => {
  const graph = g(
    { 1: { t: 0, e: [
      { ty: 'BattleBuffAddBuff', tr: ['onUpdate'], a: { buff_id: 2, time: 15 } },
      { ty: 'BattleBuffAddBuff', tr: ['onUpdate'], a: { buff_id: 3, time: 15 } },
      { ty: 'BattleBuffCancelBuff', tr: ['onUpdate'], a: { count: 0, delay: 16 } },
    ] },
      3: { t: 0, e: [{ ty: 'BattleBuffAddBuff', tr: ['onUpdate'], a: { buff_id: 2, time: 20 } }] },
      2: { t: 5, e: [{ ty: 'BattleBuffCastSkill', tr: ['onAttach'], a: { skill_id: 9 } }] } },
    { 9: fireSkill(100) },
  );
  const row = runBattleSim(['1'], ctx(78), graph).fired[0];
  assert.equal(Math.round(row.activations), 4, `15/35/55/75, got ${row.activations}`);
  assert.ok(Math.abs(row.first - 15) < 0.05, `first at ${row.first}`);
  assert.ok(Math.abs(row.period - 20) < 0.05, `period ${row.period}`);
});

// BattleBuffCleanse strips its `buff_id_list` FROM THE UNIT, so it can end a loop it does not hold. 꼬마 다이호
// 16800: at 6 stacks it removes 16801 AND 16802; a buff that is never removed can only Stack(), so its
// onAttach never runs again.
test('a BattleBuffCleanse at a count threshold ends the loop, and lets the opener re-arm', () => {
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffAddBuff', tr: ['onUpdate'], a: { buff_id: 2, time: 20 } }] },
      2: { t: 0, e: [
        { ty: 'BattleBuffAddBuff', tr: ['onUpdate'], a: { buff_id: 3, time: 1 } },
        { ty: 'BattleBuffCastSkill', tr: ['onAttach'], a: { skill_id: 9, quota: 1 } },
      ] },
      3: { t: 0, s: 6, e: [
        { ty: 'BattleBuffCastSkill', tr: ['onAttach', 'onStack'], a: { skill_id: 8 } },
        { ty: 'BattleBuffCount', tr: ['onAttach', 'onStack'], a: { countType: 700, countTarget: 6 } },
        { ty: 'BattleBuffCleanse', tr: ['onBattleBuffCount'], a: { countType: 700, buff_id_list: [2, 3] } },
      ] } },
    { 9: fireSkill(100), 8: fireSkill(200) },
  );
  const { fired } = runBattleSim(['1'], ctx(78), graph);
  // The planes ride two rows — the cycle's first is an onAttach, the other five are
  // onStack — so this sums per weapon rather than picking a row.
  const total = (w) => fired.filter((r) => r.weaponId === w)
    .reduce((n, r) => n + r.activations, 0);
  // Three cycles at 20/40/60, six planes each (t+1 … t+6) and one opener apiece.
  assert.equal(Math.round(total(200)), 18, `six per cycle, got ${total(200)}`);
  assert.equal(Math.round(total(100)), 3, `opener per cycle, got ${total(100)}`);
  const opener = fired.find((r) => r.weaponId === 100);
  assert.ok(Math.abs(opener.period - 20) < 0.05, `opener period ${opener.period}`);
});

// 르 말랭 13770's buff_13771 carries {time:1, quota:1} and {time:2, quota:1} casts and is re-added every 20 s:
// firings at 21/22, 41/42, 61/62. The cadence is the 20 s between bursts.
test('a quota-bounded stagger reports the cadence that RE-ADDS it, not its own offset', () => {
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, time: 20 } }] },
      2: { t: 3.1, e: [
        { ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 8, time: 1, quota: 1 } },
        { ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 8, time: 2, quota: 1 } },
      ] } },
    { 9: { e: [{ ty: 'BattleSkillAddBuff', a: { buff_id: 2 } }] }, 8: fireSkill(100) },
  );
  const row = runBattleSim(['1'], ctx(78), graph).fired[0];
  assert.equal(Math.round(row.activations), 6, `two per cycle x three, got ${row.activations}`);
  assert.ok(Math.abs(row.period - 20) < 0.05, `period ${row.period}`);
});

test('a count threshold survives an AddBuff hop into the child onAttach', () => {
  const events = [];
  for (let t = 3; t <= 78; t += 3) events.push({ t, names: ['onFire'], slot: 1, attr: 'cannon' });
  const graph = g(
    { 1: { t: 0, e: [
      { ty: 'BattleBuffCount', tr: ['onFire'], a: { countType: 700, countTarget: 16, index: [1] } },
      { ty: 'BattleBuffAddBuff', tr: ['onBattleBuffCount'], a: { buff_id: 2, countType: 700 } },
    ] },
      2: { t: 3, e: [{ ty: 'BattleBuffCastSkill', tr: ['onAttach'], a: { skill_id: 9 } }] } },
    { 9: fireSkill(100) },
  );
  const row = runBattleSim(['1'], ctx(78, events), graph).fired[0];
  assert.equal(row.trigger, 'onBattleBuffCount', 'the row answers the count, not the attach');
  assert.equal(row.countTarget, 16);
  assert.equal(row.slot, 1);
  assert.equal(Math.round(row.activations), 1);
  assert.ok(Math.abs(row.first - 48) < 0.05, `16 salvos at 3s = 48, got ${row.first}`);
});

// battlebuffeffect.lua checks equipIndexRequire only in the WEAPON-event wrappers (onFire / onBulletHit /
// onCombo); onAttach, onStack and onBattleBuffCount carry no equipIndex. 38 onAttach edges in the published
// graph do carry an `index`.
test('a threaded event does not apply its slot filter to an onAttach edge', () => {
  const events = [{ t: 10, names: ['onFire'], slot: 1, attr: 'cannon' }];
  const graph = g(
    { 1: { t: 0, e: [{ ty: 'BattleBuffAddBuff', tr: ['onFire'], a: { buff_id: 2 } }] },
      2: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onAttach'], a: { skill_id: 9, index: [3] } }] } },
    { 9: fireSkill(100) },
  );
  const { fired } = runBattleSim(['1'], ctx(78, events), graph);
  assert.equal(fired.length, 1, 'the onAttach cast fires despite naming another slot');
});

// 비토리오 쿠니베르티 18950 is the case: it counts on onBulletCollide, which this sim never raises.
test('a cast behind a counter on an unraised trigger is disclosed, not silently zero', () => {
  const mk = (countTrigger) => g(
    { 1: { t: 0, e: [
      { ty: 'BattleBuffCount', tr: [countTrigger], a: { countType: 700, countTarget: 2 } },
      { ty: 'BattleBuffCastSkill', tr: ['onBattleBuffCount'], a: { countType: 700, skill_id: 9 } },
    ] } },
    { 9: fireSkill(100) },
  );
  const events = [];
  for (let t = 3; t <= 78; t += 3) events.push({ t, names: ['onFire'], slot: 1, attr: 'cannon' });

  const dead = runBattleSim(['1'], ctx(78, events), mk('onBulletCollide'));
  assert.deepEqual(dead.fired, [], 'the counter can never reach its threshold');
  assert.deepEqual(dead.blocked, ['1'], 'and that must be DISCLOSED, not silently zero');

  const live = runBattleSim(['1'], ctx(78, events), mk('onFire'));
  assert.ok(live.fired.length, 'a live counter still fires');
  assert.deepEqual(live.blocked, [], 'a live counter is not disclosed');
});

test('a mounted weapon that waits for a tag only her hits hand out is disclosed', () => {     // 호넷·META 801650
  const graph = g({
    1: { t: 0, e: [
      { ty: 'BattleBuffCastSkill', tr: ['onBulletHit'], a: { skill_id: 8 } },
      { ty: 'BattleBuffCastSkill', tr: ['onStartGame'], a: { skill_id: 9, check_target: ['TargetSelf', 'TargetShipTag'], minTargetNumber: 1, ship_tag_list: ['ready'] } },
    ] },
    2: { t: 8, e: [{ ty: 'BattleBuffNewWeapon', tr: ['onAttach'], a: { weapon_id: 100 } }] },
  }, { 8: { e: [{ ty: 'BattleSkillEditTag', a: { tag: 'ready', operation: 1 } }] }, 9: { e: [{ ty: 'BattleSkillAddBuff', a: { buff_id: 2 } }] } });
  assert.deepEqual(runBattleSim(['1'], ctx(78), graph), { fired: [], blocked: ['1'] });
});

test('a cast that waits for what a disclosed skill counts is disclosed with it', () => {     // 라이잘린 109040 and 109010
  const mk = (trigger) => g({
    1: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: [trigger], a: { skill_id: 8 } }] },
    2: { t: 0, e: [{ ty: 'BattleBuffCastSkill', tr: ['onBattleBuffCount'], a: { countType: 700, skill_id: 9 } }] },
    3: { t: 0, s: 9, e: [{ ty: 'BattleBuffCount', tr: ['onAttach', 'onStack'], a: { countType: 700, countTarget: 40 } }] },
  }, { 8: { e: [...fireSkill(100).e, { ty: 'BattleSkillAddBuff', a: { buff_id: 3 } }] }, 9: fireSkill(200) });
  assert.deepEqual(runBattleSim(['1', '2'], ctx(78), mk('onBulletHit')).blocked, ['1', '2']);
  assert.deepEqual(runBattleSim(['1', '2'], ctx(78), mk('onStartGame')).blocked, [], 'it counts, only not far enough');
  const half = mk('onStartGame');
  half.b[1].e.push({ ty: 'BattleBuffCastSkill', tr: ['onBulletHit'], a: { skill_id: 8 } });
  assert.deepEqual(runBattleSim(['1', '2'], ctx(78), half).blocked, ['1'], 'another part of the skill is what is left out: 나폴리 19840');
});

test('a buff that mounts a weapon fires it once per mounting, for as long as the buff stays', () => {
  const graph = g({
    1: { t: 0, e: [{ ty: 'BattleBuffAddBuff', tr: ['onUpdate'], a: { buff_id: 2, time: 20 } }] },
    2: { t: 10, e: [{ ty: 'BattleBuffNewWeapon', tr: ['onAttach', 'onRemove'], a: { weapon_id: 100 } }] },
  }, {});
  const { fired: [row], blocked } = runBattleSim(['1'], ctx(78), graph);
  assert.equal(Math.round(row.activations), 3, 'at 20, 40 and 60: taking it off is no shot');
  assert.equal(row.life, 10);
  assert.ok(Math.abs(row.period - 20) < 0.5, `period ${row.period}`);
  assert.deepEqual(blocked, []);
});

test('a mounted weapon behind an event the sim never raises is disclosed', () => {     // 엘드릿지 150310
  const graph = g({
    1: { t: 0, e: [{ ty: 'BattleBuffAddBuff', tr: ['onBeHit'], a: { buff_id: 2 } }] },
    2: { t: 5, e: [{ ty: 'BattleBuffNewWeapon', tr: ['onAttach'], a: { weapon_id: 100 } }] },
  }, {});
  assert.deepEqual(runBattleSim(['1'], ctx(78), graph), { fired: [], blocked: ['1'] });
});
