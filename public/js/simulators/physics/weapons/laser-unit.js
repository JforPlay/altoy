/**
 * Weapon type 24 (BEAM): battlelaserunit.lua. One BeamUnit per bullet_ID/barrage_ID pair, started after its
 * barrage.first_delay. Player skill 112130 (유미아) reaches weapons 168391 and 168401, but their size fields are
 * 0, so nothing is drawn.
 */
import { WeaponUnit } from './weapon-unit.js';
import { BeamUnit, BEAM_STATE } from './beam-unit.js';
import { TICK_SECONDS } from '../constants.js';

export class LaserUnit extends WeaponUnit {
  constructor(opts = {}) {
    super(opts);
    const w = opts.weaponTemplate || {};
    const barrages = opts.barrageTemplates || {};
    const bullets = opts.bulletTemplates || {};
    this._aimPos = opts.aimPos ?? null;
    this._foe = !!opts.foe;

    const bulletIds = w.bullet_ID || [];
    const barrageIds = w.barrage_ID || [];
    this._beamList = bulletIds.map((bid, i) =>
      new BeamUnit(bullets[bid], barrages[barrageIds[i]]));
    this._attackStartTime = null;
  }

  DoAttack() {
    this._attackStartTime = this.timeElapsed;
    for (const beam of this._beamList) {
      beam.ChangeBeamState(BEAM_STATE.READY);
      if ((beam._beamTemp.first_delay ?? 0) === 0) this._createBeam(beam);
    }
  }

  Update() {
    if (this._attackStartTime == null) return;
    const now = this.timeElapsed;
    const elapsed = now - this._attackStartTime;
    let finishedCount = 0;
    for (const beam of this._beamList) {
      const st = beam.GetBeamState();
      if (st === BEAM_STATE.READY) {
        if ((beam._beamTemp.first_delay ?? 0) < elapsed) this._createBeam(beam);
      } else if (st === BEAM_STATE.ATTACK) {
        beam.AgeAoe(TICK_SECONDS);
        if (!beam.IsBeamActive()) {
          beam.ClearBeam();
          finishedCount++;
        } else {
          beam.UpdateBeamPos(this.hostPos);
          beam.UpdateBeamAngle();
          if (beam.CanDealDamage(now)) beam.DealDamage(now);
        }
      } else if (st === BEAM_STATE.FINISH) {
        finishedCount++;
      }
    }
    if (finishedCount === this._beamList.length) this.EnterCoolDown();
  }

  EnterCoolDown() {
    this._attackStartTime = null;
    super.EnterCoolDown();
  }

  _createBeam(beam) {
    let aimAngle = 0;
    if (this._aimPos) {
      const h = this.hostPos, a = this._aimPos;
      aimAngle = this._foe
        ? Math.atan2(h.y - a.y, h.x - a.x) * (180 / Math.PI)   // FOE_CODE
        : Math.atan2(a.y - h.y, a.x - h.x) * (180 / Math.PI);  // FRIENDLY_CODE
    }
    beam.SetAimAngle(aimAngle);
    beam.CreateAoe(this.hostPos);
    beam.BeginFocus(this.timeElapsed);
    beam.ChangeBeamState(BEAM_STATE.ATTACK);
  }

  getBeams() {
    return this._beamList
      .filter((b) => b.GetBeamState() === BEAM_STATE.ATTACK)
      .map((b) => ({ position: b.getPosition(), angle: b.getAngle(), dims: b.getDims() }));
  }
}
