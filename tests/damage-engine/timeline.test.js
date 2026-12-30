import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countSalvos, rollUpWeapon, salvoTimes } from '../../public/js/engine/damage/timeline.js';

const approx = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('countSalvos: ready-at-0 model = floor((window-delay)/interval) + 1', () => {
  assert.equal(countSalvos(6, 0, 90), 16);   // floor(90/6)+1
  assert.equal(countSalvos(7, 0, 90), 13);   // floor(12.85)+1
  assert.equal(countSalvos(10, 5, 90), 9);   // floor(8.5)+1
});

test('countSalvos: guards', () => {
  assert.equal(countSalvos(0, 0, 90), 0);
  assert.equal(countSalvos(6, 100, 90), 0);
});

test('a reload that changes with the salvos fired', () => {
  const slowerAfterTwo = (n) => (n >= 2 ? 5 : 0);
  assert.deepEqual(salvoTimes(10, 0, 50, slowerAfterTwo), [0, 10, 25, 40]);
  assert.deepEqual(salvoTimes(10, 3, 30), [3, 13, 23]);
  const seen = [];
  salvoTimes(10, 3, 30, (n, t) => { seen.push([n, t]); return 0; });
  assert.deepEqual(seen, [[1, 3], [2, 13], [3, 23]], 'told when that reload starts');
  assert.equal(countSalvos(10, 0, 50, slowerAfterTwo), 4);
  assert.equal(rollUpWeapon(1, 10, { window: 49, coolStart: 10, stretch: slowerAfterTwo }).salvoCount, 3);   // 10, 20, 35, not 50
  assert.equal(rollUpWeapon(1, 10, { window: 50, stretch: slowerAfterTwo }).salvoCount, 4);
});

test('rollUpWeapon: total = salvo × count, dps = total / window', () => {
  const r = rollUpWeapon(1000, 6, { window: 90 });
  assert.equal(r.salvoCount, 16);
  assert.equal(r.total, 16000);
  assert.ok(approx(r.dps, 16000 / 90));
});

test('rollUpWeapon: salvos that are ready at the start come on top, and the opening cooldown runs beside them', () => {
  const count = (opts) => rollUpWeapon(10, 20, { window: 90, ...opts }).salvoCount;
  assert.equal(count({}), 5);                                    // 0, 20, 40, 60, 80
  assert.equal(count({ coolStart: 20 }), 4);
  assert.equal(count({ coolStart: 20, readySalvos: 1 }), 5);
  assert.equal(count({ coolStart: 20, readySalvos: 2 }), 6);     // 0, 0, 20, 40, 60, 80
  assert.equal(rollUpWeapon(10, 20, { window: 10, coolStart: 20, readySalvos: 1 }).salvoCount, 1);
});
