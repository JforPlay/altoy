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

export function weaponCycleInterval(weapon, reloadStat) {
  return calculateReloadTime(weapon.reloadMax, reloadStat) + (weapon.cycleExtra ?? 0);
}
