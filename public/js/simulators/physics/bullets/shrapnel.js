/**
 * physics/bullets/shrapnel.js
 * ShrapnelBulletUnit — bullet type 5, a shell that releases other shells. Mirrors
 * battleshrapnelbulletunit.lua and bulletSplit in battleshrapnelbulletfactory.lua.
 *
 * Its life only moves forward: NORMAL (flying) -> SPIN (hanging at the end of its range
 * for extra_param.lastTime) -> SPLIT -> EXPIRE. Reaching the top of a lobbed arc or
 * certain field edges splits it at once, without the SPIN wait.
 *
 * Every extra_param.shrapnel entry is a barrage of its own. `initialSplit` ones start with
 * the shell and keep running while it flies and hangs; the rest start at the split. The
 * shell is gone when all of them have finished, which can cut a flight short.
 *
 * Pure: no DOM, no wall-clock. Children are queued and handed out by drainEmits().
 */

import { BulletUnit } from '../bullet-unit.js';
import { emitterShots } from '../../../engine/damage/salvo-timing.js';
import { sqrDistance } from '../vec.js';
import { BULLET_SPEED_CONVERT, BOMB_DETONATE_HEIGHT } from '../constants.js';

const DEG_TO_RAD = Math.PI / 180;

export const STATE = Object.freeze({ NORMAL: 'normal', SPIN: 'spin', SPLIT: 'split', EXPIRE: 'expire' });
const ORDER = [STATE.NORMAL, STATE.SPIN, STATE.SPLIT, STATE.EXPIRE];

export class ShrapnelBulletUnit extends BulletUnit {
  constructor(opts = {}) {
    super(opts);
    this._extraParam = opts.extraParam ?? {};
    // Where a lobbed shell comes down. A shell with no target is given the map origin.
    this._explodePos = opts.explodePos ?? { x: 0, y: 0 };
    this._bulletTemplates = opts.bulletTemplates ?? {};
    // Whatever the firing side wants its children to carry (ship position, weapon range).
    this._source = opts.source ?? null;
    this._currentState = STATE.NORMAL;
    this._spinStartTime = -1;
    this._pendingEmits = [];
    this._emitters = [];

    // Keyed "1", "2", … plus an unrelated FXID string.
    this._entries = Object.values(this._extraParam.shrapnel ?? {})
      .filter((info) => info?.bullet_ID)
      .map((info) => ({ info, barrage: opts.barrages?.[info.barrage_ID], child: this._bulletTemplates[info.bullet_ID] }))
      .filter((entry) => entry.barrage && entry.child);
  }

  /** Mirrors SetSpawnPosition (battleshrapnelbulletunit.lua). */
  SetSpawnPosition() {
    const ep = this._extraParam;
    if (ep.directHit) {   // appears on its target instead of flying there
      this.position = { ...this._explodePos };
      this.spawnPos = { ...this._explodePos };
      this.altitude = this.spawnAltitude = BOMB_DETONATE_HEIGHT;
    }
    const dist = Math.sqrt(sqrDistance(this.spawnPos, this._explodePos));
    if (ep.flare) {
      // Lobbed so high that its slow-falling child takes the child's whole hit_type.time to come down.
      const child = this._bulletTemplates[Object.values(ep.shrapnel)[0]?.bullet_ID];
      if (!child) return;
      const h = 0.5 * Math.abs(child.extra_param?.gravity ?? -0.0005) * ((child.hit_type?.time ?? 0) * 30) ** 2
        - this.altitude;
      const t = dist / Math.sqrt(-0.5 * this.gravity * dist * dist / h);
      this.verticalSpeed = h / t - 0.5 * this.gravity * t;
      return;
    }
    const t = dist / (this.velocity * BULLET_SPEED_CONVERT);
    if (t && Number.isFinite(t)) {   // negative for a shell that flies backwards (160894), as in the game
      this.verticalSpeed = ep.launchVrtSpeed ?? (BOMB_DETONATE_HEIGHT - this.altitude) / t - 0.5 * this.gravity * t;
    }
  }

  /** Called by the World once the shell is in flight. */
  Start() {
    this._open((info) => !!info.initialSplit);
  }

  GetCurrentState() {
    return this._currentState;
  }

  /** Forward only; a same or earlier state is ignored (ChangeShrapnelState). */
  ChangeShrapnelState(next) {
    if (ORDER.indexOf(next) <= ORDER.indexOf(this._currentState)) return;
    this._currentState = next;
    if (next === STATE.SPIN) this._spinStartTime = this.timeElapsed;
    if (next === STATE.EXPIRE) this.reachDestFlag = true;
    if (next === STATE.SPLIT) {
      if (this._extraParam.hitSplitOnly) this.ChangeShrapnelState(STATE.EXPIRE);
      else this._open((info) => !info.initialSplit);
    }
  }

  /** The field edge stopped it (World): no SPIN wait. */
  OutRange() {
    this.ChangeShrapnelState(STATE.SPLIT);
  }

  Update() {
    if (this._currentState === STATE.NORMAL) {
      const before = this.verticalSpeed;
      super.Update();
      const ended = this.reachDestFlag;
      this.reachDestFlag = false;
      if (before * this.verticalSpeed < 0) this.ChangeShrapnelState(STATE.SPLIT);
      else if (ended) this.ChangeShrapnelState(STATE.SPIN);
    } else if (this._currentState === STATE.SPIN) {
      const wait = this._extraParam.lastTime;
      if (!wait || this.timeElapsed - this._spinStartTime > wait) this.ChangeShrapnelState(STATE.SPLIT);
    }
    this._runEmitters();
  }

  _open(wanted) {
    for (const { info, barrage, child } of this._entries) {
      if (!wanted(info)) continue;
      this._emitters.push({
        info, child,
        start: this.timeElapsed,
        face: this.speed.x > 0 ? 0 : 180,   // base angle of a child that inherits nothing
        shots: emitterShots(barrage, {
          shotgun: info.emitterType !== 'BattleBulletEmitter', angleRange: barrage.angle ?? 0, random: this.rng,
        }),
        offsetPriority: barrage.offset_prioritise,
        next: 0,
      });
    }
    this._runEmitters();
  }

  _runEmitters() {
    for (const e of this._emitters) {
      while (e.next < e.shots.length && e.start + e.shots[e.next].t <= this.timeElapsed + 1e-9) {
        this._emitChild(e, e.shots[e.next++]);
      }
    }
    if (this._entries.length === 0
      ? this._currentState === STATE.SPLIT
      : this._emitters.length === this._entries.length && this._emitters.every((e) => e.next === e.shots.length)) {
      this.ChangeShrapnelState(STATE.EXPIRE);
    }
  }

  /** One child, as a spec for BulletEngine.launchShell. */
  _emitChild({ info, child, face, offsetPriority }, shot) {
    let offset = { x: shot.x, y: shot.y };
    if (info.rotateOffset) {
      // The pattern turns with the shell, squashed for the tilted camera.
      const turn = this.yAngle * DEG_TO_RAD;
      const to = Math.atan2(offset.y, offset.x) + turn;
      const length = Math.hypot(offset.x, offset.y);
      const c = Math.abs(Math.cos(turn));
      offset = { x: length * Math.cos(to) * (0.5 + 0.5 * c), y: length * Math.sin(to) * (2 - c) };
    }
    let baseAngle = face;
    if (info.inheritAngle === 1) baseAngle = this.yAngle;   // the angle it was fired at, not where it points now
    else if (info.inheritAngle === 2) baseAngle = Math.atan2(this.speed.y, this.speed.x) / DEG_TO_RAD;
    this._pendingEmits.push({
      bulletInfo: child,
      from: { ...this.position },
      altitude: this.altitude,
      offset,
      offsetPriority,
      target: info.reaim ? this._target : null,
      explodeAt: null,
      baseAngle,
      barrageAngle: shot.angle,
      homing: this._target,
      source: this._source,
    });
  }

  /** The queued children, once. Read by the World after every Update. */
  drainEmits() {
    const out = this._pendingEmits;
    this._pendingEmits = [];
    return out;
  }
}
