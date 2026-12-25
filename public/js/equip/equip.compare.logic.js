export function compareRowFlags(values, dir) {
    if (dir === 'none') return values.map(() => 'neutral');

    const present = values.filter(v => typeof v === 'number' && !Number.isNaN(v));
    if (present.length < 2) return values.map(() => 'neutral');

    const max = Math.max(...present);
    const min = Math.min(...present);
    if (max === min) return values.map(() => 'neutral');

    const bestVal = dir === 'lower' ? min : max;
    const worstVal = dir === 'lower' ? max : min;

    return values.map(v => {
        if (typeof v !== 'number' || Number.isNaN(v)) return 'neutral';
        if (v === bestVal) return 'best';
        if (v === worstVal) return 'worst';
        return 'neutral';
    });
}

export function theoreticalDps({ damage, coefficient, bullets, armorMod, reloadSeconds }) {
  const coef = (coefficient == null ? 100 : coefficient) / 100;
  const mod = armorMod == null ? 1 : armorMod;
  if (!(damage > 0) || !(bullets > 0) || !(reloadSeconds > 0)) return null;
  if (!Number.isFinite(coef) || !Number.isFinite(mod)) return null;
  return (damage * coef * bullets * mod) / reloadSeconds;
}

export function formatDps(dps) {
  return dps >= 100 ? String(Math.round(dps)) : dps.toFixed(1);
}

/**
 * An airstrike's effective period is the launcher reload × this (launch + flight + ordnance drop), per the AL
 * wiki's Surface DPS (Module:Thebombzen/EquipmentList).
 */
export const AIRCRAFT_DPS_FACTOR = 2.2;

export function combinedSurfaceDps(weapons, { isAircraft, airstrikeReload }) {
  const totals = [0, 0, 0];
  let any = false;
  const airReload = isAircraft && airstrikeReload > 0 ? airstrikeReload * AIRCRAFT_DPS_FACTOR : null;
  for (const w of weapons) {
    if (isAircraft && w.isGun) continue;
    if (!w.mods) continue;
    const reloadSeconds = isAircraft
      ? airReload
      : (w.reloadSeconds == null ? w.reloadSeconds : w.reloadSeconds + (w.cycleExtra || 0));
    for (let a = 0; a < 3; a++) {
      const dps = theoreticalDps({
        damage: w.damage, coefficient: w.coefficient, bullets: w.bullets,
        armorMod: w.mods[a], reloadSeconds,
      });
      if (dps != null) { totals[a] += dps; any = true; }
    }
  }
  return any ? totals : null;
}

export function buildComparisonRows(rows) {
    return rows
        .filter(row => row.cells.some(c => c.display !== '-'))
        .map(row => {
            const flags = compareRowFlags(row.cells.map(c => c.value), row.dir);
            return { ...row, cells: row.cells.map((c, i) => ({ ...c, flag: flags[i] })) };
        });
}
