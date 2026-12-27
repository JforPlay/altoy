/**
 * Models only what follows the shot (DoAttack -> run -> EnterCoolDown). Reload, tracking, targeting and
 * precast (battleweaponunit.lua) belong to sim.weapon.controller.js, which spawns this unit at fire time.
 */
export class WeaponUnit {
  constructor(opts = {}) {
    this.timeElapsed = 0;                            // seconds; World.step adds TICK_SECONDS
    this.finished = false;
    this.maxTime = opts.maxTime ?? Infinity;         // seconds; World.step drops the weapon then
    const h = opts.hostPos;
    this.hostPos = (h && Number.isFinite(h.x) && Number.isFinite(h.y))
      ? { x: h.x, y: h.y }
      : { x: 0, y: 0 };                              // game plane (x, y <- Lua z)
  }

  /** No production caller: a driver stays anchored to its spawn-time host position. */
  updateHostPos(pos) {
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      this.hostPos = { x: pos.x, y: pos.y };
    }
  }

  DoAttack() {}

  Update() {}

  EnterCoolDown() {
    this.finished = true;
  }
}
