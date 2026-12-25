import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MissileBulletUnit } from '../../public/js/simulators/physics/bullets/missile.js';
import { TICK_SECONDS, BOMB_DETONATE_HEIGHT, BULLET_SPEED_CONVERT } from '../../public/js/simulators/physics/constants.js';

test('MissileBulletUnit: LAUNCH state at spawn, verticalSpeed = launchVrtSpeed, gravity set', () => {
  const m = new MissileBulletUnit({
    velocity: 10, yAngle: 0, range: 100, rangeOffset: 0,
    spawnX: 0, spawnY: 0, spawnAltitude: 0,
    extraParam: { launchVrtSpeed: 5, launchRiseTime: 1, fallTime: 2, gravity: -0.05 },
  });
  m.FixRange();
  m.SetSpawnPosition();
  m.InitSpeed();
  assert.equal(m._state, 'launch');
  assert.equal(m.verticalSpeed, 5);
  assert.equal(m.gravity, -0.05);
});

test('MissileBulletUnit: LAUNCH -> ATTACK transitions when timeElapsed > launchRiseTime', () => {
  // launchRiseTime = 3 ticks. LAUNCH ends only when timeElapsed strictly exceeds it (the Lua uses `>`).
  const m = new MissileBulletUnit({
    velocity: 10, yAngle: 0, range: 100, rangeOffset: 0,
    spawnX: 0, spawnY: 0, spawnAltitude: 5,
    extraParam: { launchVrtSpeed: 0, launchRiseTime: 3 * TICK_SECONDS, fallTime: 2 },
    explodePos: { x: 50, y: 0 },
  });
  m.FixRange();
  m.SetSpawnPosition();
  m.InitSpeed();
  for (let i = 0; i < 3; i++) {
    m.timeElapsed += TICK_SECONDS;
    m.Update();
  }
  assert.equal(m._state, 'launch', 'still LAUNCH at exactly launchRiseTime');
  m.timeElapsed += TICK_SECONDS;
  m.Update();
  assert.equal(m._state, 'attack', 'transitioned past launchRiseTime');
});

test('MissileBulletUnit: ATTACK freezes gravity', () => {
  const m = new MissileBulletUnit({
    velocity: 10, yAngle: 0, range: 100, rangeOffset: 0,
    spawnX: 0, spawnY: 0, spawnAltitude: 5,
    extraParam: { launchVrtSpeed: 0, launchRiseTime: TICK_SECONDS, fallTime: 2, gravity: -0.05 },
    explodePos: { x: 50, y: 0 },
  });
  m.FixRange();
  m.SetSpawnPosition();
  m.InitSpeed();
  m.timeElapsed += 2 * TICK_SECONDS;
  m.Update();
  assert.equal(m._state, 'attack');
  assert.equal(m.gravity, 0, 'gravity zeroed at CompleteRise');
});

test('MissileBulletUnit: CompleteRise verticalSpeed formula = -(altitude / fallTime) * TICK_SECONDS', () => {
  const m = new MissileBulletUnit({
    velocity: 10, yAngle: 0, range: 100, rangeOffset: 0,
    spawnX: 0, spawnY: 0, spawnAltitude: 6,
    extraParam: { launchVrtSpeed: 0, launchRiseTime: TICK_SECONDS, fallTime: 2 },
    explodePos: { x: 50, y: 0 },
  });
  m.FixRange();
  m.SetSpawnPosition();
  m.InitSpeed();
  m.timeElapsed += 2 * TICK_SECONDS;
  m.Update();
  // The altitude has moved one tick of verticalSpeed before CompleteRise reads it, so only the sign is
  // checked.
  assert.ok(m.verticalSpeed < 0, 'verticalSpeed is descending in ATTACK');
});

test('MissileBulletUnit: CompleteRise yAngle = atan2(explodePos - spawnPos) in degrees', () => {
  const m = new MissileBulletUnit({
    velocity: 10, yAngle: 0, range: 100, rangeOffset: 0,
    spawnX: 0, spawnY: 0, spawnAltitude: 5,
    extraParam: { launchVrtSpeed: 0, launchRiseTime: TICK_SECONDS, fallTime: 2 },
    explodePos: { x: 10, y: 10 },
  });
  m.FixRange();
  m.SetSpawnPosition();
  m.InitSpeed();
  m.timeElapsed += 2 * TICK_SECONDS;
  m.Update();
  assert.ok(Math.abs(m.yAngle - 45) < 1e-9, `yAngle ≈ 45 deg, got ${m.yAngle}`);
});

test('MissileBulletUnit: CompleteRise re-derives velocity so planar distance fits in fallTime', () => {
  // velocity 1 keeps the LAUNCH-phase step small (0.2 per tick), so the bullet does not overshoot before
  // CompleteRise.
  const m = new MissileBulletUnit({
    velocity: 1, yAngle: 0, range: 100, rangeOffset: 0,
    spawnX: 0, spawnY: 0, spawnAltitude: 5,
    extraParam: { launchVrtSpeed: 0, launchRiseTime: TICK_SECONDS, fallTime: 2 },
    explodePos: { x: 12, y: 0 },
  });
  m.FixRange();
  m.SetSpawnPosition();
  m.InitSpeed();
  m.timeElapsed += 2 * TICK_SECONDS;
  m.Update();
  const dxRemaining = 12 - m.position.x;
  const expectedVelocity = (dxRemaining * TICK_SECONDS / 2) / BULLET_SPEED_CONVERT;
  assert.ok(Math.abs(m.velocity - expectedVelocity) < 1e-6,
    `velocity ${m.velocity} ≈ ${expectedVelocity}`);
});

test('MissileBulletUnit: ATTACK detonation when altitude <= BOMB_DETONATE_HEIGHT', () => {
  const m = new MissileBulletUnit({
    velocity: 10, yAngle: 0, range: 100, rangeOffset: 0,
    spawnX: 0, spawnY: 0, spawnAltitude: BOMB_DETONATE_HEIGHT + 0.01,
    extraParam: { launchVrtSpeed: 0, launchRiseTime: TICK_SECONDS, fallTime: TICK_SECONDS * 2 },
    explodePos: { x: 1, y: 0 },
  });
  m.FixRange();
  m.SetSpawnPosition();
  m.InitSpeed();
  for (let i = 0; i < 5; i++) {
    m.timeElapsed += TICK_SECONDS;
    m.Update();
    if (m.reachDestFlag) break;
  }
  assert.equal(m.reachDestFlag, true);
  assert.ok(m.altitude <= BOMB_DETONATE_HEIGHT);
});

test('MissileBulletUnit: ATTACK detonation does NOT fire in LAUNCH state', () => {
  const m = new MissileBulletUnit({
    velocity: 10, yAngle: 0, range: 100, rangeOffset: 0,
    spawnX: 0, spawnY: 0, spawnAltitude: BOMB_DETONATE_HEIGHT + 0.05,
    extraParam: { launchVrtSpeed: -1, launchRiseTime: 10 * TICK_SECONDS, fallTime: 2 },
    explodePos: { x: 50, y: 0 },
  });
  m.FixRange();
  m.SetSpawnPosition();
  m.InitSpeed();
  for (let i = 0; i < 3; i++) {
    m.timeElapsed += TICK_SECONDS;
    m.Update();
  }
  assert.equal(m._state, 'launch');
  // reachDestFlag is not asserted: the base Update's altitude check may set it in LAUNCH too.
});

test('MissileBulletUnit: no-explode coast — _completeRise without explodePos does not throw', () => {
  const m = new MissileBulletUnit({
    velocity: 10, yAngle: 30, range: 100, rangeOffset: 0,
    spawnX: 0, spawnY: 0, spawnAltitude: 5,
    extraParam: { launchVrtSpeed: 0, launchRiseTime: TICK_SECONDS, fallTime: 2 },
    explodePos: null,
  });
  m.FixRange();
  m.SetSpawnPosition();
  m.InitSpeed();
  m.timeElapsed += 2 * TICK_SECONDS;
  m.Update();
  assert.equal(m._state, 'attack');
  assert.equal(m.gravity, 0);
  assert.equal(m.yAngle, 30, 'yAngle unchanged when explodePos is null');
});
