/**
 * ponytail: it opens at the end of its range only. The game also opens it on contact, but the sim has no
 * hits; with the live range of 50 the two are a tick apart at the usual distance.
 */

import { BulletUnit } from '../bullet-unit.js';

export class GravitationBulletUnit extends BulletUnit {
  constructor(opts = {}) {
    super(opts);
    this._openTime = opts.hitTypeTime ?? 0;
    /** timeElapsed when the whirlpool opened; null while the shell is flying. */
    this.openedAt = null;
  }

  OutRange() {
    this.openedAt = this.timeElapsed;
    this.speed = { x: 0, y: 0 };
  }

  Update() {
    if (this.openedAt === null) {
      super.Update();
      if (this.reachDestFlag) {
        this.reachDestFlag = false;
        this.OutRange();
      }
    } else if (this.timeElapsed - this.openedAt + 1e-9 >= this._openTime) {
      this.reachDestFlag = true;
    }
  }
}
