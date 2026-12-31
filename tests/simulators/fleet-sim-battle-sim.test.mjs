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

test('a chance with a cooldown on onFire casts as often as real dice do', () => {
  const events = Array.from({ length: 27 }, (_, i) => ({ t: i * 3, names: ['onFire'], slot: 1, attr: 'cannon' }));
  const graph = g({ 1: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onFire'], a: { skill_id: 9, time: 10, rant: 5000 } }] } }, { 9: fireSkill(100) });
  // From salvo i on: a cast takes the next three salvos with it (10 s of cooldown), a failed roll costs nothing.
  const casts = (i) => (i >= events.length ? 0 : 0.5 * (1 + casts(i + 4)) + 0.5 * casts(i + 1));
  const { fired } = runBattleSim(['1'], ctx(78, events), graph);
  // The battle opens inside that cooldown, so the salvo at 12 s is the first to roll.
  assert.ok(Math.abs(fired[0].activations - casts(4)) < 0.001, `${fired[0].activations}, dice ${casts(4)}`);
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

test('a cast whose tag comes from an unraised trigger is disclosed, not silently zero', () => {
  const graph = g(
    { 1: { e: [
      { ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, ...tagGate('On') } },
      { ty: 'BattleBuffAddBuff', tr: ['onBeHit'], a: { buff_id: 2 } },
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
  assert.deepEqual(row.slots, [1]);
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

  const dead = runBattleSim(['1'], ctx(78, events), mk('onBeHit'));
  assert.deepEqual(dead.fired, [], 'the counter can never reach its threshold');
  assert.deepEqual(dead.blocked, ['1'], 'and that must be DISCLOSED, not silently zero');

  const live = runBattleSim(['1'], ctx(78, events), mk('onFire'));
  assert.ok(live.fired.length, 'a live counter still fires');
  assert.deepEqual(live.blocked, [], 'a live counter is not disclosed');
});

test('a mounted weapon that waits for a tag only hits taken hand out is disclosed', () => {
  const graph = g({
    1: { t: 0, e: [
      { ty: 'BattleBuffCastSkill', tr: ['onBeHit'], a: { skill_id: 8 } },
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
  assert.deepEqual(runBattleSim(['1', '2'], ctx(78), mk('onBeHit')).blocked, ['1', '2']);
  assert.deepEqual(runBattleSim(['1', '2'], ctx(78), mk('onStartGame')).blocked, [], 'it counts, only not far enough');
  const half = mk('onStartGame');
  half.b[1].e.push({ ty: 'BattleBuffCastSkill', tr: ['onBeHit'], a: { skill_id: 8 } });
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

test('a skill that fires her own weapon once more counts like a barrage', () => {     // 어뢰 연사 2051
  const again = { 9: { e: [{ ty: 'BattleSkillWeaponFire', a: { weaponType: 'TorpedoWeapon' } }] } };
  const graph = g({ 1: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onTorpedoWeaponFire'], a: { skill_id: 9, rant: 3000, time: 10 } }] } }, again);
  const events = [5, 25, 45, 65].map((t) => ({ t, names: ['onTorpedoWeaponFire'], slot: 2 }));
  const { fired: [row], blocked } = runBattleSim(['1'], ctx(78, events), graph);
  assert.equal(row.weaponId, 'TorpedoWeapon');
  assert.ok(Math.abs(row.activations - 0.9) < 1e-9, 'the chance opens in its cooldown, so three launches at 30%');
  assert.deepEqual(blocked, []);
  const fatal = g({ 1: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onBeforeFatalDamage'], a: { skill_id: 9 } }] } }, again);     // 히류 10450
  assert.deepEqual(runBattleSim(['1'], ctx(78, events), fatal), { fired: [], blocked: ['1'] });
});

// ---- hits: battledataproxylogic.lua raises onBulletCollide for every shell that touches, onBulletHit for those that do not miss.
const salvos = (every, over) => Array.from({ length: Math.floor(78 / every) }, (_, i) => ({ t: (i + 1) * every, names: ['onFire'], slot: 1, weaponType: 2, shells: 5, ...over }));
const hitCount = (trigger, a) => g({ 1: { e: [
  { ty: 'BattleBuffCount', tr: [trigger], a: { countType: 700, ...a } },
  { ty: 'BattleBuffCastSkill', tr: ['onBattleBuffCount'], a: { countType: 700, skill_id: 9 } },
] } }, { 9: fireSkill(100) });
/** 팬시 150560: every hit adds a stack to a mark on the enemy, the full mark casts and goes. */
const mark = (need, a = {}, onFull = []) => g({
  1: { e: [{ ty: 'BattleBuffAddBuff', tr: ['onBulletHit'], a: { buff_id: 2, index: [1], ...a } }] },
  2: { s: need, e: [
    { ty: 'BattleBuffCount', tr: ['onAttach', 'onStack'], a: { countType: 700, countTarget: need } },
    { ty: 'BattleBuffCastSkill', tr: ['onBattleBuffCount'], a: { countType: 700, skill_id: 9 } },
    { ty: 'BattleBuffCleanse', tr: ['onBattleBuffCount'], a: { countType: 700, buff_id_list: [2] } }, ...onFull,
  ] },
}, { 9: fireSkill(100) });
const shotsOf = (graph, events, over = {}) => runBattleSim(['1'], { ...ctx(78, events), ...over }, graph);

test('「N회 명중마다」 counts the shells of the slot it names, wherever a salvo ends', () => {     // 키타카제 18180
  const graph = hitCount('onBulletCollide', { countTarget: 8, index: [2] });
  const { fired: [row], blocked } = shotsOf(graph, [...salvos(10, { slot: 2 }), ...salvos(3)]);
  assert.equal(row.activations, 4, '35 torpedoes hit: at the 8th, 16th, 24th and 32nd');
  assert.deepEqual(row.shots.map((s) => Math.round(s.t)), [20, 40, 50, 70]);
  assert.deepEqual([row.countTarget, row.slots, row.hits], [8, [2], true]);
  assert.deepEqual(blocked, []);
  assert.deepEqual(shotsOf(graph, salvos(10)).fired, [], 'the other slot does not count');
});

test('a shell counts when it arrives, not when it leaves', () => {
  const { fired: [row] } = shotsOf(hitCount('onBulletCollide', { countTarget: 5 }), salvos(20, { flight: 2 }));
  assert.deepEqual(row.shots.map((s) => Math.round(s.t)), [22, 42, 62]);
});

test('a miss touches, but leaves no mark', () => {
  const half = { hitRate: 0.5 };
  assert.equal(shotsOf(mark(5), salvos(10)).fired[0].activations, 7);
  assert.equal(shotsOf(mark(5), salvos(10), half).fired[0].activations, 3, '17 of 35 hit');
  assert.equal(shotsOf(hitCount('onBulletCollide', { countTarget: 5 }), salvos(10), half).fired[0].activations, 7);
});

test('a mark asks for the weapon type of the shell', () => {     // 르 테리블 14930
  assert.equal(shotsOf(mark(5, { weaponType: 2 }), salvos(10)).fired[0].activations, 7);
  const other = shotsOf(mark(5, { weaponType: 23 }), salvos(10));
  assert.deepEqual(other, { fired: [], blocked: [] });
});

test('a barrage counts its own hits by the index it fires with', () => {     // 비토리오 쿠니베르티 18950
  const graph = hitCount('onBulletCollide', { countTarget: 10, index: [18950] });
  graph.b[1].e.push({ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 8, time: 10 } });
  graph.s[8] = { e: [{ ty: 'BattleSkillFire', a: { weapon_id: 200, equip_index: 18950, aim: 1 } }, ...fireSkill(300).e] };
  const asked = [];
  const shellsOf = (id, aimed) => { asked.push([id, aimed]); return { shells: 2.5, weaponType: 1, flight: 0.5 }; };
  const { fired, blocked } = shotsOf(graph, salvos(3), { shellsOf });
  assert.equal(fired.find((r) => r.weaponId === 100).activations, 1, '7 casts of 2.5 hits');
  assert.deepEqual(asked, [[200, true]], 'only the barrage somebody listens to, and once');
  assert.deepEqual(blocked, []);
});

test('hits by an index none of her skills fires with are disclosed', () => {     // 라이잘린 109010: the shots of an [아이템]
  assert.deepEqual(shotsOf(hitCount('onBulletHit', { countTarget: 1, index: [109] }), salvos(3)), { fired: [], blocked: ['1'] });
});

test('a mark on the enemy sees her side as its enemy, and she can spend it', () => {     // 르 테리블·META 802440
  const combo = (n) => ({ ship_tag_list: ['combo'], ...n });
  const graph = g({
    1: { e: [
      { ty: 'BattleBuffAddBuff', tr: ['onBulletHit'], a: { buff_id: 2, index: [1] } },
      { ty: 'BattleBuffCastSkill', tr: ['onTorpedoWeaponFire'], a: { skill_id: 9, check_target: ['TargetSelf', 'TargetShipTag'], ...combo({ minTargetNumber: 1 }) } },
    ] },
    2: { s: 15, e: [
      { ty: 'BattleBuffCount', tr: ['onAttach', 'onStack'], a: { countType: 700, countTarget: 15 } },
      { ty: 'BattleBuffCastSkill', tr: ['onBattleBuffCount'], a: { countType: 700, skill_id: 8, check_target: ['TargetAllHarm', 'TargetShipTag'], ...combo({ maxTargetNumber: 0 }) } },
    ] },
  }, {
    8: { e: [editTag('combo', 1)] },
    9: { e: [editTag('combo', -1), ...fireSkill(100).e, { ty: 'BattleSkillConsumeBuff', a: { buff_id: 2, consume_count: 15 } }] },
  });
  const tubes = salvos(6, { names: ['onTorpedoWeaponFire'], slot: 2, weaponType: 16 });
  const { fired: [row], blocked } = shotsOf(graph, [...salvos(5), ...tubes]);
  assert.deepEqual(row.shots.map((s) => Math.round(s.t)), [18, 36, 54, 66], '15 hits by 15, 30, 50 and 65 seconds, then the next torpedo');
  assert.deepEqual(blocked, []);
});

test('a tag on the enemy is not hers', () => {     // 뱀파이어·META 801170
  const graph = mark(5, {}, [{ ty: 'BattleBuffAddTag', tr: ['onAttach', 'onRemove'], a: { tag: 'On' } }]);
  graph.b[1].e.push({ ty: 'BattleBuffCastSkill', tr: ['onFire'], a: { skill_id: 8, ...tagGate('On') } });
  graph.s[8] = fireSkill(200);
  assert.deepEqual(shotsOf(graph, salvos(3)).fired.map((r) => r.weaponId), [100]);
});

test('a buff hears the hits of the ship that holds it', () => {
  const given = (buff) => ({
    b: { 1: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onStartGame'], a: { skill_id: 7 } }] }, 2: buff },
    s: { 7: { e: [{ ty: 'BattleSkillAddBuff', a: { buff_id: 2, exceptCaster: true } }] }, 9: fireSkill(100) },
  });
  // 니나 112230 marks her allies: their hits count, not hers.
  assert.deepEqual(shotsOf(given(hitCount('onBulletCollide', { countTarget: 5 }).b[1]), salvos(3)).fired, []);
  // 오와리 17060: her friend carries the buff, and what it does at its end comes back to her. Alone she has no friend.
  const friend = given({ t: 20, e: [{ ty: 'BattleBuffCastSkill', tr: ['onRemove'], a: { skill_id: 9 } }] });
  const among = (n) => shotsOf(friend, [], { unit: { slot: 0, fleet: Array.from({ length: n }, (_, slot) => ({ slot, tags: new Set() })) } }).fired;
  assert.deepEqual(among(2).map((r) => Math.round(r.first)), [20]);
  assert.deepEqual(among(1), []);
});

/** Buff 1 gives buff 2 through the edge under test; buff 2 lasts one second and fires once when it arrives. */
const gives = (tr, a) => g({
  1: { e: [{ ty: 'BattleBuffAddBuff', tr: [tr], a: { buff_id: 2, ...a } }] },
  2: { t: 1, e: [{ ty: 'BattleBuffCastSkill', tr: ['onAttach'], a: { skill_id: 9 } }] },
}, { 9: fireSkill(100) });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const total = (graph, events) => shotsOf(graph, events).fired.reduce((n, r) => n + r.activations, 0);

test('a buff that is given on a timer waits its turn again after a failed roll, however often', () => {     // battlebuffaddbuff.lua onUpdate
  near(total(gives('onUpdate', { time: 20, rant: 7000 }), []), 0.7 * 3);     // 소브라지텔니 15280, at 20, 40 and 60 seconds
  near(total(gives('onUpdate', { time: 20, quota: 1 }), []), 3);
});

test('a buff that is given on an event knows no cooldown', () => {     // 알제리·META 800852, 모모 111070
  near(total(gives('onFire', { time: 5, rant: 2500 }), salvos(10)), 0.25 * 7);
  near(total(gives('onStartGame', { time: 1, quota: 1 }), []), 1);
});

test('an extra salvo is named after the salvo that set it off, also when it waits a while', () => {     // 타에카제 151570
  const later = (id) => ({ t: 2.2, e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: id, time: 2, quota: 1 } }] });
  const chain = (last) => g({
    1: { e: [{ ty: 'BattleBuffAddBuff', tr: ['onTorpedoWeaponFire'], a: { buff_id: 2 } }] }, 2: later(7), 3: later(9),
  }, { 7: { e: [{ ty: 'BattleSkillAddBuff', a: { buff_id: 3 } }] }, 9: { e: [last] } });
  const tubes = salvos(20, { names: ['onFire', 'onTorpedoWeaponFire'], slot: 2 });
  const [row] = shotsOf(chain({ ty: 'BattleSkillWeaponFire', a: { weaponType: 'TorpedoWeapon' } }), tubes).fired;
  assert.deepEqual([row.trigger, row.period, row.activations, Math.round(row.first)], ['onTorpedoWeaponFire', 0, 3, 24]);
  assert.equal(shotsOf(chain(fireSkill(100).e[0]), tubes).fired[0].trigger, 'onUpdate', 'a barrage keeps its rhythm');
});

test('a mark on the enemy can ask for another of her marks there', () => {     // 모가도르 17965: 절창, which her slash keeps up
  const asks = (tag) => shotsOf(g({
    1: { e: [{ ty: 'BattleBuffAddBuff', tr: ['onBulletHit'], a: { buff_id: 2, index: [1] } }] },
    2: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onAttach'], a: { skill_id: 9, check_target: ['TargetSelf', 'TargetShipTag'], ship_tag_list: [tag], minTargetNumber: 1 } }] },
  }, { 9: fireSkill(100) }), salvos(10)).fired.length;
  assert.deepEqual([asks('crack'), asks('flood')], [1, 0]);
});

test('a mark on the enemy finds her by her tag', () => {     // 모가도르 17964
  const finds = (tag) => shotsOf(g({
    1: { e: [{ ty: 'BattleBuffAddBuff', tr: ['onBulletHit'], a: { buff_id: 2, index: [1] } }] },
    2: { e: [{ ty: 'BattleBuffAddBuff', tr: ['onAttach'], a: { buff_id: 3, target: ['TargetAllHarm', 'TargetShipTag'], ship_tag_list: [tag] } }] },
    3: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onAttach'], a: { skill_id: 9 } }] },
  }, { 9: fireSkill(100) }), salvos(10), { unit: { slot: 0, tags: ['Mogador'], fleet: [{ slot: 0, tags: new Set(['Mogador']) }] } });
  assert.equal(finds('Mogador').fired.length, 1);
  assert.deepEqual(finds('Other'), { fired: [], blocked: [] });
});

test('a shield that has to break is disclosed', () => {     // 모가도르 17953
  const graph = g({ 1: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onRemove'], a: { skill_id: 9, effectAttachData: ['BattleBuffRecordShield<=0'] } }] } }, { 9: fireSkill(100) });
  assert.deepEqual(shotsOf(graph, []), { fired: [], blocked: ['1'] });
});

test('a cast that comes once states no rhythm', () => {     // 뇌격예비 2161: 「전투 개시 10초 후」
  const once = g({ 1: { e: [{ ty: 'BattleBuffCastSkill', tr: ['onUpdate'], a: { skill_id: 9, time: 10, quota: 1 } }] } }, { 9: fireSkill(100) });
  const [row] = shotsOf(once, []).fired;
  assert.deepEqual([row.period, Math.round(row.first), row.activations], [0, 10, 1]);
});
