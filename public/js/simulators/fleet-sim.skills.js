/**
 * Fleet Build Simulator — which of a ship's skills are live for the chosen build:
 * 개장 and 운명 시뮬레이션 gates, skill upgrades, and the swaps a maxed 전용 장비 makes.
 * Pure; shared by the stat (fleet-sim.calc.js) and damage (fleet-sim.damage.js) modules.
 */

/** `requirement` is "Fate Simulation 3"/"…5" — the step, which none-vs-max ignores. */
const isFateGated = (sk) => typeof sk?.requirement === 'string' && sk.requirement.startsWith('Fate Simulation');

/**
 * True when anything the ship has is gated behind 운명 시뮬레이션, which is what
 * decides whether the card shows the toggle at all (33 research ships).
 */
export function hasFateSimulation(ship) {
    return Object.values(ship?.skill || {}).some(isFateGated);
}

/**
 * The barrage skills a built ship actually fires.
 *
 * SUPERSEDED SKILLS ARE THE TRAP. A ship lists every rung of an upgrade chain,
 * not just the live one: 듀이 carries BOTH 20011 (Limit Break 1, upgrade→20012)
 * and 20012 (Limit Break 3, downgrade→20011). At max limit break only 20012
 * fires. 564 of the roster's barrage skills have this shape, so iterating
 * ship.skill naively counts most destroyers' and cruisers' barrage TWICE and
 * roughly doubles their contribution — a wrong headline number that looks
 * entirely plausible.
 *
 * `requirement` is the raw game string ("Default", "Limit Break 1/2/3",
 * "Retrofit", "Devs 10", "Fate Simulation 5", …). The sim assumes max limit
 * break / max development; 개장 and 운명 시뮬레이션 are the two live gates.
 *
 * A skill is superseded only when its successor is ITSELF live under the
 * current gates — not merely present in the list. 엘드릿지's 29022 (no gate)
 * upgrades into 29023 (Retrofit-gated): with the retrofit toggle off, 29023
 * fails its own gate, so 29022 must survive as the live rung. Checking
 * "does the target exist" instead of "is the target eligible" silently drops
 * BOTH ends of the chain whenever it crosses a gate boundary this way — 15
 * ships have this shape, 11 of them losing real modelled damage.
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

/**
 * The `[[from, to]]` skill upgrades a ship's EQUIPPED 전용 장비 grants, or `[]`.
 *
 * The upgrade fires at MAX enhancement only, so an under-levelled weapon grants
 * nothing. `level` is a 0-based index into `levels` (the same convention
 * `_getSPWeaponStatBonuses` clamps against), so max is `levels.length - 1`.
 *
 * Only dedicated weapons carry pairs (228 of 228; 0 generics), so reading them off
 * whatever is equipped needs no "is this the dedicated one" test of its own.
 * @param {object} spConfig slotConfig.spWeapon — { id, level } | null
 * @param {(id:(number|string))=>(object|null)} getSPWeaponById
 */
export function spSkillUpgradePairs(spConfig, getSPWeaponById) {
    if (!spConfig || !spConfig.id) return [];
    const w = getSPWeaponById(spConfig.id);
    const pairs = w?.skill_upgrade;
    if (!Array.isArray(pairs) || !pairs.length) return [];
    const maxLevel = Math.max(0, (w.levels?.length || 0) - 1);
    return (spConfig.level || 0) >= maxLevel ? pairs : [];
}

/**
 * Swap live skill ids for the rungs a maxed 전용 장비 upgrades them into.
 *
 * THE SWAP IS PER-TABLE, never a blind id swap. 17 of the 230 pairs upgrade into a
 * skill that has no record in the table being remapped — 드레이크's `1018300`
 * 단죄의 불꽃·改+ and three other barrages are flat internal casts in `skill.json`
 * with no level ladder and no weapon, so the barrage walk emits nothing for them by
 * design. Swapping regardless would DELETE a modelled component; keeping the base
 * rung lets the 「발동 조건이 아직 구현되지 않은 탄막 N개」 note carry it instead
 * (D3: disclose, never silently under-report).
 *
 * Sources are read from the pair, never computed: `to - 1000000` covers only 111 of
 * the 229 explicit pairs and the rest use other conventions (핫스 108090 → 108240,
 * 2B 117010 → 117030, 건스웨이 150580 → 10150580). WSL `spweapon_data_process.py`
 * takes the pair off the max-enhancement record, because the base record states the
 * same upgrade with its SOURCE ZEROED — a zeroed source is skipped here too.
 * @param {string[]} ids live skill ids
 * @param {Array<Array<number|string>>} pairs from spSkillUpgradePairs
 * @param {(id:string)=>boolean} hasRecord does the CONSUMING table know this id?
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
