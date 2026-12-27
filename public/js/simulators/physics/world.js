import { TICK_SECONDS } from './constants.js';
import { createBulletUnit } from './bullet-registry.js';
import { createWeaponUnit } from './weapons/weapon-registry.js';

export class World {
  constructor() {
    this.bullets = [];
    this.weapons = [];
    this.time = 0;       // game seconds stepped so far
    this.pending = [];
    this._ticks = 0;
    /** Field edges { l, r, u, d, uv }, or null for an endless field. See _edge(). */
    this.bounds = null;
    /** Called with each child spec a unit returns from drainEmits(). Null = no children supported. */
    this.onEmit = null;
  }

  /**
   * Rejects non-finite input: with a NaN velocity the squared-distance range check never trips, so the bullet
   * would leak.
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

  clear() {
    this.bullets = [];
    this.weapons = [];
    this.pending = [];
  }

  /**
   * By `out_bound` (battledataproxy.lua Update). 0: removed at any edge. 1: may leave and come back, except
   * on the left. 3: may leave, and has more room at the top. 4: a splitting shell splits. A bomb may also
   * leave on the left.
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
   * The cached length is deliberate: a child spawned via onEmit lands past `n` and Updates on the next
   * step(), as in the Lua (`pairs(BulletList)` does not see new entries). Waiting shots leave last, so they
   * too first move on the next step.
   */
  step() {
    this.time = ++this._ticks * TICK_SECONDS;
    const n = this.bullets.length;
    for (let i = 0; i < n; i++) this._advance(this.bullets[i]);
    for (let i = 0; i < n; i++) this._drain(this.bullets[i]);
    this.bullets = this.bullets.filter((b) => !b.reachDestFlag);

    const wn = this.weapons.length;
    for (let i = 0; i < wn; i++) {
      this.weapons[i].timeElapsed += TICK_SECONDS;
      this.weapons[i].Update();
    }
    this.weapons = this.weapons.filter((w) => !w.finished && w.timeElapsed < w.maxTime - 1e-9);

    this._runDue();
  }
}
