import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GravitationBulletUnit } from '../../public/js/simulators/physics/bullets/gravitation.js';
import { TICK_SECONDS } from '../../public/js/simulators/physics/constants.js';

const tick = (b) => { b.timeElapsed += TICK_SECONDS; b.Update(); };

test('the vortex flies its range, opens there, stays for hit_type.time, then ends', () => {
  const b = new GravitationBulletUnit({
    velocity: 10, yAngle: 0, range: 5, rangeOffset: 0, spawnX: 0, spawnY: 0,
    target: { x: 42, y: 13 }, hitTypeTime: 4 * TICK_SECONDS,
  });
  b.FixRange();
  b.InitSpeed();
  tick(b); tick(b);                                   // 2 a tick: 2, 4
  assert.equal(b.openedAt, null);
  tick(b);                                            // 6: past its range of 5
  assert.ok(b.openedAt !== null && !b.reachDestFlag);
  for (let i = 0; i < 3; i++) tick(b);
  assert.equal(b.reachDestFlag, false);
  assert.deepEqual(b.position, { x: 6, y: 0 }, 'the whirlpool does not move');
  tick(b);
  assert.equal(b.reachDestFlag, true);
});
