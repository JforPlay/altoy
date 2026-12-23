/**
 * physics/world.js
 * World — the fixed-timestep container for the physics simulation. step()
 * advances every live unit by exactly one 1/30 game-second tick (the game's
 * fixed Update rate). The view driver calls step() from a real-time
 * accumulator; the physics itself never reads wall-clock time.
 */

import { TICK_SECONDS } from './constants.js';
import { createBulletUnit } from './bullet-registry.js';
import { createWeaponUnit } from './weapons/weapon-registry.js';

export class World {
  constructor() {
    this.bullets = [];
    this.weapons = [];
    this.time = 0;       // game seconds stepped so far
    this.pending = [];   // shots waiting for their moment, see schedule()
    this._ticks = 0;
    /** Field edges { l, r, u, d, uv }, or null for an endless field. See _edge(). */
    this.bounds = null;
    /**
     * Optional emit callback. A unit that produces children mid-tick (e.g.
     * ShrapnelBulletUnit on SPLIT) pushes child specs onto its own
     * _pendingEmits queue and returns them from drainEmits(); step() routes
     * each through onEmit so the view driver can run them through its
     * existing createBullet dispatch. Null = no children supported.
     */
    this.onEmit = null;
  }

  /**
   * Create a bullet, resolve its range and initial speed, and add it to the
   * simulation. Rejects a non-finite spawn position, heading or velocity — a
   * NaN velocity yields a bullet whose squared-distance range check never
   * trips, so it would leak — and returns null in that case.
   *
   * Curving bullets need no extra spawn path: `opts.acceleration` (plus
   * `barrageAngle` and `target`) flows straight through to the BulletUnit
   * constructor, and InitSpeed picks doAccelerate / doTrack / doCircle.
   */
  spawnBullet(opts) {
    if (!Number.isFinite(opts.spawnX) ||
        !Number.isFinite(opts.spawnY) ||
        !Number.isFinite(opts.yAngle) ||
        !Number.isFinite(opts.velocity)) {
      return null;
    }
    return this._launch(opts);
  }

  _launch(opts) {
    const unit = createBulletUnit(opts.type, opts);
    unit.FixRange();
    unit.SetSpawnPosition?.();
    unit.InitSpeed();
    this.bullets.push(unit);
    unit.Start?.();
    this._drain(unit);
    return unit;
  }

  _drain(unit) {
    if (!this.onEmit || !unit.drainEmits) return;
    for (const spec of unit.drainEmits()) this.onEmit(spec);
  }

  /**
   * Run `fn` after `delay` game seconds, or now when there is none. Shots are timed here
   * rather than with setTimeout so that they follow the speed buttons and the pause.
   */
  schedule(delay, fn) {
    if (delay <= 0) fn();
    else this.pending.push({ at: this.time + delay, fn });
  }

  _runDue() {
    const due = this.pending.filter((p) => p.at <= this.time + 1e-9);
    if (!due.length) return;
    this.pending = this.pending.filter((p) => !due.includes(p));
    due.sort((a, b) => a.at - b.at).forEach((p) => p.fn());
  }

  /** Forget every shell, driver and waiting shot. */
  clear() {
    this.bullets = [];
    this.weapons = [];
    this.pending = [];
  }

  /**
   * What the field edge does to a shell heading out, by its `out_bound`
   * (battledataproxy.lua Update). 0: removed at any edge. 1: may leave and come back,
   * except on the left. 3: may leave, and has more room at the top. 4: a splitting shell
   * splits. A bomb may also leave on the left.
   */
  _edge(b) {
    if (!this.bounds) return null;
    const { l, r, u, d } = this.bounds;
    const { position: p, speed: v, outBound } = b;
    if (outBound === 4 && b.OutRange
      && ((p.x > r && v.x > 0) || (p.x < l + 8 && v.x < 0) || (p.y > u && v.y > 0) || (p.y < d + 8 && v.y < 0))) return 'end';
    if (outBound === 0 && ((p.x > r && v.x > 0) || (p.y < d && v.y < 0))) return 'gone';
    if (p.x < l && v.x < 0 && b.type !== 2 && b.type !== 16) return 'gone';
    return null;
  }

  _overTop(b) {
    if (!this.bounds || b.speed.y <= 0) return false;
    return (b.outBound === 0 && b.position.y > this.bounds.u) || (b.outBound === 3 && b.position.y > this.bounds.uv);
  }

  _advance(b) {
    b.timeElapsed += TICK_SECONDS;
    let edge = this._edge(b);
    if (!edge) {
      b.Update();
      if (this._overTop(b)) edge = 'end';
    }
    if (edge === 'end' && b.OutRange) b.OutRange();
    else if (edge) b.reachDestFlag = true;
  }

  /**
   * Create a bomb and add it to the simulation. Two modes:
   *
   * Airdrop (default): position derived from explodePos by BombBulletUnit's
   * SetSpawnPosition; validates explodePos and velocity.
   *
   * Non-airdrop (opts.airdrop === false): position from spawnX/spawnY like
   * spawnBullet; validates spawnX/spawnY/yAngle/velocity. explodePos may be
   * null (bomb falls along yAngle). Returns null on non-finite input.
   *
   * Precondition: opts.type is a registered bomb type (2 or 16); the
   * sim.engine.bullet.js dispatch guarantees it.
   */
  spawnBomb(opts) {
    if (opts.airdrop === false) {
      if (!Number.isFinite(opts.spawnX) ||
          !Number.isFinite(opts.spawnY) ||
          !Number.isFinite(opts.yAngle) ||
          !Number.isFinite(opts.velocity)) {
        return null;
      }
    } else {
      if (!Number.isFinite(opts.explodePos?.x) ||
          !Number.isFinite(opts.explodePos?.y) ||
          !Number.isFinite(opts.velocity)) {
        return null;
      }
    }
    return this._launch(opts);
  }

  /**
   * Create a long-lived weapon driver (beam type 24 / space-laser type 28),
   * begin its attack, and add it to the simulation. Mirrors spawnBullet's
   * validate-then-init shape. Returns null on a non-finite host position or an
   * unresolved weapon type.
   *
   * Unlike a bullet, a weapon unit re-anchors to a live host each tick: the
   * driver writes unit.hostPos (via updateHostPos) before each step().
   */
  spawnWeapon(opts) {
    if (!Number.isFinite(opts.hostPos?.x) || !Number.isFinite(opts.hostPos?.y)) {
      return null;
    }
    const unit = createWeaponUnit(opts.type, opts);
    if (!unit) return null;
    unit.DoAttack();
    this.weapons.push(unit);
    return unit;
  }

  /**
   * Advance the whole simulation by one fixed tick.
   *
   * Bullets advance in three phases: (1) Update every bullet alive at tick
   * start, (2) drain each one's emit queue through onEmit, (3) cull expired
   * units. Weapons then take an independent update + cull pass (no emit queue). Shots
   * whose time has come leave last, so they first move on the next step.
   *
   * Length-cached iteration is the mid-tick spawn invariant: a child
   * spawned via onEmit appends to `bullets` past index `n` and Updates on
   * the NEXT step(), not this one. This matches the Lua's loop semantics —
   * `for ... in pairs(BulletList)` does not see newly-inserted entries on
   * the current iteration — and it makes split timing deterministic.
   */
  step() {
    this.time = ++this._ticks * TICK_SECONDS;
    const n = this.bullets.length;
    for (let i = 0; i < n; i++) this._advance(this.bullets[i]);
    for (let i = 0; i < n; i++) this._drain(this.bullets[i]);
    this.bullets = this.bullets.filter((b) => !b.reachDestFlag);

    // Weapons run their own update + cull, independent of bullets. Length-cached
    // like the bullet loop (a unit added mid-tick Updates on the next step()).
    const wn = this.weapons.length;
    for (let i = 0; i < wn; i++) {
      this.weapons[i].timeElapsed += TICK_SECONDS;
      this.weapons[i].Update();
    }
    this.weapons = this.weapons.filter((w) => !w.finished);

    this._runDue();
  }
}
