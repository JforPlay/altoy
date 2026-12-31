/**
 * Mirrors battlebulletunit.lua and battleshrapnelbulletfactory.lua. NOT in the game data, so assumed: the
 * boss stands still, level with the shooter, at one of TRACE_DISTANCES, with the hitbox 15 of 24 META bosses
 * share. Screen edges and mid-flight turns by `trans_ID` / `circle` are not modelled.
 */
import { emitterShots } from './salvo-timing.js';

const T = { CANNON: 1, BOMB: 2, TORPEDO: 3, SHRAPNEL: 5, ANTI_AIR: 6, ANTI_SEA: 7, EFFECT: 9, BEAM: 10, VORTEX: 11, SPACE_LASER: 14, TRIGGER_BOMB: 16 };
/**
 * battleconst.lua OXY_STATE FLOAT: a blast whose `diveFilter` has it spares every target that is not a diving submarine.
 * Depth charges have it, and so does the picture many bombs drop beside the one that hurts. A shell never reads it.
 */
const SURFACED = 1;
/** battleconfig.lua calcFPS */
const FPS = 30;
/** units per frame per point of `velocity`: 60 / viewFPS × BulletSpeedConvertConst */
const SPEED = 0.2;
const RAD = Math.PI / 180;
/** cos(10°): a tracker stops steering once it points this close to its target */
const TRACKER_ANGLE = Math.cos(10 * RAD);
const BOSS = { x: 5.5 / 2, z: 10 / 2 };

/**
 * Shooter to boss, by row. battleconfig.lua MAIN_UNIT_POS parks the back row at x -105 and most stage bosses
 * stand at x -15 to 0; the vanguard closes to middle range. Steps of 5, because crossing volleys connect only
 * near one range.
 */
export const TRACE_DISTANCES = { vanguard: [25, 30, 35, 40, 45, 50, 55, 60], main: [90, 95, 100, 105] };
/** Least share of a barrage counted: boss and ship both move, so some strays connect. */
export const MIN_HIT_SHARE = 0.1;
/** A shorter range than this is a burst on the spot, not a shell that falls short. */
const LOCAL_RANGE = 12;

/** Seconds until a shell reaches the boss, over the middle of the distances. A shell that starts slower than 1 speeds up. */
export function flightTime(velocity, row = 'vanguard') {
  const distances = TRACE_DISTANCES[row];
  return distances.reduce((a, b) => a + b, 0) / distances.length / (Math.max(1, Math.abs(velocity || 0)) * SPEED * FPS);
}

/** Frames until `now` is past `sec`: the game compares with a strict `<` on the 30 fps clock. */
const wait = (sec) => Math.floor(sec * FPS + 1e-6) + 1;
const ticks = (sec, first, every) => Math.max(0, Math.floor((sec * FPS + 1e-6 - first) / every) + 1);

/**
 * A bullet damages a target once however far it pierces (battledataproxylogic.lua HandleBulletHit returns on
 * IsCollided). The vortex ticks for `hit_type.time`. Its closing `exploDMG` (a flat 15) is not counted.
 */
export function hitsPerBullet(bullet) {
  if ([T.EFFECT, T.ANTI_AIR, T.ANTI_SEA].includes(bullet.type)) return 0;
  if (bullet.damage_type?.every((x) => x === 0)) return 0;
  if ([T.BOMB, T.TRIGGER_BOMB].includes(bullet.type) && bullet.extra_param?.diveFilter?.includes(SURFACED)) return 0;
  if (bullet.type !== T.VORTEX) return 1;
  const { time, interval = 0.2 } = bullet.hit_type;
  const { alert_duration: alert = 0, noIntervalDMG } = bullet.extra_param;
  if (noIntervalDMG) return 0;
  return ticks(time, wait(alert), wait(interval));
}

/**
 * Hits of a beam (battlebeamunit.lua) or a space laser (battlespacelaserunit.lua), null for a shell. `life`: seconds
 * until the buff that mounted the weapon takes it off. A beam lies from its ship straight ahead, a barrage's
 * `delta_offset_x` long and `delta_offset_z` wide; a space laser opens on its target and follows it.
 */
export function areaHits(bullet, barrage, life, row = 'vanguard') {
  if (bullet.type === T.SPACE_LASER) {
    const { aim_time: aim = 0, attack_time: lasts } = bullet.extra_param;
    return ticks(Math.min(lasts, life - aim), 1, wait(bullet.hit_type.interval));
  }
  if (bullet.type !== T.BEAM) return null;
  const { angle, offset_x: x, offset_z: z, delta_offset_x: length, delta_offset_z: width } = barrage;
  const distances = TRACE_DISTANCES[row];
  const covered = distances.filter((distance) => distance - BOSS.x <= x + length
    && Math.abs(z + Math.tan(angle * RAD) * (distance - x)) <= BOSS.z + width / 2);
  return ticks(Math.min(barrage.delay, life - barrage.first_delay), wait(barrage.senior_delay), wait(barrage.delta_delay))
    * Math.max(MIN_HIT_SHARE, covered.length / distances.length);
}

/** Random spread runs in even golden-ratio steps, so it is repeatable. */
function shots(barrage, shotgun = false) {
  let n = 0;
  return barrage
    ? emitterShots(barrage, { shotgun, angleRange: barrage.angle || 0, random: () => (++n * 0.618034) % 1 })
    : [];
}

const list = (v) => Object.keys(v || {}).filter((k) => Number.isInteger(+k)).map((k) => v[k]);
const aimAt = (x, z, distance) => Math.atan2(-z, distance - x) / RAD;

/**
 * `reach` stretches the range to the boss: ships close in, so falling short is not a miss. A shell that
 * splits keeps its own, because that is where it splits. `spread` is the part of `angle` that comes from the
 * barrage.
 */
function fly(bullet, x0, z0, angle, distance, { spread = 0, stop = true, reach = true } = {}) {
  const speed = (bullet.velocity || 0) * SPEED;
  const [w = 2, , d = 2] = bullet.cld_box || [];
  const [ox = 0, , oz = 0] = bullet.cld_offset || [];
  const range = reach && bullet.range > LOCAL_RANGE ? Math.max(bullet.range, distance + 10) : bullet.range || 0;
  const acc = list(bullet.acceleration);
  const tracker = acc.length ? null : bullet.acceleration?.tracker;
  let nx = Math.cos(angle * RAD);
  let nz = Math.sin(angle * RAD);
  let vx = speed * nx;
  let vz = speed * nz;
  // SetRotateInfo mirrors a flip entry's sideways pull for a shell the BARRAGE turns to one side.
  const side = ((spread % 360) + 360) % 360;
  const flip = side > 0 && side < 180 ? -1 : 1;
  let sign = 1;
  let x = x0;
  let z = z0;
  let hit = false;
  const path = [[x, z]];
  for (let f = 1; f < 20 * FPS; f++) {
    const a = acc.findLast((e) => e.t <= (f + 1) / FPS);
    if (a) {
      const u = a.u * sign;
      const v = a.v * (a.flip ? flip : 1);
      // reverseAcceleration: braking past zero turns the bullet round and makes every later `u` push the new
      // way.
      if (u < 0 && Math.hypot(vx, vz) + u < 0) sign = -sign;
      vx += nx * u - nz * v;
      vz += nz * u + nx * v;
      const len = Math.hypot(vx, vz);
      if (len) { nx = vx / len; nz = vz / len; }
    } else if (tracker) {
      const dx = distance - x;
      const gap = Math.hypot(dx, z);
      const now = Math.atan2(vz, vx);
      const turn = Math.atan2(-z, dx) - now;
      if (gap <= tracker.range && Math.cos(turn) < TRACKER_ANGLE) {
        const step = Math.min(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))), tracker.angular * RAD);
        const to = now + Math.sign(Math.sin(turn)) * step;
        vx = speed * Math.cos(to);
        vz = speed * Math.sin(to);
      }
    }
    x += vx;
    z += vz;
    path.push([x, z]);
    // A bullet past its range is removed before the collision pass.
    if ((x - x0) ** 2 + (z - z0) ** 2 > range * range) break;
    if (Math.abs(x + ox - distance) <= BOSS.x + w / 2 && Math.abs(z + oz) <= BOSS.z + d / 2) {
      hit = true;
      if (stop) break;
    }
  }
  return { hit, path, angle: Math.atan2(vz, vx) / RAD };
}

function burst(shell, x, z, angle, spread, distance, deps, add, depth = 0) {
  const { shrapnel, fragile, hitSplitOnly, directHit, gravity } = shell.extra_param;
  const pierces = shell.pierce_count > 0;
  // A directHit shell is placed on the target rather than flown to it.
  const flown = directHit || gravity ? { hit: false, path: [[distance, 0]], angle }
    : fly(shell, x, z, angle, distance, { spread, stop: !pierces || !!fragile, reach: false });
  if (flown.hit && fragile !== 2 && (pierces || fragile === 1)) add(shell, 1, 0);
  if (flown.hit && fragile) return;
  const splits = flown.hit || !hitSplitOnly;
  const end = flown.path.length - 1;
  for (const child of list(shrapnel)) {
    const bullet = child?.bullet_ID && deps.getBullet(child.bullet_ID);
    if (!bullet || depth > 4) continue;
    const ahead = child.initialSplit ? angle + ((shell.velocity || 0) < 0 ? 180 : 0) : flown.angle;
    for (const shot of shots(deps.getBarrage(child.barrage_ID), child.emitterType !== 'BattleBulletEmitter')) {
      const [px, pz] = flown.path[child.initialSplit ? Math.min(end, Math.round(shot.t * FPS)) : end];
      let { x: ox, y: oz } = shot;
      if (child.rotateOffset) {
        const turn = angle * RAD;
        const len = Math.hypot(ox, oz);
        const to = Math.atan2(oz, ox) + turn;
        const c = Math.abs(Math.cos(turn));
        ox = len * Math.cos(to) * (0.5 + 0.5 * c);
        oz = len * Math.sin(to) * (2 - c);
      }
      const cx = px + ox;
      const cz = pz + oz;
      let base = Math.cos(ahead * RAD) > 0 ? 0 : 180;
      if (child.reaim) base = aimAt(cx, cz, distance);
      else if (child.inheritAngle === 1) base = angle;
      else if (child.inheritAngle === 2) base = flown.angle;
      if (bullet.type === T.SHRAPNEL) {
        if (splits || child.initialSplit) burst(bullet, cx, cz, base + shot.angle, shot.angle, distance, deps, add, depth + 1);
        continue;
      }
      // Only MIN_HIT_SHARE counts these: a child BOMB falls on a fixed map spot (spawned with a zero explode
      // position), and a LOBBED shell (삼식탄, 키리시마) scatters pellets by launch heights the data does not hold.
      const lands = (splits || child.initialSplit) && bullet.type !== T.BOMB && !gravity
        && fly(bullet, cx, cz, base + shot.angle, distance, { spread: shot.angle }).hit;
      add(bullet, lands ? 1 : 0, 1);
    }
  }
}

const cache = new WeakMap();

function memo(bullet, key, make) {
  if (!cache.has(bullet)) cache.set(bullet, {});
  return (cache.get(bullet)[key] ??= make());
}

export function traceVolley(bullet, barrage, aimed, distance) {
  return shots(barrage).filter((s) =>
    fly(bullet, s.x, s.y, s.angle + (aimed ? aimAt(s.x, s.y, distance) : 0), distance, { spread: s.angle }).hit).length;
}

const strays = (bullet) => (bullet.type === T.CANNON || bullet.type === T.TORPEDO) && !bullet.extra_param?.gravity;

/**
 * `aimed` (graph `aim`): each shell points at the boss from its own launch spot; otherwise it flies straight
 * ahead.
 */
export function barrageHitShare(bullet, barrageId, aimed, deps) {
  if (!strays(bullet)) return 1;
  const row = deps.row || 'vanguard';
  return memo(bullet, `${barrageId}|${aimed}|${row}`, () => {
    const barrage = deps.getBarrage(barrageId);
    const count = shots(barrage).length;
    if (!count) return 1;
    const distances = TRACE_DISTANCES[row];
    const landed = distances.reduce((sum, distance) => sum + traceVolley(bullet, barrage, aimed, distance), 0);
    return Math.max(MIN_HIT_SHARE, landed / count / distances.length);
  });
}

export function splitShellHits(shell, barrageId, aimed, deps) {
  const row = deps.row || 'vanguard';
  return memo(shell, `${barrageId}|${aimed}|${row}`, () => _splitShellHits(shell, barrageId, aimed, deps, TRACE_DISTANCES[row]));
}

function _splitShellHits(shell, barrageId, aimed, deps, distances) {
  const tally = new Map();
  const add = (bullet, landed, fired) => {
    const row = tally.get(bullet) || { landed: 0, fired: 0 };
    row.landed += landed;
    row.fired += fired;
    tally.set(bullet, row);
  };
  for (const distance of distances) {
    for (const s of shots(deps.getBarrage(barrageId))) {
      burst(shell, s.x, s.y, s.angle + (aimed ? aimAt(s.x, s.y, distance) : 0), s.angle, distance, deps, add);
    }
  }
  return [...tally].map(([bullet, { landed, fired }]) => ({
    bullet,
    hits: Math.max(landed, fired * MIN_HIT_SHARE) / distances.length
      * (bullet.type === T.SHRAPNEL && !bullet.damage_type?.every((v) => v === 0) ? 1 : hitsPerBullet(bullet)),
  }));
}

export const isSplitShell = (bullet) => bullet.type === T.SHRAPNEL && list(bullet.extra_param?.shrapnel).length > 0;
