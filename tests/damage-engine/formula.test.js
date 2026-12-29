import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeHitDamage } from '../../public/js/engine/damage/formula.js';

const approx = (a, b, eps = 0.01) => Math.abs(a - b) < eps;

// Shared fixture. stat=1000, ratio=100 → statScale = 1 + 1000*100*1e-4 = 11.
// correctedDmg = 100*1*100*0.01 = 100. base = 11*100 + 1 = 1101.
const attacker = { accuracy: 200, luck: 45, level: 125, reload: 200 };
const cannon = {
  attackAttribute: 'cannon', stat: 1000, damage: 100, corrected: 100, ratio: 100,
  potential: 1, bulletsPerSalvo: 1, damageType: [1.0, 0.8, 0.5], ammoType: 1,
  reloadMax: 240, label: '주포',
};
const lightTgt = { armorType: 1, evasion: 74, antiAir: 150, level: 125, luck: 45 };

test('cannon vs light: base, armorMod, hit/crit, expectedHit', () => {
  const r = computeHitDamage(attacker, cannon, lightTgt);
  assert.equal(r.base, 1101);
  assert.equal(r.armorMod, 1.0);
  assert.equal(r.airMitigation, 1);
  assert.equal(r.levelAdv, 1);
  assert.ok(approx(r.hitRate, 0.82464, 1e-4));    // 0.1 + 200/276
  assert.ok(approx(r.critRate, 0.13795, 1e-4));   // 0.05 + 200/2274
  assert.ok(approx(r.expectedHit, 1176.94, 0.1)); // 1101 * (1 + 0.13795*0.5)
});

test('heavy armor uses damageType[2]=0.5', () => {
  const r = computeHitDamage(attacker, cannon, { ...lightTgt, armorType: 3 });
  assert.equal(r.armorMod, 0.5);
  assert.ok(approx(r.expectedHit, 588.47, 0.1));  // half of light
});

test('air attribute applies AA mitigation 150/(AA+150)', () => {
  const air = { ...cannon, attackAttribute: 'air' };
  const r = computeHitDamage(attacker, air, { ...lightTgt, antiAir: 150 });
  assert.equal(r.airMitigation, 0.5);             // 150/300
  assert.ok(approx(r.expectedHit, 588.47, 0.1));  // light armorMod 1.0 × 0.5 mitigation
});

test('level advantage clamps at ±25 × 0.02', () => {
  const r = computeHitDamage({ ...attacker, level: 200 }, cannon, { ...lightTgt, level: 100 });
  assert.equal(r.levelAdv, 1.5);                  // +25 cap × 0.02 = +0.5
});

test('does not mutate inputs', () => {
  const a = { ...attacker }, w = { ...cannon }, t = { ...lightTgt };
  computeHitDamage(a, w, t);
  assert.deepEqual(a, attacker); assert.deepEqual(w, cannon); assert.deepEqual(t, lightTgt);
});

// Each case is a RATIO against the SAME target carrying a bare weapon, which cancels armorMod/crit/hit.
const bare = computeHitDamage(attacker, cannon, lightTgt).expectedHit;
const gain = (w, t) => {
  const tgt = { ...lightTgt, ...t };
  return computeHitDamage(attacker, { ...cannon, ...w }, tgt).expectedHit
       / computeHitDamage(attacker, cannon, tgt).expectedHit;
};

test('대갑 타상 계수 indexes on the TARGET armor class', () => {
  const w = { armorDamageRatio: { 1: 0.15, 3: 0.5 } };
  assert.ok(approx(gain(w, {}), 1.15, 1e-9));
  assert.ok(approx(gain(w, { armorType: 2 }), 1, 1e-9));
  assert.ok(approx(gain(w, { armorType: 3 }), 1.5, 1e-9));
});

test('특수 종류 피해 compounds per tag the target carries, and only those', () => {
  const w = { tagDamageRatio: { T_5: 0.1, N_99: 0.1, T_1: 9 } };
  assert.ok(approx(gain(w, { tags: ['T_5'] }), 1.1, 1e-9));
  assert.ok(approx(gain(w, { tags: ['T_5', 'N_99'] }), 1.21, 1e-9));
  assert.ok(approx(gain(w, { tags: ['T_2', 'N_97'] }), 1, 1e-9));
  assert.ok(approx(gain(w, {}), 1, 1e-9));
});

test('탄약 종류 피해 is the attacker bonus minus the target resist', () => {
  assert.ok(approx(gain({ ammoDamageRatio: 0.25 }, {}), 1.25, 1e-9));
  const resisted = computeHitDamage(attacker, cannon, { ...lightTgt, ammoReduce: 0.2 }).expectedHit;
  assert.ok(approx(resisted / bare, 0.8, 1e-9));
  const both = computeHitDamage(attacker, { ...cannon, ammoDamageRatio: 0.25 },
    { ...lightTgt, ammoReduce: 0.1 }).expectedHit;
  assert.ok(approx(both / bare, 1.15, 1e-9));
});

test('the three terms multiply together and with damageRatioBullet', () => {
  const g = gain(
    { armorDamageRatio: { 1: 0.15 }, tagDamageRatio: { T_5: 0.1 }, ammoDamageRatio: 0.25, damageRatio: 0.2 },
    { tags: ['T_5'] },
  );
  assert.ok(approx(g, 1.15 * 1.1 * 1.25 * 1.2, 1e-9));
});

test('a weapon carrying none of them is unchanged', () => {
  assert.equal(computeHitDamage(attacker, cannon, { ...lightTgt, tags: ['T_5', 'N_99'] }).expectedHit, bare);
});

test('a crit bonus adds to the rate inside its 0-1 limit, and to the ×1.5', () => {
  const plain = computeHitDamage(attacker, cannon, lightTgt);
  const both = computeHitDamage(attacker, { ...cannon, critRate: 0.2, critDamage: 0.5 }, lightTgt);
  assert.ok(approx(both.critRate, plain.critRate + 0.2, 1e-9));
  assert.equal(both.critMult, 2);
  assert.ok(approx(both.expectedHit / plain.expectedHit, (1 + both.critRate) / (1 + plain.critRate * 0.5), 1e-9));
  assert.equal(computeHitDamage(attacker, { ...cannon, critRate: 1 }, lightTgt).critRate, 1);
});

test('airResistPierce adds to the mitigation and shares its cap', () => {
  const air = { ...cannon, attackAttribute: 'air' };
  const tgt = { ...lightTgt, antiAir: 386 };      // 소류·META Tier 15
  const bare = computeHitDamage(attacker, air, tgt);
  assert.ok(approx(bare.airMitigation, 0.27985, 1e-4));            // 150/536, no pierce
  const pierced = computeHitDamage(attacker, { ...air, airResistPierce: 0.1 }, tgt);
  assert.ok(approx(pierced.airMitigation, 0.37985, 1e-4));         // + BASE_ARP, NOT ×
  assert.ok(approx(pierced.expectedHit / bare.expectedHit, 1.3574, 1e-3));
  assert.equal(computeHitDamage(attacker, { ...air, airResistPierce: 5 }, tgt).airMitigation, 1);
  assert.equal(computeHitDamage(attacker, { ...cannon, airResistPierce: 0.1 }, tgt).airMitigation, 1);
});
