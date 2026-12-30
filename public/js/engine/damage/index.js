import { computeHitDamage } from './formula.js';
import { computeSalvo } from './salvo.js';
import { calculateReloadTime, openingReload, reloadStretch, weaponCycleInterval } from './reload.js';
import { rollUpWeapon } from './timeline.js';

export { computeHitDamage, computeAccuracy } from './formula.js';
export { computeSalvo } from './salvo.js';
export { dotTickDamage, dotApplyChance, settleBurns } from './dot.js';
export { countSalvos, rollUpWeapon } from './timeline.js';
export { calculateReloadTime, calculateAirAssistReloadMax, weaponCycleInterval } from './reload.js';
export { salvoFiringDuration, weaponSalvoDuration } from './salvo-timing.js';
export { ARMOR_PRESETS, makeTarget, makeMetaTarget, DEFAULT_ADAPT, DEFAULT_ARMOR_REDUCE } from './targets.js';
export { computeClearCheck, solveTimeToKill } from './clear-check.js';
export { BATTLE_START_DELAY } from './constants.js';

function rollSchedule(s, t) {
  if (s.activations != null) {
    const share = s.activationWindow > 0 ? Math.min(1, t / s.activationWindow) : 1;
    const salvoCount = s.activations * share;
    const total = s.expectedSalvo * salvoCount;
    return { salvoCount, total, dps: t > 0 ? total / t : 0 };
  }
  if (s.shots) {
    const salvoCount = s.shots.filter((at) => at <= t).length / s.mounts;
    const total = s.expectedSalvo * salvoCount;
    return { salvoCount, total, dps: t > 0 ? total / t : 0 };
  }
  return rollUpWeapon(s.expectedSalvo, s.cycle, {
    initialDelay: s.initialDelay, window: t, coolStart: s.coolStart, stretch: s.stretch, readySalvos: s.readySalvos,
  });
}

/** Hit/crit fields a DOT tick has no answer for; null renders as — in the panel. */
const DOT_HIT = { hitRate: null, critRate: null, critMult: null, armorMod: null, airMitigation: null };

export function damageAtTime(schedules, t) {
  let sum = 0;
  for (const s of schedules) sum += rollSchedule(s, t).total;
  return sum;
}

export function simulateAttacker(attacker, weapons, target, opts = {}) {
  const timeWindow = opts.window ?? 90;
  const schedules = [];
  const perWeapon = weapons.map((w) => {
    const isDot = w.tickDamage != null;
    const hit = isDot ? DOT_HIT : computeHitDamage(attacker, w, target);
    const salvo = isDot ? { expectedSalvo: w.tickDamage } : computeSalvo(hit, w.bulletsPerSalvo);
    const isBarrage = w.activations != null;
    const reloadInterval = isBarrage ? 0 : calculateReloadTime(w.reloadMax, attacker.reload);
    // cycleExtra is a fixed time NOT scaled by the reload stat; `reloadInterval` stays raw for display.
    const schedule = isBarrage
      ? {
          expectedSalvo: salvo.expectedSalvo,
          activations: w.activations,
          activationWindow: w.activationWindow ?? timeWindow,
        }
      : {
          expectedSalvo: salvo.expectedSalvo,
          cycle: weaponCycleInterval(w, attacker.reload),
          initialDelay: w.initialDelay ?? 0,
          coolStart: openingReload(w, attacker.reload),
          stretch: reloadStretch(w, attacker.reload),
          readySalvos: w.readySalvos,
          shots: w.shots,
          mounts: w.mounts ?? 1,
        };
    if (!w.excluded) schedules.push(schedule);
    const roll = rollSchedule(schedule, timeWindow);
    return {
      excluded: !!w.excluded,
      label: w.label,
      mounts: w.mounts ?? null,
      bulletsPerSalvo: w.bulletsPerSalvo ?? null,
      oneSalvoExpected: salvo.expectedSalvo,
      reloadInterval,
      salvoCount: roll.salvoCount,
      total: roll.total,
      dps: roll.dps,
      hitRate: hit.hitRate,
      critRate: hit.critRate,
      critMult: hit.critMult,
      armorMod: hit.armorMod,
      airMitigation: hit.airMitigation,
      cadence: w.cadence ?? null,
    };
  });
  const counted = perWeapon.filter((w) => !w.excluded);
  const oneShotExpected = counted.reduce((s, w) => s + w.oneSalvoExpected, 0);
  const total = counted.reduce((s, w) => s + w.total, 0);
  const dps = timeWindow > 0 ? total / timeWindow : 0;
  return { perWeapon, oneShotExpected, total, dps, schedules };
}

export function simulateFleet(ships, target, opts = {}) {
  const timeWindow = opts.window ?? 90;
  const perShip = ships.map((s) => ({ ref: s.ref, ...simulateAttacker(s.profile, s.weapons, target, opts) }));
  const total = perShip.reduce((s, x) => s + x.total, 0);
  const dps = timeWindow > 0 ? total / timeWindow : 0;
  const schedules = perShip.flatMap((s) => s.schedules);
  return { perShip, total, dps, window: timeWindow, damageAt: (t) => damageAtTime(schedules, t) };
}
