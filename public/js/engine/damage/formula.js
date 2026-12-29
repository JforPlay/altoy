/**
 * Port of battleformulas.lua CreateContextCalculateDamage (:121 base, :156 final), with the RNG terms (hit,
 * crit, variance) collapsed to expected values.
 */
import {
  DFT_CRIT_RATE, DFT_CRIT_EFFECT, AIR_MIT_CONST, LVL_ADV_CAP, LVL_ADV_FACTOR,
  RANDOM_DAMAGE_EV, HIT_FLOOR, HIT_DENOM_PAD, CRIT_DENOM_PAD,
  LUCK_HIT_FACTOR, LUCK_CRIT_FACTOR, PERCENT, RATIO_PERCENT,
} from './constants.js';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export function computeAccuracy(attacker, target, critBonus = 0) {
  const lvlDiff = attacker.level - target.level;
  const atkRating = Math.max(attacker.accuracy, 0);
  const luckDelta = attacker.luck - (target.luck ?? 0) + lvlDiff;
  return {
    lvlDiff,
    levelAdv: 1 + clamp(lvlDiff, -LVL_ADV_CAP, LVL_ADV_CAP) * LVL_ADV_FACTOR,
    hitRate: clamp(
      HIT_FLOOR + atkRating / (atkRating + target.evasion + HIT_DENOM_PAD) + luckDelta * LUCK_HIT_FACTOR,
      HIT_FLOOR, 1,
    ),
    critRate: clamp(
      DFT_CRIT_RATE + atkRating / (atkRating + target.evasion + CRIT_DENOM_PAD) + luckDelta * LUCK_CRIT_FACTOR
        + critBonus,
      0, 1,
    ),
  };
}

/**
 * `expectedHit` is the EV of ONE landed hit, crit included, BEFORE hitRate is applied (salvo.js applies
 * hitRate × bulletsPerSalvo).
 */
export function computeHitDamage(attacker, weapon, target) {
  const potential = weapon.potential ?? 1;
  const correctedDmg = weapon.damage * potential * weapon.corrected * PERCENT;
  const statScale = 1 + weapon.stat * weapon.ratio * RATIO_PERCENT;
  const base = statScale * correctedDmg + RANDOM_DAMAGE_EV;

  // battleformulas.lua:124-128: each attribute's term is 1 + the target's injureRatioBy<attr> + the
  // attacker's damageRatioBy<attr>, and the air branch multiplies that by the AA mitigation.
  const attrRatio = weapon.attrDamageRatio ?? 0;
  let airMitigation = 1;
  let typeMod = 1 + attrRatio;
  if (weapon.attackAttribute === 'air') {
    // 항공 저항 관통 rides the SAME min() as the mitigation, not a separate factor: min(150/(AA+150) +
    // airResistPierce, 1). Who gets a pierce is the caller's call.
    airMitigation = Math.min(
      AIR_MIT_CONST / (target.antiAir + AIR_MIT_CONST) + (weapon.airResistPierce ?? 0), 1,
    );
    typeMod = airMitigation * (1 + attrRatio);
  }

  const armorMod = weapon.damageType[target.armorType - 1] ?? 1;

  const armorEnhance = weapon.armorDamageRatio?.[target.armorType] ?? 0;

  let tagMod = 1;
  const tagRatios = weapon.tagDamageRatio;
  if (tagRatios && target.tags) {
    for (const tag of target.tags) {
      const n = tagRatios[tag];
      if (n) tagMod *= 1 + n;
    }
  }

  const ammoMod = 1 + (weapon.ammoDamageRatio ?? 0) - (target.ammoReduce ?? 0);

  const { levelAdv, hitRate, critRate } = computeAccuracy(attacker, target, weapon.critRate);
  const critMult = Math.max(1, DFT_CRIT_EFFECT + (weapon.critDamage ?? 0));
  const critEV = 1 + critRate * (critMult - 1);

  const armorReduce = target.armorReduce ?? 0;
  const injureRatio = target.injureRatio ?? 0;

  // damageRatioBullet: a flat multiply on the finished product (battleformulas.lua:156), for every attribute
  // alike.
  const damageRatio = weapon.damageRatio ?? 0;

  // Factors in the Lua's own order (battleformulas.lua:156): 속성 → 감쇠 → 대갑 효율
  // → 대갑 타상 → 치명 → 일반 타상 → 특수 종류 → 받는 피해 → 탄약 종류 → 등급 압제.
  const expectedHit =
    base * typeMod * (1 - armorReduce) * armorMod * (1 + armorEnhance) * critEV
    * (1 + damageRatio) * tagMod * (1 + injureRatio) * ammoMod * levelAdv;

  return { base, armorMod, airMitigation, levelAdv, hitRate, critRate, critMult, expectedHit };
}
