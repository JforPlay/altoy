const isFateGated = (sk) => typeof sk?.requirement === 'string' && sk.requirement.startsWith('Fate Simulation');

export function hasFateSimulation(ship) {
    return Object.values(ship?.skill || {}).some(isFateGated);
}

/**
 * `requirement` is the raw game string ("Default", "Limit Break 1/2/3", "Retrofit", "Devs 10", "Fate
 * Simulation 5", …). The sim assumes max limit break / max development; 개장 and 운명 시뮬레이션 are the two live
 * gates.
 */
export function liveSkillIds(ship, useRetrofit, useFate = true) {
    const skills = ship?.skill || {};
    const eligible = (sk) => (sk.requirement === 'Retrofit' ? !!useRetrofit
        : isFateGated(sk) ? useFate !== false : true);
    return Object.keys(skills).filter((sid) => {
        const sk = skills[sid];
        if (!sk || !eligible(sk)) return false;
        const target = sk.upgrade != null ? skills[String(sk.upgrade)] : null;
        return !(target && eligible(target));   // superseded only if the successor is itself live
    });
}

export function spSkillUpgradePairs(spConfig, getSPWeaponById) {
    if (!spConfig || !spConfig.id) return [];
    const w = getSPWeaponById(spConfig.id);
    const pairs = w?.skill_upgrade;
    if (!Array.isArray(pairs) || !pairs.length) return [];
    const maxLevel = Math.max(0, (w.levels?.length || 0) - 1);
    return (spConfig.level || 0) >= maxLevel ? pairs : [];
}

/**
 * Swapped PER TABLE, never blindly: a pair can upgrade into a skill the consuming table has no record of
 * (passive 11970 → 1011970), and swapping that one would delete a modelled buff.
 * Read the source off the pair, never `to - 1000000`: half the pairs do not follow it. A zeroed source is
 * skipped.
 */
export function applySPSkillUpgrade(ids, pairs, hasRecord) {
    if (!pairs || !pairs.length) return ids;
    const up = new Map();
    for (const pair of pairs) {
        const from = String(pair?.[0] ?? '');
        const to = String(pair?.[1] ?? '');
        if (from && from !== '0' && to && hasRecord(to)) up.set(from, to);
    }
    return up.size ? ids.map((id) => up.get(id) || id) : ids;
}
