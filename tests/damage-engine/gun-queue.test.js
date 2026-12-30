import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gunShots } from '../../public/js/engine/damage/gun-queue.js';
import { simulateAttacker, makeTarget } from '../../public/js/engine/damage/index.js';

const gun = (o) => ({ mounts: 1, block: 0.3, volley: 0, ready: 0, ...o, reload: () => o.reload });
const rounded = (times) => times.map((t) => Math.round(t * 100) / 100);

test('a lone gun waits for the attack animation, not for its own block time', () => {
  assert.deepEqual(rounded(gunShots([gun({ reload: 3 })], [], 10)[0]), [0.2, 3.4, 6.6, 9.8]);
});

test('the mounts of a gun fire one after the other, and the second one needs no animation of its own', () => {
  assert.deepEqual(rounded(gunShots([gun({ mounts: 2, reload: 3 })], [], 5)[0]), [0.2, 0.3, 3.4, 3.5]);
});

test('부포 waits until the 주포 volley is out', () => {
  const [main, sub] = gunShots([gun({ volley: 0.6, reload: 5 }), gun({ reload: 5 })], [], 4);
  assert.deepEqual(rounded(main), [0.2]);
  assert.deepEqual(rounded(sub), [0.8]);
});

test('a torpedo launch holds the guns for half a second', () => {
  assert.deepEqual(rounded(gunShots([gun({ reload: 3 })], [3.1], 5)[0]), [0.2, 3.6]);
});

/** weaponqueue.lua, battleweaponunit.lua and onCannonFire (battlecharacter.lua), frame by frame. */
function gameClock(guns, launches, window) {
  const STEP = 1 / 30;
  const weapons = guns.flatMap((g, k) => Array.from({ length: g.mounts }, () => ({ g, k, state: 'READY' })));
  const shots = guns.map(() => []);
  const timers = new Set();
  let now = 0, gcd = false, animation = null, waiting = null, next = 0, launching = 0;
  const doAttack = (w) => {
    if (w.launch) { launching--; return; }
    shots[w.k].push(now);
    const cool = () => { w.state = 'OVER_HEAT'; w.until = now + w.g.reload(); };
    if (w.g.volley > 0) timers.add({ left: w.g.volley, run: cool }); else cool();
  };
  const fire = (w, block) => {
    if (!gcd) { gcd = true; timers.add({ left: block, run: () => { gcd = false; } }); }
    w.state = 'ATTACK';
    if (!animation) { animation = { t: 0 }; waiting = [w]; } else if (waiting) waiting.push(w); else doAttack(w);
  };
  for (let frame = 0; frame * STEP <= window; frame++) {
    now = frame * STEP;
    for (const timer of frame ? [...timers] : []) {
      timer.left -= STEP;
      if (timer.left <= 1e-9) { timers.delete(timer); timer.run(); }
    }
    if (animation && frame) {
      animation.t += STEP;
      if (waiting && animation.t >= 0.2 - 1e-9) { const all = waiting; waiting = null; all.forEach(doAttack); }
      if (animation.t >= 1 - 1e-9) animation = null;
    }
    while (launches[next] <= now + 1e-9) { next++; launching++; fire({ launch: true }, 0.5); }
    if (gcd || launching || weapons.some((w) => w.state === 'ATTACK')) continue;
    for (const w of weapons) if (w.state === 'OVER_HEAT' && w.until <= now + 1e-9) w.state = 'READY';
    const ready = weapons.find((w) => w.state === 'READY');
    if (ready) fire(ready, ready.g.block);
  }
  return shots;
}

test('the shots match a frame-by-frame copy of the game', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (list) => list[Math.floor(random() * list.length)];
  let guns = 0, off = 0;
  for (let n = 0; n < 400; n++) {
    const ship = Array.from({ length: pick([1, 1, 2]) }, () => gun({
      mounts: pick([1, 1, 2, 3]), block: pick([0.2, 0.3, 0.4]), volley: pick([0, 0, 0.1, 0.2, 0.3, 0.45]), reload: 0.6 + random() * 8,
    }));
    const launches = [];
    for (let t = random() * 20; t < 78 && ship.length === 1; t += 15 + random() * 10) launches.push(t);
    const game = gameClock(ship, launches, 78);
    gunShots(ship, launches, 78).forEach((shots, i) => { guns++; off += Math.abs(shots.length - game[i].length) > 1 ? 1 : 0; });
  }
  assert.ok(off <= guns * 0.02, `${off} of ${guns} guns are more than one shot away from the game`);
});

test('a weapon with shots is counted by them, a mount at a time', () => {
  const weapon = { attackAttribute: 'cannon', stat: 100, damage: 10, corrected: 100, ratio: 100, bulletsPerSalvo: 4, mounts: 2,
    damageType: [1, 1, 1], reloadMax: 300, shots: [0.2, 0.3, 3.4, 3.5, 6.6] };
  const run = (window) => simulateAttacker({ accuracy: 100, luck: 50, level: 125, reload: 100 }, [weapon], makeTarget('heavy'), { window }).perWeapon[0];
  assert.equal(run(90).salvoCount, 2.5);
  assert.equal(run(3.45).salvoCount, 1.5);
});
