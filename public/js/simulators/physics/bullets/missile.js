/**
 * Type 13 (battlemissileunit.lua). Not registered in bullet-registry.js: no player skill reaches it, so only
 * the unit tests use it. extra_param fields are flat; no bullet has a nested `extra_param.missile`.
 */

import { BulletUnit } from '../bullet-unit.js';
import { GRAVITY, BOMB_DETONATE_HEIGHT, TICK_SECONDS, BULLET_SPEED_CONVERT } from '../constants.js';

const STATE = { LAUNCH: 'launch', ATTACK: 'attack' };

export class MissileBulletUnit extends BulletUnit {
  constructor(opts = {}) {
    super(opts);
    const ep = opts.extraParam || {};
    this._launchVrtSpeed = ep.launchVrtSpeed ?? 0;
    this._launchRiseTime = ep.launchRiseTime ?? 0;
    this._fallTime       = ep.fallTime ?? 1;
    this._missileGravity = ep.gravity ?? GRAVITY;
    this._explodePos     = opts.explodePos ?? null;

    this._state          = STATE.LAUNCH;
    this.gravity         = this._missileGravity;
  }

  /** battlemissileunit.lua:50-54. */
  SetSpawnPosition() {
    this.verticalSpeed = this._launchVrtSpeed;
  }

  /** battlemissileunit.lua:56-62, plus the ATTACK-altitude detonation of IsOutRange (:81-83). */
  Update() {
    super.Update();

    if (this._state === STATE.LAUNCH
        && this.timeElapsed > this._launchRiseTime) {
      this._completeRise();
    }
    if (this._state === STATE.ATTACK && this.altitude <= BOMB_DETONATE_HEIGHT) {
      this.reachDestFlag = true;
    }
  }

  /**
   * battlemissileunit.lua:64-79: cover the planar distance to explodePos in fallTime seconds and descend
   * through the current altitude in the same time.
   */
  _completeRise() {
    this._state = STATE.ATTACK;
    this.gravity = 0;

    if (!this._explodePos) return;

    const dx = this._explodePos.x - this.spawnPos.x;
    const dy = this._explodePos.y - this.spawnPos.y;
    this.yAngle = Math.atan2(dy, dx) * (180 / Math.PI);

    this.verticalSpeed = -(this.altitude / this._fallTime) * TICK_SECONDS;

    // Unsigned planar distance, as in the Lua (`pg.Tool.FilterY(explodePos - position):Magnitude()`): an
    // overshooting missile cannot reverse.
    const planarDist = Math.hypot(
      this._explodePos.x - this.position.x,
      this._explodePos.y - this.position.y,
    );
    const perTickPlanar = (planarDist * TICK_SECONDS) / this._fallTime;
    this.velocity = perTickPlanar / BULLET_SPEED_CONVERT;
    this.calcSpeed();
  }
}
