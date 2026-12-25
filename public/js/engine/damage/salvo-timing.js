/**
 * Salvo firing time: the span a weapon spends emitting one volley. The cooldown starts when the last shell
 * has left, so cycle = reloadSeconds + salvoFiringDuration + auto_aftercast (matches the AL wiki).
 */

/**
 * Mirrors battlebulletemitter.lua + barrageInteration; `t` is seconds from the trigger.
 * - wave 0 waits first_delay, every later wave waits senior_delay after the last shell
 * - with a `delay`, each shell waits it BEFORE leaving, the first one included
 * - `delta_delay` grows the wait from the third shell on
 * - battleshotgunemitter.lua fires a wave at once and draws a whole-degree angle across `angleRange`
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

export function salvoFiringDuration(barrage) {
  return barrage ? emitterShots(barrage).at(-1).t : 0;
}

/** Barrages in one volley fire together, so the weapon is busy until the LONGEST one finishes. */
export function weaponSalvoDuration(barrageIds, getBarrage) {
  if (!Array.isArray(barrageIds)) return 0;
  let max = 0;
  for (const id of barrageIds) {
    const span = salvoFiringDuration(getBarrage(id));
    if (span > max) max = span;
  }
  return max;
}
