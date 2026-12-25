/**
 * Mirrors the game's GetFactoryList()[type]. 13 (MISSILE) and 15 (SCALE) are unregistered on purpose: no
 * player skill reaches them, and their unit tests instantiate the classes directly.
 */

import { BulletUnit } from './bullet-unit.js';
import { CannonBulletUnit } from './bullets/cannon.js';
import { TorpedoBulletUnit } from './bullets/torpedo.js';
import { BombBulletUnit } from './bullets/bomb.js';
import { EffectBulletUnit } from './bullets/effect.js';
import { ShrapnelBulletUnit } from './bullets/shrapnel.js';
import { GravitationBulletUnit } from './bullets/gravitation.js';

const BULLET_CLASSES = {
  1: CannonBulletUnit,        // CANNON
  8: CannonBulletUnit,        // STRAY — same straight-line movement
  3: TorpedoBulletUnit,       // TORPEDO
  2: BombBulletUnit,          // BOMB
  16: BombBulletUnit,
  9: EffectBulletUnit,        // EFFECT — lifetime cap by hit_type.time
  5: ShrapnelBulletUnit,
  11: GravitationBulletUnit,
};

export function createBulletUnit(type, opts) {
  const Cls = BULLET_CLASSES[type] ?? BulletUnit;
  return new Cls(opts);
}
