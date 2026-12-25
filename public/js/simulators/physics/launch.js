import { BULLET_HEIGHT, HEIGHT_OFFSET_RATE } from './constants.js';

const RAD_TO_DEG = 180 / Math.PI;

/**
 * getHeightAdjust + SetSpawn (view/battlebullet.lua): a shell without gravity always flies at sea level, so
 * one fired from higher up (a plane, a lobbed shell) appears further up the screen. `altitude` is the firing
 * point's height; target null = fire along baseAngle.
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
