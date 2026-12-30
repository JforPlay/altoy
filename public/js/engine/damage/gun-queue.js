/**
 * When the automatic guns of one ship fire (weaponqueue.lua). Every mount is a weapon of its own (battleplayerunit.lua
 * setWeapon), and only one of them fires at a time: the next waits until the volley is out and `block` seconds have passed.
 * The reload runs beside the block, so a gun that never waits is slowed by its volley and the attack animation alone.
 */
import { GAME_STEP } from './constants.js';

/**
 * Seconds from the start of the attack animation to the shot, and to its end (`action` and `finish` in the ship models:
 * 0.17 to 0.2 and 1.0 on nearly every gun ship). A shot that falls inside the animation needs no new one.
 */
const SHOT_AT = 0.2;
const ANIMATION = 1;

/** A 전함 주포 or a torpedo tube holds the guns this long (its `recover_time`); the guns do not hold it. */
const LAUNCH_BLOCK = 0.5;

/** The game looks at its guns once per step. */
const onStep = (t) => Math.ceil(t / GAME_STEP - 1e-6) * GAME_STEP;

/**
 * guns: slot order, [{ mounts, block, volley, ready, reload(n, t): seconds of the reload that starts at t after n shots }]
 * launches: ascending seconds. Returns the shots of each gun, every mount one.
 */
export function gunShots(guns, launches, window) {
  const shots = guns.map(() => []);
  const mounts = guns.flatMap((gun, i) => Array.from({ length: gun.mounts }, () => ({ gun, i, fired: 0, ready: gun.ready })));
  let free = 0, leaves = 0, animationEnd = 0, next = 0;
  const leave = (t) => {
    if (t >= animationEnd) { leaves = onStep(t + SHOT_AT); animationEnd = t + ANIMATION; }
    return Math.max(t, leaves);
  };
  while (mounts.length) {
    const t = onStep(Math.max(free, Math.min(...mounts.map((m) => m.ready))));
    if (launches[next] <= t) {
      const at = onStep(launches[next++]);
      free = Math.max(free, at + LAUNCH_BLOCK, leave(at));
      continue;
    }
    if (t > window) break;
    // The first in slot order, not the one that has waited longest.
    const mount = mounts.find((m) => m.ready <= t);
    const at = leave(t);
    if (at <= window) shots[mount.i].push(at);
    const out = onStep(at + mount.gun.volley);
    mount.ready = out + mount.gun.reload(++mount.fired, out);
    free = Math.max(t + (mount.gun.block || GAME_STEP), out);
  }
  return shots;
}
