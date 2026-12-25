const PRECISION = 0.05;   // seconds; the readout shows one decimal

/** damageAt must be monotone non-decreasing. Infinity if the boss survives the limit. */
export function solveTimeToKill(damageAt, bossHp, limit, precision = PRECISION) {
  const hp = Number(bossHp) || 0;
  const cap = Number(limit) || 0;
  if (typeof damageAt !== 'function' || hp <= 0 || cap <= 0) return Infinity;
  if (damageAt(cap) < hp) return Infinity;
  if (damageAt(0) >= hp) return 0;
  let lo = 0, hi = cap;
  while (hi - lo > precision) {
    const mid = (lo + hi) / 2;
    if (damageAt(mid) >= hp) hi = mid; else lo = mid;
  }
  return hi;
}

/**
 * `damageAt` runs over FIRING time; `timeLimit` and the returned `ttkSeconds` are on the battle clock
 * (startDelay included).
 */
export function computeClearCheck({ damageAt, fleetDps, bossHp, timeLimit, startDelay = 0 }) {
  const hp = Number(bossHp) || 0;
  const limit = Number(timeLimit) || 0;
  const delay = Number(startDelay) || 0;
  const usable = Math.max(0, limit - delay);

  if (typeof damageAt === 'function') {
    const t = solveTimeToKill(damageAt, hp, usable);
    return {
      ttkSeconds: Number.isFinite(t) ? t + delay : Infinity,
      clears: Number.isFinite(t),
      hpRemaining: Math.max(0, hp - damageAt(usable)),
    };
  }

  const dps = Number(fleetDps) || 0;
  if (dps <= 0 || hp <= 0) return { ttkSeconds: Infinity, clears: false, hpRemaining: hp };
  const ttkSeconds = hp / dps + delay;
  return { ttkSeconds, clears: ttkSeconds <= limit, hpRemaining: Math.max(0, hp - dps * usable) };
}
