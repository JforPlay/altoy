import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countSalvos, countSalvosWithPreload, rollUpWeapon, salvoTimes } from '../../public/js/engine/damage/timeline.js';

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
  assert.equal(countSalvos(10, 0, 50, slowerAfterTwo), 4);
  assert.equal(countSalvosWithPreload(10, 0, 10, 49, 0, slowerAfterTwo), 3);   // 10, 20, 35, not 50
  assert.equal(rollUpWeapon(1, 10, { window: 50, stretch: slowerAfterTwo }).salvoCount, 4);
});

test('rollUpWeapon: total = salvo × count, dps = total / window', () => {
  const r = rollUpWeapon(1000, 6, { window: 90 });
  assert.equal(r.salvoCount, 16);
  assert.equal(r.total, 16000);
  assert.ok(approx(r.dps, 16000 / 90));
});

test('rollUpWeapon: strikes that are ready at the start come on top', () => {
  assert.equal(rollUpWeapon(10, 20, { window: 90, coolStart: 20, readySalvos: 2 }).salvoCount, 6);     // 0, 0, 20, 40, 60, 80
});
