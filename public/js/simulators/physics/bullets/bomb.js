/**
 * physics/bullets/bomb.js
 * BombBulletUnit — bullet types 2 (BOMB) and 16. Mirrors the game's
 * BattleBombBulletUnit (battlebombbulletunit.lua) plus the airdrop spawn
 * geometry from the view layer's getHeightAdjust (battlebullet.lua:226-239).
 *
 * An airdrop bomb is aimed at an `explodePos` — a planar {x, y} point the
 * firing pipeline supplies. It spawns above that point (and, with dropOffset,
 * behind it), then falls under gravity onto it. The game's explodePos vertical
 * component is always BombDetonateHeight; this core keeps the vertical
 * implicit (the BOMB_DETONATE_HEIGHT constant).
 *
 * Coordinate model: `position {x, y}` is the horizontal plane, `altitude` the
 * vertical axis. A bomb's horizontal `speed` drifts it toward explodePos while
 * `verticalSpeed` (solved at spawn) carries the descent.
 */

import { BulletUnit } from '../bullet-unit.js';
import { BULLET_SPEED_CONVERT, GRAVITY, AIRCRAFT_HEIGHT, BOMB_DETONATE_HEIGHT } from '../constants.js';
import { sqrDistance, add, sub, scale, rotate } from '../vec.js';

const DEG_PER_RAD = 180 / Math.PI;

export class BombBulletUnit extends BulletUnit {
  constructor(opts = {}) {
    super(opts);
    // The base defaults gravity to 0; a bomb defaults to BattleConfig.GRAVITY.
    if (opts.gravity == null) this.gravity = GRAVITY;
    // Mode flag: airdrop (default true for back-compat) repositions the bomb
    // above explodePos and aims at it; non-airdrop spawns at spawnX/spawnY
    // (already placed by super) and aims at explodePos only if one is supplied.
    this.airdrop = opts.airdrop ?? true;
    this.explodePos = opts.explodePos ?? null;            // both modes; null = aim-by-yAngle
    this.direction = opts.direction ?? 1;                 // host facing (+1 / -1)
    this.offsetY = opts.offsetY ?? AIRCRAFT_HEIGHT;       // drop height; game uses host y
    this.dropOffset = opts.dropOffset ?? false;           // spawn behind the aim point?
    this.launchVrtSpeed = opts.launchVrtSpeed ?? null;    // explicit vertical-speed override
    this.explodeTime = opts.explodeTime ?? null;          // extra_param.timeToExplode, seconds
    this.barragePriority = !!opts.barragePriority;
    this.barrageLowPriority = !!opts.barrageLowPriority;
    this.fixToRange = !!opts.fixToRange;
    this.offset = opts.offset ?? { x: 0, y: 0 };          // the shot's barrage offset
    this.barrageAngle = opts.barrageAngle ?? 0;
  }

  /**
   * Resolve the spawn geometry, then the vertical speed that brings the bomb down on
   * explodePos. An airdrop bomb is placed above that point (getHeightAdjust,
   * battlebullet.lua) and, with dropOffset, behind it; a launched one leaves from
   * spawnX / spawnY. Without an explodePos it just falls.
   * Mirrors battlebombbulletunit.lua SetSpawnPosition.
   */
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

  /**
   * Point the bomb at its landing spot; with barrageLowPriority it keeps the pattern's
   * own angle. A bomb never steers: the game always gives it doNothing, whatever
   * acceleration its record carries (battlebombbulletunit.lua InitSpeed).
   */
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
   * Advance one tick, then apply the bomb detonation rule. The base Update
   * already sets reachDestFlag from the altitude check; BattleBombBulletUnit.
   * IsOutRange (battlebombbulletunit.lua:37-51) overrides it — a bomb with a
   * timeToExplode deadline detonates ONLY on the timer, never on altitude. The
   * precast `_exist` gate is not modelled (the sim spawns a bomb only once it
   * exists).
   */
  Update() {
    super.Update();
    if (this.explodeTime != null) {
      this.reachDestFlag = this.timeElapsed + 1e-9 >= this.explodeTime;
    }
  }
}
