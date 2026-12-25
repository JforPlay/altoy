import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LaserUnit } from '../../public/js/simulators/physics/weapons/laser-unit.js';
import { TICK_SECONDS } from '../../public/js/simulators/physics/constants.js';

function step(unit) {
  unit.timeElapsed += TICK_SECONDS;
  unit.Update();
}

const BARRAGE_A = {
  angle: 0, delta_angle: 5, first_delay: 0,
  offset_x: 0, offset_z: 0, delta_offset_x: 10, delta_offset_z: 10,
  delay: 0.13, senior_delay: 0, delta_delay: 1,
};
const BULLET_A = { modle_ID: 'beam', extra_param: {} };

function makeLaser(overrides = {}) {
  return new LaserUnit({
    hostPos: { x: 0, y: 0 },
    weaponTemplate: { bullet_ID: [9001], barrage_ID: [8001] },
    bulletTemplates: { 9001: BULLET_A },
    barrageTemplates: { 8001: BARRAGE_A },
    aimPos: null,
    foe: false,
    ...overrides,
  });
}

test('LaserUnit: first_delay==0 beam is created at DoAttack and exposes geometry', () => {
  const laser = makeLaser();
  laser.DoAttack();
  const beams = laser.getBeams();
  assert.equal(beams.length, 1);
  assert.deepEqual(beams[0].position, { x: 0, y: 0 });
  assert.equal(beams[0].angle, 0);
  assert.equal(laser.finished, false);
});

test('LaserUnit: beam sweeps += delta_angle each tick while active', () => {
  const laser = makeLaser();
  laser.DoAttack();
  step(laser);
  assert.equal(laser.getBeams()[0].angle, 5);
  step(laser);
  assert.equal(laser.getBeams()[0].angle, 10);
});

test('LaserUnit: beam finishes at `delay` lifetime and the weapon enters cooldown', () => {
  const laser = makeLaser();
  laser.DoAttack();
  let guard = 0;
  while (!laser.finished && guard < 50) { step(laser); guard++; }
  assert.equal(laser.finished, true);
  assert.equal(guard, 4, 'finished on the 4th tick (lifetime 0.13s)');
  assert.equal(laser.getBeams().length, 0, 'no live beams after finish');
});

test('LaserUnit: staggered start — a first_delay > 0 beam is not created until elapsed passes it', () => {
  const laser = makeLaser({
    weaponTemplate: { bullet_ID: [9001], barrage_ID: [8002] },
    barrageTemplates: { 8002: { ...BARRAGE_A, first_delay: 0.05 } },
  });
  laser.DoAttack();
  assert.equal(laser.getBeams().length, 0, 'not created at DoAttack (first_delay 0.05)');
  step(laser);
  assert.equal(laser.getBeams().length, 0);
  step(laser);
  assert.equal(laser.getBeams().length, 1);
});

test('LaserUnit: aim angle from aimPos rotates the beam (player/friendly atan2)', () => {
  const laser = makeLaser({ aimPos: { x: 0, y: 10 } });
  laser.DoAttack();
  assert.equal(laser.getBeams()[0].angle, 90);
});

test('LaserUnit: beam re-anchors to a moved host', () => {
  const laser = makeLaser();
  laser.DoAttack();
  laser.updateHostPos({ x: 25, y: -5 });
  step(laser);
  assert.deepEqual(laser.getBeams()[0].position, { x: 25, y: -5 });
});
