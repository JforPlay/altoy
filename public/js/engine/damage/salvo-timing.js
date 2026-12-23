// public/js/engine/damage/salvo-timing.js
/**
 * Salvo firing time ("VT" / volley time) from barrage config — the span a weapon
 * spends emitting one volley, BEFORE it can begin its post-fire recovery + reload.
 * The AL wiki folds this into a gun's effective fire cycle:
 *   cycle = reloadSeconds + salvoFiringDuration + auto_aftercast
 * (verified to the cent vs the wiki for 100mm 98식改 / 127mm 5식 / 138.6mm Mle1934 —
 * see equip.data.js getTheoreticalSurfaceDps and fleet-sim.damage.js).
 *
 * Pure; takes raw barrage rows (or a getBarrage lookup) so both adapters share it —
 * equip-viewer 이론 DPS and fleet-sim combat DPS. Mirrors the param shape of
 * fleet-sim.damage.js barrageBulletCount(barrageIds, getBarrage).
 *
 * The cooldown starts when the last shell has left.
 */

/**
 * Every shell of one barrage, with `t` in seconds from the trigger.
 * Mirrors battlebulletemitter.lua + barrageInteration:
 *  - wave 0 waits first_delay, every later wave waits senior_delay after the last shell;
 *  - with a `delay`, each shell waits it BEFORE leaving, the first one included;
 *  - `delta_delay` grows the wait from the third shell on (the wait is read from the
 *    shell just fired).
 * The shotgun emitter (battleshotgunemitter.lua) fires a wave at once and replaces the
 * fan angle with a whole-degree draw across `angleRange`.
 */
export function emitterShots(barrage, { shotgun = false, angleRange = 0, random = Math.random } = {}) {
  const q = (key) => barrage[key] || 0;
  const roll = (n) => 1 + Math.min(Math.floor(random() * n), n - 1);   // Lua math.random(n)
  const shots = [];
  let t = 0;
  for (let wave = 0; wave <= q('senior_repeat'); wave++) {
    t += q(wave ? 'senior_delay' : 'first_delay');
    for (let i = 0; i <= q('primal_repeat'); i++) {
      if (!shotgun) t += Math.max(0, q('delay') + Math.max(0, i - 1) * q('delta_delay'));
      let angle = q('angle') + i * q('delta_angle');
      if (shotgun) angle = (barrage.random_angle ? random() - 0.5 : 1) * roll(angleRange) - angleRange / 2;
      else if (barrage.random_angle) angle *= random() - 0.5;
      shots.push({
        t,
        x: q('offset_x') + i * q('delta_offset_x'),
        y: q('offset_z') + i * q('delta_offset_z'),
        angle,
      });
    }
  }
  return shots;
}

/** Seconds from the trigger to the last bullet of ONE barrage row (0 for a plain single shot / null). */
export function salvoFiringDuration(barrage) {
  return barrage ? emitterShots(barrage).at(-1).t : 0;
}

/**
 * A weapon's salvo firing time: the LONGEST barrage span across its barrage_ID
 * (barrages in one volley fire together, so the weapon is busy until the last finishes).
 * @param {number[]} barrageIds  weapon_property.barrage_ID
 * @param {(id:number)=>object|null} getBarrage  id → barrage row
 * @returns {number} seconds (0 when there are no resolvable barrages)
 */
export function weaponSalvoDuration(barrageIds, getBarrage) {
  if (!Array.isArray(barrageIds)) return 0;
  let max = 0;
  for (const id of barrageIds) {
    const span = salvoFiringDuration(getBarrage(id));
    if (span > max) max = span;
  }
  return max;
}
