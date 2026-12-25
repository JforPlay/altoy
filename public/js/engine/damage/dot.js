/**
 * battlebuffdot.lua CalcNumber: one tick is floor(number + igniteDMG), igniteDMG = weapon:GetCorrectedDMG() *
 * (1 + attr*0.01) * k (battleformulas.lua:195). The stack, suppression and (1 + enhanceRate) terms are
 * identity here. CaclulateDOTPlace's accuracy/resist attrs are 0 for both sides, so the attach roll is a flat
 * rant/10000.
 */
import { PERCENT } from './constants.js';

const RANT_FULL = 10000;

export function dotApplyChance({ rant, bullets, hitRate = 1, hitIgnore = false }) {
  const p = ((rant ?? RANT_FULL) / RANT_FULL) * (hitIgnore ? 1 : hitRate);
  if (!(p > 0) || !(bullets > 0)) return 0;
  return 1 - (1 - p) ** bullets;
}

export function dotUptime(life, applications, window) {
  if (!(applications > 0) || !(window > 0)) return 0;
  const gap = window / applications;
  return Math.min(window, applications * (life > 0 ? Math.min(gap, life) : gap));
}

/**
 * rec (fleet_sim_dots.json): {life, int, a: attribute key, num, k, chp?, inj?, lv?: payload by level}
 * Returns null when the record needs something the sim does not track; the caller must disclose it.
 */
export function dotSchedule(rec, ctx) {
  if (!rec || !(rec.int > 0)) return null;
  const payload = (rec.lv && ctx.level != null && rec.lv[String(ctx.level)]) || rec;
  if (payload.chp) return null;
  const applications = ctx.activations * dotApplyChance(ctx);
  const uptime = dotUptime(rec.life, applications, ctx.window);
  const tickDamage = Math.max(0, Math.floor(
    (payload.num || 0) + ctx.correctedDmg * (1 + ctx.stat * PERCENT) * (payload.k || 0)));
  return { ticks: Math.floor(uptime / rec.int), tickDamage, uptime, interval: rec.int };
}
