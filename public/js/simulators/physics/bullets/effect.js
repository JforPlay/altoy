/**
 * physics/bullets/effect.js
 * EffectBulletUnit — bullet type 9. Mirrors BattleEffectBulletUnit
 * (battleeffectbulletunit.lua): an ordinary flight, after which the game leaves an area
 * behind for hit_type.time (the area is not drawn here).
 *
 * A shell that does not move never reaches its range, and the sim has nothing for it to
 * hit, so that one alone is removed after hit_type.time.
 */

import { BulletUnit } from '../bullet-unit.js';

export class EffectBulletUnit extends BulletUnit {
  constructor(opts = {}) {
    super(opts);
    // <= 0 is the data's "no time limit".
    this._lifetimeCap = (opts.hitTypeTime != null && opts.hitTypeTime > 0)
      ? opts.hitTypeTime
      : null;
    this._explodePos = null;
  }

  Update() {
    super.Update();                                   // movement + IsOutRange
    const still = this.speed.x === 0 && this.speed.y === 0;
    if (still && this._lifetimeCap != null && this.timeElapsed >= this._lifetimeCap) {
      this.reachDestFlag = true;
    }
  }

  /**
   * Mirrors BattleEffectBulletUnit.SetExplodePosition (battleeffectbulletunit.lua:71-73).
   * Stored but not used by movement — this sim has no buff-area model.
   */
  SetExplodePosition(pos) {
    this._explodePos = pos;
  }
}
