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

/**
 * rec (fleet_sim_dots.json): {life, int, a: attribute key, num, k, chp?, inj?, lv?: payload by level}
 * Returns null when the record needs something the sim does not track; the caller must disclose it.
 */
export function dotTickDamage(rec, { level, correctedDmg, stat }) {
  if (!rec || !(rec.int > 0)) return null;
  const payload = (rec.lv && level != null && rec.lv[String(level)]) || rec;
  if (payload.chp) return null;
  return Math.max(0, Math.floor((payload.num || 0) + correctedDmg * (1 + stat * PERCENT) * (payload.k || 0)));
}

/**
 * battleunit.lua AddBuff keeps ONE instance per buff id on the target, whoever shot it: a higher group level
 * replaces it, an equal or lower one only refreshes its time and keeps the first shooter's damage.
 * Walks every landing in time order and keeps the chance that each source's burn is the one up, so the result is
 * an expected value. The tick clock is not tracked: ticks are burning time over the interval.
 * burns: [{buffId, dot, group, landings: [{t, p}]}], each given its `ticks`. Returns [{dot, uptime}] per buff id.
 */
export function settleBurns(burns, window) {
  const settled = [];
  for (const buffId of new Set(burns.map((b) => b.buffId))) {
    const all = burns.filter((b) => b.buffId === buffId);
    const { dot } = all[0];
    const events = all.flatMap((b) => b.landings.map(({ t, p }) => ({ b, t, p }))).sort((x, y) => x.t - y.t);
    for (const b of all) b.ticks = 0;
    let up = [];      // {b, until, m}: chance m that b's burn is up and runs out at `until`
    let none = 1;
    let now = 0;
    const advance = (t) => {
      up = up.filter((s) => {
        s.b.ticks += s.m * (Math.min(t, s.until) - now) / dot.int;
        if (s.until > t) return s.m > 1e-9;
        none += s.m;
        return false;
      });
      now = t;
    };
    for (const { b, t, p } of events) {
      if (!(p > 0) || t >= window) continue;
      advance(t);
      const landed = new Map([[b, none * p]]);
      none *= 1 - p;
      for (const s of up) {
        const owner = b.group > s.b.group ? b : s.b;
        landed.set(owner, (landed.get(owner) || 0) + s.m * p);
        s.m *= 1 - p;
      }
      // life 0 = the buff never expires.
      for (const [owner, m] of landed) up.push({ b: owner, until: t + (dot.life || Infinity), m });
    }
    advance(window);
    settled.push({ dot, uptime: all.reduce((sum, b) => sum + b.ticks, 0) * dot.int });
  }
  return settled;
}
