/**
 * Weapon type 28 (SPACE_LASER): battlespacelaserweaponunit.lua, battlespacelaserunit.lua,
 * battlecolumnareabulletunit.lua. The column opens on the target and homes in on it; nothing on our stage
 * moves, so it stays there. All `beamCount` shots leave at DoAttack, without CreateEmitter's intervals.
 * cld_box[0] (cld_box[1] in the Lua) is the width: battlecolumncldcomponent.lua halves it to a radius.
 */
import { WeaponUnit } from './weapon-unit.js';
import { TICK_SECONDS } from '../constants.js';

const COLUMN_STAGE = { ALERT: 'alert', ATTACK: 'attack' };

export class SpaceLaserUnit extends WeaponUnit {
  constructor(opts = {}) {
    super(opts);
    this._bulletTemp = opts.bulletTemplate || {};
    this._position = opts.aimPos ?? this.hostPos;
    this._beamCount = opts.beamCount ?? 1;
    this._columns = [];           // { stage, lifetime, elapsed }
    this._pendingAttacks = 0;     // ALERT columns awaiting handoff
    this._liveAttacks = 0;        // ATTACK columns not yet expired
    this._started = false;
  }

  _makeAlert() {
    const ep = this._bulletTemp.extra_param || {};
    this._pendingAttacks++;
    return { stage: COLUMN_STAGE.ALERT, lifetime: ep.aim_time ?? 0, elapsed: 0 };
  }

  _makeAttack() {
    const ep = this._bulletTemp.extra_param || {};
    this._liveAttacks++;
    return { stage: COLUMN_STAGE.ATTACK, lifetime: ep.attack_time ?? 0, elapsed: 0 };
  }

  DoAttack() {
    this._started = true;
    const hasAim = !!(this._bulletTemp.extra_param || {}).aim_time;
    for (let i = 0; i < this._beamCount; i++) {
      this._columns.push(hasAim ? this._makeAlert() : this._makeAttack());
    }
    if (this._columns.length === 0) this.EnterCoolDown();
  }

  Update() {
    if (!this._started) return;
    const survivors = [];
    const spawned = [];
    for (const col of this._columns) {
      col.elapsed += TICK_SECONDS;
      if (col.elapsed < col.lifetime) {
        survivors.push(col);
      } else if (col.stage === COLUMN_STAGE.ALERT) {
        this._pendingAttacks--;
        spawned.push(this._makeAttack());
      } else {
        this._liveAttacks--;
      }
    }
    this._columns = survivors.concat(spawned);
    if (this._pendingAttacks === 0 && this._liveAttacks === 0) this.EnterCoolDown();
  }

  getColumns() {
    return this._columns.map((c) => ({
      stage: c.stage,
      size: this._bulletTemp.cld_box?.[0] ?? 0,
      position: { x: this._position.x, y: this._position.y },
      remaining: Math.max(0, c.lifetime - c.elapsed),
    }));
  }

  /** Mirrors SingleFire -> assert(false). */
  SingleFire() {
    throw new Error('SingleFire is not supported for SpaceLaserUnit');
  }
}
