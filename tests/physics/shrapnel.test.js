// Splitting shells, one rule per test. Whole flights against the game's own code:
// tests/sim-weapon/barrage-golden.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ShrapnelBulletUnit, STATE } from '../../public/js/simulators/physics/bullets/shrapnel.js';
import { TICK_SECONDS } from '../../public/js/simulators/physics/constants.js';

const FAN = 'BattleBulletEmitter';
const CHILD = { type: 1, velocity: 10, range: 50 };

function shell({ link = {}, barrage = {}, extra = {}, child = CHILD, ...opts } = {}) {
  const b = new ShrapnelBulletUnit({
    velocity: 50, yAngle: 0, range: 5, rangeOffset: 0, spawnX: 0, spawnY: 0, spawnAltitude: 1,
    extraParam: { shrapnel: link && { 1: { barrage_ID: 1, bullet_ID: 'B', emitterType: FAN, ...link }, FXID: '' }, ...extra },
    barrages: { 1: barrage }, bulletTemplates: { B: child }, rng: () => 0.5, ...opts,
  });
  b.FixRange();
  b.InitSpeed();
  b.Start();
  return b;
}

/** Steps the shell; returns [tick, child] for everything it releases. */
function fly(b, ticks = 60) {
  const out = b.drainEmits().map((c) => [0, c]);
  for (let tick = 1; tick <= ticks && !b.reachDestFlag; tick++) {
    b.timeElapsed += TICK_SECONDS;
    b.Update();
    out.push(...b.drainEmits().map((c) => [tick, c]));
  }
  return out;
}

test('states only move forward', () => {
  const b = shell({ barrage: { first_delay: 9 } });
  assert.equal(b.GetCurrentState(), STATE.NORMAL);
  b.ChangeShrapnelState(STATE.SPLIT);
  b.ChangeShrapnelState(STATE.NORMAL);
  b.ChangeShrapnelState(STATE.SPIN);
  assert.equal(b.GetCurrentState(), STATE.SPLIT);
});

test('past its range it stops, waits lastTime, releases its children there, and is gone', () => {
  const quick = shell();
  const [[tick, child]] = fly(quick);
  assert.deepEqual(child.from, { x: 10, y: 0 });   // 10 a tick, range 5
  assert.equal(quick.reachDestFlag, true);
  const slow = fly(shell({ extra: { lastTime: 0.5 } }));
  assert.equal(slow.length, 1);
  assert.ok(slow[0][0] - tick >= 15, `${slow[0][0]} vs ${tick}`);
  assert.deepEqual(slow[0][1].from, { x: 10, y: 0 });
});

test('a lobbed shell splits at the top of its arc', () => {
  const b = shell({ range: 10000, gravity: -0.05, spawnAltitude: 5 });
  b.verticalSpeed = 0.07;   // 0.07, 0.02, -0.03
  fly(b, 1);
  assert.equal(b.GetCurrentState(), STATE.NORMAL);
  assert.equal(fly(b, 1).length, 1);
});

test('an initialSplit child leaves in flight, wave by wave, from where the shell is', () => {
  const out = fly(shell({ range: 10000, link: { initialSplit: true }, barrage: { senior_repeat: 2, senior_delay: 0.1 } }), 20);
  assert.deepEqual(out.map(([tick]) => tick), [0, 3, 6]);
  assert.deepEqual(out.map(([, c]) => c.from.x), [0, 30, 60]);
});

test('hitSplitOnly: running out of range releases nothing', () => {
  const b = shell({ extra: { hitSplitOnly: true } });
  assert.equal(fly(b).length, 0);
  assert.equal(b.reachDestFlag, true);
});

test('without a named emitter the children scatter; the fan step is ignored', () => {
  const barrage = { primal_repeat: 2, angle: 20, delta_angle: 10 };
  assert.deepEqual(fly(shell({ barrage })).map(([, c]) => c.barrageAngle), [20, 30, 40]);
  assert.deepEqual(fly(shell({ barrage, link: { emitterType: undefined } })).map(([, c]) => c.barrageAngle), [1, 1, 1]);
});

test('children start at the height of the shell (키리시마 11270 pellets)', () => {
  assert.equal(fly(shell({ spawnAltitude: 7 }))[0][1].altitude, 7);
});

test('base angle: ahead by default, the angle it was fired at, or where it points now', () => {
  const base = (inheritAngle, opts) => fly(shell({ link: { inheritAngle }, ...opts }))[0][1].baseAngle;
  assert.equal(base(undefined, { yAngle: 30 }), 0);
  assert.equal(base(undefined, { yAngle: 150 }), 180);
  assert.equal(base(1, { yAngle: 30 }), 30);
  assert.equal(base(1, { yAngle: 30, velocity: -50 }), 30, 'flying backwards does not change it');
  assert.ok(Math.abs(base(2, { yAngle: 30, velocity: -50 }) + 150) < 1e-9);
});

test('rotateOffset turns the pattern with the shell, squashed for the camera', () => {
  const [[, c]] = fly(shell({ yAngle: 90, link: { rotateOffset: true }, barrage: { offset_x: 4 } }));
  assert.ok(Math.abs(c.offset.x) < 1e-9 && Math.abs(c.offset.y - 8) < 1e-9, JSON.stringify(c.offset));
});

test('directHit appears on its target', () => {
  const b = shell({ extra: { directHit: true }, explodePos: { x: 40, y: 9 } });
  b.SetSpawnPosition();
  assert.deepEqual(b.position, { x: 40, y: 9 });
});
