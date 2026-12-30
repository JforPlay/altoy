/**
 * Port of battleformulas.lua CalculateReloadTime (:313) and CaclulateAirAssistReloadMax (:326). Mirrors
 * fleet-sim.calc.js _reloadFormula.
 */
import { RELOAD_K1, RELOAD_K2, RELOAD_K3, AIR_ASSIST_RELOAD_RATIO } from './constants.js';

export function calculateReloadTime(reloadMax, reloadStat) {
  const denom = RELOAD_K1 * Math.sqrt((reloadStat + RELOAD_K2) * RELOAD_K3);
  if (!Number.isFinite(denom) || denom === 0) return 0;
  return reloadMax / denom;
}

export function calculateAirAssistReloadMax(reloadMaxValues) {
  if (!reloadMaxValues || reloadMaxValues.length === 0) return 0;
  const sum = reloadMaxValues.reduce((a, b) => a + b, 0);
  return (sum / reloadMaxValues.length) * AIR_ASSIST_RELOAD_RATIO;
}

/**
 * The opening cooldown, 0 for a weapon that starts ready. It is the RAW reload, with no salvo-firing time
 * (battleweaponunit.lua InitialCD passes GetReloadTime() alone).
 */
export const openingReload = (weapon, reloadStat) => (weapon.startsOnCooldown
  ? calculateReloadTime(weapon.reloadMax + (weapon.reloadAfter?.(0, 0) ?? 0), reloadStat) : 0);

/**
 * `stretch` for `salvoTimes`: `reloadAfter(n, t)` is the change of `reloadMax` for the reload that starts at t, once n
 * salvos are out; 0 = the opening cooldown.
 */
export const reloadStretch = (weapon, reloadStat) =>
  weapon.reloadAfter && ((n, t) => calculateReloadTime(weapon.reloadAfter(n, t), reloadStat));

export function weaponCycleInterval(weapon, reloadStat) {
  return calculateReloadTime(weapon.reloadMax, reloadStat) + (weapon.cycleExtra ?? 0);
}
