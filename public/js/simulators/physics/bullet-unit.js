/**
 * Mirrors battlebulletunit.lua. `position {x, y}` is the horizontal battlefield plane (the game's x/z);
 * `altitude` is the vertical axis (the game's _position.y).
 */

import {
  BULLET_SPEED_CONVERT, BOMB_DETONATE_HEIGHT, TRACKER_ANGLE, TICK_SECONDS, ACC_INTERVAL,
} from './constants.js';
import { sqrDistance, magnitude, scale, sub, normalize, dot, rotate, add } from './vec.js';
import { parseAccTable } from './acc-table.js';

const DEG_TO_RAD = Math.PI / 180;

// _trackingTarget: null (unacquired) -> the live target -> DROPPED (left _trackRange, never re-acquired; the
// game's setTrackingTarget(-1), battlebulletunit.lua:48,52).
const DROPPED = Symbol('dropped');

export class BulletUnit {
  constructor(opts = {}) {
    this.type = opts.type ?? 1;
    this.velocity = opts.velocity ?? 0;
    const spread = opts.velocityOffset ?? 0;  // extra_param.velocity_offset: a whole-number roll
    this.yAngle = opts.yAngle ?? 0;           // heading, degrees
    this.gravity = opts.gravity ?? 0;
    this.rng = opts.rng ?? Math.random;
    if (spread) this.velocity += Math.min(Math.floor(this.rng() * (2 * spread + 1)), 2 * spread) - spread;
    this.outBound = opts.outBound ?? 0;       // BulletOutBound: what the field edge does (World)

    this._baseRange = opts.range ?? 0;
    this._rangeOffset = opts.rangeOffset ?? 0;

    const sx = opts.spawnX ?? 0;
    const sy = opts.spawnY ?? 0;
    this.position = { x: sx, y: sy };
    this.spawnPos = { x: sx, y: sy };

    this.speed = { x: 0, y: 0 };  // per-tick horizontal displacement vector
    this.verticalSpeed = 0;       // per-tick altitude change
    this.altitude = opts.spawnAltitude ?? 0;
    this.spawnAltitude = this.altitude;

    this.range = 0;
    this.sqrRange = 0;
    this.timeElapsed = 0;
    this.reachDestFlag = false;

    this._accTable = parseAccTable(opts.acceleration, opts.barrageAngle);
    this._target = opts.target ?? null;
    this._weaponPos = opts.weaponPos ?? null;
  }

  /**
   * calcSpeed (battlebulletunit.lua:780-782) without the game's (1 + bulletSpeedRatio): the simulator has no
   * buffs.
   */
  calcSpeed() {
    const rad = this.yAngle * DEG_TO_RAD;
    const converted = this.velocity * BULLET_SPEED_CONVERT;
    this.speed = {
      x: converted * Math.cos(rad),
      y: converted * Math.sin(rad),
    };
  }

  /** FixRange (battlebulletunit.lua:819-831). */
  FixRange() {
    this.range = this._rangeOffset === 0
      ? this._baseRange
      : this._baseRange + this._rangeOffset * (this.rng() - 0.5);
    this.range = Math.max(0, this.range);
    this.sqrRange = this.range * this.range;
  }

  // PascalCase names mirror the Lua originals (battlebulletunit.lua:411-423).
  HasAcceleration() {
    return this._accTable.accels.length > 0;
  }

  IsTracker() {
    return this._accTable.tracker != null;
  }

  IsCircle() {
    return this._accTable.circle != null;
  }

  IsOrbit() {
    return this._accTable.orbit != null;
  }

  /** Priority chain of battlebulletunit.lua:738-768. */
  InitSpeed() {
    this.calcSpeed();
    if (this.HasAcceleration()) {
      // battlebulletunit.lua:745-750. _speedCross is _speedNormal rotated 90deg (the game's Cross with
      // Vector3.up).
      const rad = this.yAngle * DEG_TO_RAD;
      this._speedLength = magnitude(this.speed);
      this._speedNormal = { x: Math.cos(rad), y: Math.sin(rad) };
      this._speedCross = { x: -this._speedNormal.y, y: this._speedNormal.x };
      this.updateSpeed = this.doAccelerate;
    } else if (this.IsTracker()) {
      // doTrack: seed the homing parameters (battlebulletunit.lua:751-758).
      const tracker = this._accTable.tracker;
      this._trackRange = tracker.range ?? 50;
      this._trackerAngularRad = (tracker.angular ?? 3) * DEG_TO_RAD;
      this._trackingTarget = null;
      this.updateSpeed = this.doTrack;
    } else if (this.IsCircle()) {
      // battlebulletunit.lua:759-764. A data `center` is {x,y,z}; game z is the core's y. _centripetalSpeed
      // carries the per-tick (1/30 s) scale, so doCircle stays scale-free.
      const circle = this._accTable.circle;
      const center = circle.center;
      this._originPos = center
        ? { x: center.x, y: center.z ?? 0 }
        : this._target;
      this._circleAntiClockwise = !!circle.antiClockWise;
      this._centripetalSpeed = (circle.centripetalSpeed ?? 0) * TICK_SECONDS;
      this._convertedVelocity = this.velocity * BULLET_SPEED_CONVERT;
      this._inverseFlag = 1;
      this.updateSpeed = this.doCircle;
    } else {
      this.updateSpeed = this.doNothing;
    }
  }

  /** The gravity integrator (battlebulletunit.lua:115-119). */
  doNothing() {
    if (this.gravity !== 0) {
      this.verticalSpeed += this.gravity;
    }
  }

  /**
   * GetAcceleration (battlebulletunit.lua:427-442): the latest record whose `t` is at most one ACC_INTERVAL
   * ahead. The epsilon absorbs the drift of summing 1/30. `accels` is sorted by `t`.
   */
  GetAcceleration() {
    const accels = this._accTable.accels;
    for (let i = accels.length - 1; i >= 0; i--) {
      const rec = accels[i];
      if (rec.t <= this.timeElapsed + ACC_INTERVAL + 1e-9) return { u: rec.u, v: rec.v };
    }
    return { u: 0, v: 0 };
  }

  /** battlebulletunit.lua:444-448. Safe to mutate: parseAccTable returns fresh record objects. */
  reverseAcceleration() {
    for (const rec of this._accTable.accels) rec.u = -rec.u;
  }

  /**
   * battlebulletunit.lua:18-38. u acts along _speedNormal and v along _speedCross as velocity components, so
   * the turn a given v makes scales with the speed; it is not a fixed-degree turn.
   */
  doAccelerate() {
    const { u, v } = this.GetAcceleration();
    if (u === 0 && v === 0) return;

    if (u < 0 && this._speedLength + u < 0) {
      this.reverseAcceleration();
    }

    this.speed = {
      x: this.speed.x + this._speedNormal.x * u + this._speedCross.x * v,
      y: this.speed.y + this._speedNormal.y * u + this._speedCross.y * v,
    };

    this._speedLength = magnitude(this.speed);
    if (this._speedLength !== 0) {
      this._speedNormal = { x: this.speed.x / this._speedLength, y: this.speed.y / this._speedLength };
    }
    this._speedCross = { x: -this._speedNormal.y, y: this._speedNormal.x };
  }

  /**
   * battlebulletunit.lua:41-55. Acquire uses `<=`, drop uses `<`, as in the Lua: a target exactly on the
   * range edge acquires and then never drops.
   */
  _resolveTrackingTarget() {
    const distance = Math.hypot(this._target.x - this.position.x, this._target.y - this.position.y, this.altitude);
    if (this._trackingTarget === null && distance <= this._trackRange) {
      this._trackingTarget = this._target;
    }
    if (this._trackingTarget === null || this._trackingTarget === DROPPED) {
      return null;
    }
    if (this._trackRange < distance) {
      this._trackingTarget = DROPPED;
      return null;
    }
    return this._trackingTarget;
  }

  /** battlebulletunit.lua:40-83. */
  doTrack() {
    if (!this._target) return;
    const target = this._resolveTrackingTarget();
    if (!target) return;

    // The target sits at height 0 and the shell flies above it, so the unit vector loses some
    // of its flat length close in, and the shell keeps correcting there.
    const flat = sub(target, this.position);
    const toTarget = scale(flat, 1 / (Math.hypot(flat.x, flat.y, this.altitude) || 1));
    const speedDir = normalize(this.speed);
    const dotValue = dot(speedDir, toTarget);
    if (dotValue >= TRACKER_ANGLE) return;

    // Game cross with the z->y mapping: slot4.z*slot3.x - slot4.x*slot3.z.
    const crossValue = speedDir.y * toTarget.x - speedDir.x * toTarget.y;

    let cos = dotValue;
    let sin = crossValue;
    if (dotValue < Math.cos(this._trackerAngularRad)) {
      cos = Math.cos(this._trackerAngularRad);
      sin = Math.sin(this._trackerAngularRad) * (crossValue >= 0 ? 1 : -1);
    }
    // Within one step (dotValue >= cos(step)): cos/sin stay dot/cross, which
    // rotates the heading by the exact remaining angle — the snap.
    this.speed = rotate(this.speed, cos, sin);
  }

  /**
   * battlebulletunit.lua:100-113. Speed is the displacement to the next point on the circle, which pins an
   * exact radius. _inverseFlag is the radial in/out oscillation.
   */
  doCircle() {
    if (!this._originPos) return;

    const offset = sub(this.position, this._originPos);
    const radius = magnitude(offset);
    if (radius - this._centripetalSpeed * this._inverseFlag < 0) {
      this._inverseFlag = -this._inverseFlag;
    }
    if (radius <= 1e-5) return;

    const newRadius = radius - this._centripetalSpeed * this._inverseFlag;
    const angle = (this._convertedVelocity / radius)
      * (this._circleAntiClockwise ? 1 : -1);
    const rotated = rotate(offset, Math.cos(angle), Math.sin(angle));
    const newOffset = scale(rotated, newRadius / radius);
    this.speed = sub(newOffset, offset);
  }

  /**
   * battlebulletunit.lua:85-91. Harness-only: the game's base InitSpeed has no orbit branch and no bullet
   * carries acceleration.orbit, so InitSpeed never assigns this.
   */
  doOrbit() {
    if (!this._weaponPos) return;

    const offset = sub(this._weaponPos, this.position);
    const distance = magnitude(offset);
    const toWeapon = normalize(offset);
    const headingDir = normalize(this.speed);

    const blendBase = distance > 10
      ? toWeapon
      : { x: -toWeapon.y, y: toWeapon.x };
    this.speed = normalize(add(blendBase, headingDir));
  }

  /** battlebulletunit.lua:139-157. The fieldSwitchHeight / dive branch is not modelled. */
  Update() {
    this.updateSpeed();
    this.position.x += this.speed.x;
    this.position.y += this.speed.y;
    this.altitude += this.verticalSpeed;

    if (this.gravity === 0) {
      // Height counts: a shell drifting up by a hair passes a range it lands on exactly.
      this.reachDestFlag = this.sqrRange
        < sqrDistance(this.spawnPos, this.position) + (this.altitude - this.spawnAltitude) ** 2;
    } else {
      this.reachDestFlag = this.altitude <= BOMB_DETONATE_HEIGHT;
    }
  }
}
