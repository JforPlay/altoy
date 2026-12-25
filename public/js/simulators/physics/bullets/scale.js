/**
 * Type 15 (battlescalebulletunit.lua). Not registered in bullet-registry.js: no player skill reaches it, so
 * only the unit tests use it. cldMax is a scalar in the data, not an array.
 */

import { BulletUnit } from '../bullet-unit.js';

export class ScaleBulletUnit extends BulletUnit {
  constructor(opts = {}) {
    super(opts);
    const ep = opts.extraParam || {};
    this._scaleSpeed = ep.scaleSpeed ?? 0;
    this._scaleLimit = ep.cldMax ?? 0;
    this._scaleX     = 0;
    this._settled    = false;
    // cld_box is [width, height, depth]; the grow check uses index 1 (battlescalebulletunit.lua:19).
    this._cldBox     = opts.cldBox || [0, 0, 0];
    this.currentBoxWidth = this._cldBox[1] + this._scaleX;
  }

  /** battlescalebulletunit.lua:35-37: the grow phase moves at scaleSpeed * 0.5, not at the base velocity. */
  InitSpeed() {
    super.InitSpeed();
    this._calcScaleSpeed();
  }

  _calcScaleSpeed() {
    const rad = this.yAngle * (Math.PI / 180);
    const mag = this._scaleSpeed * 0.5;
    this.speed = { x: mag * Math.cos(rad), y: mag * Math.sin(rad) };
  }

  /**
   * battlescalebulletunit.lua:18-26. The Lua calls calcSpeed every settled tick; yAngle never changes, so
   * once at the transition is the same.
   */
  Update() {
    // Strict `<` as in the Lua (battlescalebulletunit.lua:19): at equality the box still grows.
    if (this._scaleLimit < this._scaleX + this._cldBox[1]) {
      if (!this._settled) {
        this.calcSpeed();
        this._settled = true;
      }
    } else {
      this._updateCldBox();
    }
    super.Update();
  }

  _updateCldBox() {
    this._scaleX += this._scaleSpeed;
    this.currentBoxWidth = this._cldBox[1] + this._scaleX;
  }
}
