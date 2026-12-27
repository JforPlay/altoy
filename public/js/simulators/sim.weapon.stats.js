// Reload→cooldown constants from BattleConfig (AzurLaneLuaScripts/KR
// mod/battle/data/battleconfig.lua:16-18); formula in battleformulas.lua:312:
//   CalculateReloadTime(reload_max, loadSpeed) = reload_max / K1 / sqrt((loadSpeed + K2) * K3)
const RELOAD_K1 = 6;
const RELOAD_K2 = 100;
const RELOAD_K3 = 3.14;

/** loadSpeed 100 is the in-game equip-detail default (model/vo/equipment.lua:93). */
export function weaponCooldownSeconds(reloadMax, loadSpeed = 100) {
    if (!reloadMax) return null;
    return reloadMax / RELOAD_K1 / Math.sqrt((loadSpeed + RELOAD_K2) * RELOAD_K3);
}

/**
 * battleweaponunit.lua:738, battleskilleffect.lua:27. The "Harm" family, also comma-joined
 * ("TargetAllHarm,TargetShipTag,TargetRandom"), selects enemies; TargetNil / TargetNull, self, ally and bare
 * ship-tag choices do not. The caller must resolve TargetSameToLastEffect first.
 */
export function targetChoiceAimsAtEnemy(targetChoise) {
    if (!targetChoise) return false;
    return /Harm/.test(targetChoise);
}

/**
 * battlebombbulletunit.lua SetExplodePosition (:79), battlebulletdatafunction.lua:104-112. Never by aim_type:
 * 볼가's 64981 is aim_type=1 yet TargetNil, so it lands at host + range. Sim y = game depth (z); direction 1 =
 * right, -1 = left. The caller adds randomOffset / targetOffset.
 */
export function airdropExplodeBase({ aimAtEnemy, host, enemy, range = 0, direction = 1, targetFixX, targetFixZ }) {
    if (targetFixX !== undefined && targetFixZ !== undefined) {
        return { x: targetFixX, y: targetFixZ };
    }
    if (aimAtEnemy && enemy) {
        return { x: enemy.x, y: enemy.y };
    }
    return { x: host.x + range * direction, y: host.y };
}

/**
 * Mirrors emitterShots (engine/damage/salvo-timing.js). The rows come from the first valid barrage;
 * `totalBullets` sums every pattern; `uniform` is false when patterns differ in bullet count.
 */
export function computeBarrageStats(weapon, dataStores) {
    const barrageIds = Array.isArray(weapon?.barrage_ID) ? weapon.barrage_ID : [];
    const barrageData = dataStores?.barrageData || {};

    let total = 0;
    let rep = null;
    let firstPerPattern = null;
    let patternCount = 0;
    let uniform = true;

    for (const id of barrageIds) {
        const b = barrageData[id];
        if (!b) continue;
        patternCount++;
        const perPattern = ((b.senior_repeat || 0) + 1) * ((b.primal_repeat || 0) + 1);
        total += perPattern;
        if (rep === null) { rep = b; firstPerPattern = perPattern; }
        else if (perPattern !== firstPerPattern) { uniform = false; }
    }

    if (rep === null) return null;

    return {
        totalBullets: total,
        waves: (rep.senior_repeat || 0) + 1,
        bulletsPerWave: (rep.primal_repeat || 0) + 1,
        delay: rep.delay || 0,
        seniorDelay: rep.senior_delay || 0,
        // Scatter cone — model/vo/equipment.lua:457 (note: primal_repeat, not +1).
        scatterAngle: rep.random_angle
            ? (rep.angle || 0)
            : Math.abs(rep.delta_angle || 0) * (rep.primal_repeat || 0),
        patternCount,
        uniform,
    };
}

/**
 * A mounted beam (24) or space laser (28): how long it stays, how often it hits, what it waits first; null for
 * a gun. A beam's barrage `delay` is its duration, not a pause between shells. `buffTime`: see
 * getWeaponIdsFromSkill.
 */
export function computeBeamStats(weapon, { barrageData, bulletData }, buffTime = Infinity) {
    if (weapon.type !== 24 && weapon.type !== 28) return null;
    const barrage = barrageData[weapon.barrage_ID?.[0]] || {};
    const bullet = bulletData[weapon.bullet_ID?.[0]] || {};
    const [wait, lasts, interval] = weapon.type === 24
        ? [barrage.first_delay, barrage.delay, barrage.delta_delay]
        : [bullet.extra_param?.aim_time, bullet.extra_param?.attack_time, bullet.hit_type?.interval];
    return { wait: wait || 0, duration: Math.min(lasts, buffTime - (wait || 0)), interval, count: weapon.bullet_ID?.length || 0 };
}

/**
 * $n → descGetAdd[n-1] = [min, max]; descGet is the pre-formatted max-level string. A single /\$(\d+)/ pass
 * keeps $10 from being mangled by a $1 replacement.
 */
export function formatSkillDesc(desc, { descGetAdd, descGet } = {}) {
    if (!desc) return '설명 없음';
    if (Array.isArray(descGetAdd) && descGetAdd.length > 0) {
        return desc.replace(/\$(\d+)/g, (match, numStr) => {
            const params = descGetAdd[Number(numStr) - 1];
            if (params === undefined) return match;
            if (Array.isArray(params)) {
                const first = params[0];
                const last = params[params.length - 1];
                return first === last ? String(first) : `${first} ~ ${last}`;
            }
            return String(params);
        });
    }
    if (typeof descGet === 'string' && descGet.length > 0) return descGet;
    return desc;
}
