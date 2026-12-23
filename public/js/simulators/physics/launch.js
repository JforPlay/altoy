/**
 * physics/launch.js
 * Where a fired shell starts and which way it points. When each one leaves:
 * engine/damage/salvo-timing.js emitterShots.
 * Pure: shared by ships, planes and splitting shells. Checked against the game's own
 * Lua for every skill weapon (dev/barrage-audit).
 */

import { BULLET_HEIGHT, HEIGHT_OFFSET_RATE } from './constants.js';

const RAD_TO_DEG = 180 / Math.PI;

/**
 * Where a launched shell appears and which way it points. Mirrors getHeightAdjust +
 * SetSpawn (view/battlebullet.lua): a shell without gravity always flies at sea level, so
 * one fired from higher up (a plane, a lobbed shell) appears further up the screen.
 *
 * @param {{x,y}} from firing point   @param {number} altitude its height
 * @param {{x,y}|null} target point to aim at, or null to fire along baseAngle
 */
export function launchGeometry({ from, altitude, offset, gravity, target, baseAngle, barrageAngle, offsetPriority }) {
  const x = from.x + offset.x;
  const flatY = from.y + offset.y;
  const drop = gravity ? 0 : Math.max(0, altitude - BULLET_HEIGHT);
  const y = flatY + drop * HEIGHT_OFFSET_RATE;
  const aim = target
    ? Math.atan2(target.y - (offsetPriority ? flatY : y), target.x - x) * RAD_TO_DEG
    : baseAngle;
  return { x, y, altitude: altitude - drop, angle: aim + barrageAngle };
}
