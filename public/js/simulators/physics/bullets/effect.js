/**
 * Type 9 (battleeffectbulletunit.lua). A shell that does not move never reaches its range, and the sim has
 * nothing for it to hit, so that one alone is removed after hit_type.time.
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
    super.Update();
    const still = this.speed.x === 0 && this.speed.y === 0;
    if (still && this._lifetimeCap != null && this.timeElapsed >= this._lifetimeCap) {
      this.reachDestFlag = true;
    }
  }

  /** battleeffectbulletunit.lua:71-73. Stored but not used: this sim has no buff-area model. */
  SetExplodePosition(pos) {
    this._explodePos = pos;
  }
}
