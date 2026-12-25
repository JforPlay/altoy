/**
 * Types 2 (BOMB) and 16: battlebombbulletunit.lua plus the airdrop spawn geometry of getHeightAdjust
 * (battlebullet.lua:226-239). explodePos is planar {x, y}: its height in the game is always
 * BombDetonateHeight.
 */

import { BulletUnit } from '../bullet-unit.js';
import { BULLET_SPEED_CONVERT, GRAVITY, AIRCRAFT_HEIGHT, BOMB_DETONATE_HEIGHT } from '../constants.js';
import { sqrDistance, add, sub, scale, rotate } from '../vec.js';

const DEG_PER_RAD = 180 / Math.PI;

export class BombBulletUnit extends BulletUnit {
  constructor(opts = {}) {
    super(opts);
    if (opts.gravity == null) this.gravity = GRAVITY;
    this.airdrop = opts.airdrop ?? true;
    this.explodePos = opts.explodePos ?? null;
    this.direction = opts.direction ?? 1;                 // host facing (+1 / -1)
    this.offsetY = opts.offsetY ?? AIRCRAFT_HEIGHT;       // drop height; game uses host y
    this.dropOffset = opts.dropOffset ?? false;
    this.launchVrtSpeed = opts.launchVrtSpeed ?? null;
    this.explodeTime = opts.explodeTime ?? null;          // extra_param.timeToExplode, seconds
    this.barragePriority = !!opts.barragePriority;
    this.barrageLowPriority = !!opts.barrageLowPriority;
    this.fixToRange = !!opts.fixToRange;
    this.offset = opts.offset ?? { x: 0, y: 0 };
    this.barrageAngle = opts.barrageAngle ?? 0;
  }

  SetSpawnPosition() {
    const convertedVelocity = this.velocity * BULLET_SPEED_CONVERT;
    if (this.airdrop) {
      const dropOffsetX = this.dropOffset
        ? Math.sqrt(Math.abs(2 * this.offsetY / this.gravity))
            * convertedVelocity * Math.sign(this.direction || 1)
        : 0;
      this.position = { x: this.explodePos.x - dropOffsetX, y: this.explodePos.y };
      this.spawnPos = { x: this.position.x, y: this.position.y };
      this.altitude = this.offsetY;
    }
    if (!this.explodePos) return;

    // barragePriority: the pattern moves the landing spots, not the launch. The shot's
    // offset shifts the spot, then its angle swings it round the ship.
    if (this.barragePriority) {
      const a = this.barrageAngle * Math.PI / 180;
      const d = sub(add(this.explodePos, this.offset), this.spawnPos);
      this.explodePos = add(this.spawnPos, rotate(d, Math.cos(a), Math.sin(a)));
    }
    let landing = BOMB_DETONATE_HEIGHT;
    const reach = Math.sqrt(sqrDistance(this.explodePos, this.spawnPos));
    if (this.fixToRange && this.range < reach) {
      this.explodePos = add(this.spawnPos, scale(sub(this.explodePos, this.spawnPos), this.range / reach));
      landing = this.altitude;
    }

    // Flight time in ticks. The game's distance keeps the landing height, which is what
    // stops it being 0 for a bomb directly overhead.
    if (convertedVelocity !== 0) {
      const flightTime = Math.sqrt(sqrDistance(this.spawnPos, this.explodePos) + landing * landing) / convertedVelocity;
      this.verticalSpeed = this.launchVrtSpeed
        ?? (landing - this.altitude) / flightTime - 0.5 * this.gravity * flightTime;
    }
  }

  /** With barrageLowPriority the bomb keeps the pattern's own angle (battlebombbulletunit.lua InitSpeed). */
  InitSpeed() {
    if (this.explodePos && !this.barrageLowPriority) {
      this.yAngle = Math.atan2(
        this.explodePos.y - this.spawnPos.y,
        this.explodePos.x - this.spawnPos.x,
      ) * DEG_PER_RAD;
    }
    this.calcSpeed();
    this.updateSpeed = this.doNothing;
  }

  /**
   * battlebombbulletunit.lua:37-51: a bomb with a timeToExplode deadline detonates only on the timer, never
   * on altitude.
   */
  Update() {
    super.Update();
    if (this.explodeTime != null) {
      this.reachDestFlag = this.timeElapsed + 1e-9 >= this.explodeTime;
    }
  }
}
