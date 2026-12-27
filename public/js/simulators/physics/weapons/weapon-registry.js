/**
 * Keyed by weapon EquipmentType, not BulletType: 24 = BEAM, 28 = SPACE_LASER. Beam bullets are type 10 and only
 * carry the damage, space-laser bullets are type 14.
 */
import { LaserUnit } from './laser-unit.js';
import { SpaceLaserUnit } from './space-laser-unit.js';

const WEAPON_CLASSES = {
  24: LaserUnit,        // BEAM
  28: SpaceLaserUnit,   // SPACE_LASER
};

export function isWeaponDriverType(type) {
  return Object.prototype.hasOwnProperty.call(WEAPON_CLASSES, type);
}

export function createWeaponUnit(type, opts) {
  const Cls = WEAPON_CLASSES[type];
  return Cls ? new Cls(opts) : null;
}

export function buildWeaponDriverOpts(weapon, ctx) {
  const bulletTemplates = ctx.bulletTemplates || {};
  return {
    type: weapon.type,
    hostPos: ctx.hostPos,
    aimPos: weapon.aim_type === 1 ? ctx.enemyPos ?? null : null,
    maxTime: ctx.maxTime,
    foe: !!ctx.foe,
    weaponTemplate: weapon,
    barrageTemplates: ctx.barrageTemplates || {},
    bulletTemplates,
    bulletTemplate: bulletTemplates[weapon.bullet_ID?.[0]],
    beamCount: weapon.barrage_ID?.length ?? 1,
  };
}
