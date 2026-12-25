import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dotTickDamage, dotApplyChance, settleBurns } from '../../public/js/engine/damage/dot.js';

// 起火 (buff 311).
const IGNITE = { life: 15.1, int: 3, a: 'cannon', num: 5, k: 0.6 };
// 라이온 151222 — permanent, leveled, and the only reachable burn with injureRatio.
const LION = {
  life: 0, int: 3, a: 'cannon', num: 10, k: 0.62, inj: 0.1,
  lv: { 1: { num: 10, k: 0.62 }, 10: { num: 100, k: 0.8 } },
};

test('attach chance is per bullet, so a volley is far likelier than one shot', () => {
  // rant 100 = 1%: one bullet is 1%, twenty is 18%.
  assert.equal(Number(dotApplyChance({ rant: 100, bullets: 1 }).toFixed(4)), 0.01);
  assert.ok(dotApplyChance({ rant: 100, bullets: 20 }) > 0.17);
});

test('a miss blocks the attach unless the bullet says hit_ignore', () => {
  const missy = { rant: 10000, bullets: 1, hitRate: 0.8 };
  assert.equal(dotApplyChance(missy), 0.8);
  assert.equal(dotApplyChance({ ...missy, hitIgnore: true }), 1);
});

test('라이온 lv10 reads floor(number + corrected x (1+화력%) x k), at the level of the bullet', () => {
  // GetCorrectedDMG 200 (damage 200 x corrected 100 x 1%), 화력 400.
  const ctx = { correctedDmg: 200, stat: 400 };
  assert.equal(dotTickDamage(LION, { ...ctx, level: 10 }), Math.floor(100 + 200 * 5 * 0.8));
  assert.equal(dotTickDamage(LION, { ...ctx, level: 1 }), Math.floor(10 + 200 * 5 * 0.62));
  assert.equal(dotTickDamage(LION, ctx), dotTickDamage(LION, { ...ctx, level: 1 }));
  assert.equal(dotTickDamage(IGNITE, { correctedDmg: 50, stat: 300 }), Math.floor(5 + 50 * 4 * 0.6));
});

test('a payload the sim cannot evaluate returns null so the caller can disclose it', () => {
  const ctx = { correctedDmg: 50, stat: 300 };
  assert.equal(dotTickDamage({ life: 12, int: 1, a: 'cannon', num: 5, k: 0.4, chp: 0.015 }, ctx), null);
  assert.equal(dotTickDamage({ life: 5, int: 0, a: 'cannon', num: 1, k: 0 }, ctx), null);
  assert.equal(dotTickDamage(null, ctx), null);
});

const every = (gap, p = 1, start = 0) => {
  const out = [];
  for (let t = start; t < 78; t += gap) out.push({ t, p });
  return out;
};
const burn = (landings, over) => ({ buffId: 311, dot: IGNITE, group: 1, landings, ...over });
const settle = (...burns) => {
  const settled = settleBurns(burns, 78);
  return { settled, ticks: burns.map((b) => +b.ticks.toFixed(2)) };
};

test('uptime: each landing refreshes the life, and life 0 never expires', () => {
  assert.equal(settle(burn(every(10))).settled[0].uptime, 78, 'refreshed before it decays');
  assert.equal(settle(burn(every(20))).settled[0].uptime.toFixed(1), '60.4', 'four lives of 15.1');
  assert.equal(settle(burn([{ t: 70, p: 1 }])).settled[0].uptime, 8, 'the fight ends first');
  assert.equal(settle(burn([{ t: 8, p: 1 }], { dot: LION })).settled[0].uptime, 70);
  assert.equal(settle(burn([{ t: 0, p: 0 }])).settled[0].uptime, 0);
});

test('bullets that land in the same instant are one application', () => {
  const one = settle(burn([{ t: 0, p: 1 }])).ticks;
  assert.deepEqual(settle(burn([{ t: 0, p: 1 }, { t: 0, p: 1 }, { t: 0, p: 1 }])).ticks, one);
});

test('a chancy landing is worth its chance', () => {
  assert.equal(settle(burn([{ t: 0, p: 0.2 }])).ticks[0], +(0.2 * 15.1 / 3).toFixed(2));
});

test('two shooters of the same burn share ONE instance, and the first to land keeps it', () => {
  assert.deepEqual(settle(burn(every(10)), burn(every(10, 1, 2))).ticks, [26, 0]);
  const [a, b] = settle(burn(every(10, 0.5)), burn(every(10, 0.5))).ticks;
  assert.ok(a + b < 26 && a > b && b > 0, 'equal chances: the one listed first is only slightly ahead');
});

test('a second shooter prolongs a burn that would have run out', () => {
  const [alone] = settle(burn(every(20))).ticks;
  const [mine, other] = settle(burn(every(20)), burn(every(20, 1, 10))).ticks;
  assert.ok(mine > alone);
  assert.deepEqual([mine, other], [26, 0]);
});

test('a higher group level replaces the burn, a lower one only refreshes it', () => {
  const low = burn(every(10));
  const high = burn([{ t: 39, p: 1 }], { group: 4 });
  assert.deepEqual(settle(low, high).ticks, [13, 13]);
  assert.deepEqual(settle(burn([{ t: 0, p: 1 }], { group: 4 }), burn(every(10, 1, 5))).ticks, [26, 0]);
});

test('different buffs burn side by side', () => {
  assert.deepEqual(settle(burn(every(10)), burn(every(10), { buffId: 312 })).ticks, [26, 26]);
});
