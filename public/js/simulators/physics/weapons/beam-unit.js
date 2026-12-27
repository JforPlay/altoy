/**
 * battlebeamunit.lua, driven by LaserUnit. `offset_z` and `delta_offset_z` map to the y axis. There is no
 * damage model: _nextDamageTime (senior_delay, then delta_delay) is only the game's tick schedule.
 */
// Seconds of warning lane (볼티모어: charging) before the light, by the bullet's modle_ID. Only the effect's own file
// holds this. Every other beam shines at once. The area is already live and hitting meanwhile.
const WARNING_TIME = { eldridge_laser: 0.6, laisha_Laser02: 2, laser_BaltimoreSP: 2 };

const BEAM_STATE = { READY: 'ready', ATTACK: 'attack', FINISH: 'finish' };

export class BeamUnit {
  constructor(bulletTemplate, barrageTemplate) {
    this._bulletTemp = bulletTemplate || {};
    this._beamTemp = barrageTemplate || {};
    this._state = BEAM_STATE.READY;
    this._aimAngle = 0;
    this._angle = 0;
    this._aoe = null;             // { x, y, angle, dx, dy, lifetime, elapsed, active }
    this._nextDamageTime = null;
  }

  GetBeamState() { return this._state; }
  ChangeBeamState(s) { this._state = s; }

  SetAimAngle(deg) { this._aimAngle = deg ?? 0; }

  /**
   * createBeam's SpawnLastingCubeArea + BattleBeamUnit.SetAoeData: delta_offset_x x delta_offset_z is the
   * size, barrage.delay the lifetime in seconds.
   */
  CreateAoe(hostPos) {
    const b = this._beamTemp;
    this._angle = b.angle ?? 0;
    this._aoe = {
      x: hostPos.x + (b.offset_x ?? 0),
      y: hostPos.y + (b.offset_z ?? 0),
      angle: this._angle + this._aimAngle,
      dx: b.delta_offset_x ?? 0,
      dy: b.delta_offset_z ?? 0,
      lifetime: b.delay ?? 0,
      elapsed: 0,
      active: true,
    };
  }

  IsBeamActive() { return !!this._aoe && this._aoe.active; }

  AgeAoe(dt) {
    if (!this._aoe) return;
    this._aoe.elapsed += dt;
    if (this._aoe.elapsed >= this._aoe.lifetime) this._aoe.active = false;
  }

  UpdateBeamPos(hostPos) {
    if (!this._aoe) return;
    const b = this._beamTemp;
    this._aoe.x = hostPos.x + (b.offset_x ?? 0);
    this._aoe.y = hostPos.y + (b.offset_z ?? 0);
  }

  UpdateBeamAngle() {
    if (!this._aoe) return;
    this._angle += (this._beamTemp.delta_angle ?? 0);
    this._aoe.angle = this._angle + this._aimAngle;
  }

  BeginFocus(now) {
    this._nextDamageTime = now + (this._beamTemp.senior_delay ?? 0);
  }

  DealDamage(now) {
    this._nextDamageTime = now + (this._beamTemp.delta_delay ?? 0);
  }

  CanDealDamage(now) {
    return this._nextDamageTime != null && this._nextDamageTime < now;
  }

  ClearBeam() {
    this._state = BEAM_STATE.FINISH;
    this._aoe = null;
    this._nextDamageTime = null;
  }

  getPosition() { return this._aoe ? { x: this._aoe.x, y: this._aoe.y } : null; }
  getAngle() { return this._aoe ? this._aoe.angle : null; }
  getStage() { return this._aoe?.elapsed < (WARNING_TIME[this._bulletTemp.modle_ID] ?? 0) - 1e-9 ? 'alert' : 'attack'; }
  getDims() { return this._aoe ? { dx: this._aoe.dx, dy: this._aoe.dy } : null; }
}

export { BEAM_STATE };
