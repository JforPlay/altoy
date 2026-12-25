/**
 * Hand-entered from the user's stat sheets, and it CANNOT be derived: Operation Siren scales Arbiters at
 * runtime (world_enhancement + zone threat, in the C# layer), so raw config reads hp=240 for Hermit IX. 레벨
 * 125 is an assumption, not in the sheets.
 * armorType: 1=Light, 2=Medium, 3=Heavy. `shipType` / `nationality` come from the Arbiters' own enemy records
 * (99 = 세이렌).
 */
export const ARMOR_PRESETS = {
  light: {
    name: 'Temperance XIV', shipClass: 'CL', shipType: 2, nationality: 99,
    armorType: 1, luck: 45, level: 125,
    antiAir: { base: 481, noAdapt: 626, full: 337 },
    difficulty: {
      hard: { evasion: 94, hp: { base: 1420678, noAdapt: 1846881, full: 994475 } },
      normal: { evasion: 89, hp: { base: 1205801, noAdapt: 1567541, full: 844061 } },
    },
  },
  medium: {
    name: 'Strength VIII', shipClass: 'CA', shipType: 3, nationality: 99,
    armorType: 2, luck: 45, level: 125,
    antiAir: { base: 348, noAdapt: 452, full: 243 },
    difficulty: {
      hard: { evasion: 89, hp: { base: 1839688, noAdapt: 2391595, full: 1287782 } },
      normal: { evasion: 84, hp: { base: 1411293, noAdapt: 1834681, full: 987905 } },
    },
  },
  heavy: {
    name: 'The Hermit IX', shipClass: 'BB', shipType: 5, nationality: 99,
    armorType: 3, luck: 45, level: 125,
    antiAir: { base: 385, noAdapt: 501, full: 270 },
    difficulty: {
      hard: { evasion: 74, hp: { base: 1915376, noAdapt: 2489989, full: 1340763 } },
      normal: { evasion: 69, hp: { base: 1459361, noAdapt: 1897169, full: 1021553 } },
    },
  },
};

export function unitTags(shipType, nationality, tagList = []) {
  const tags = [];
  if (shipType) tags.push(`T_${shipType}`);
  if (nationality) tags.push(`N_${nationality}`);
  return tags.concat(tagList);
}

export const DEFAULT_ADAPT = 'base';
export const DEFAULT_DIFFICULTY = 'hard';
export const DEFAULT_ARMOR_REDUCE = 0;

export function makeTarget(presetKey, overrides = {}) {
  const preset = ARMOR_PRESETS[presetKey];
  if (!preset) throw new Error(`Unknown armor preset: ${presetKey}`);
  const adaptKey = overrides.adapt || DEFAULT_ADAPT;
  const difficulty = overrides.difficulty || DEFAULT_DIFFICULTY;
  const diff = preset.difficulty[difficulty];
  if (!diff) throw new Error(`Unknown difficulty: ${difficulty}`);
  const hp = diff.hp[adaptKey];
  const antiAir = preset.antiAir[adaptKey];
  if (hp == null || antiAir == null) throw new Error(`Unknown adapt tier: ${adaptKey}`);
  return {
    presetKey,
    name: preset.name,
    armorType: preset.armorType,
    evasion: overrides.evasion ?? diff.evasion,
    antiAir: overrides.antiAir ?? antiAir,
    level: overrides.level ?? preset.level,
    luck: overrides.luck ?? preset.luck,
    hp: overrides.hp ?? hp,
    armorReduce: overrides.armorReduce ?? DEFAULT_ARMOR_REDUCE,
    injureRatio: overrides.injureRatio ?? 0,
    ammoReduce: overrides.ammoReduce ?? 0,
    tags: unitTags(preset.shipType, preset.nationality),
    adapt: adaptKey,
    difficulty,
  };
}

/**
 * Unknown/null tier → highest tier. injureRatio is the boss's OWN always-on 받는 피해 skill, baked in by WSL
 * meta_boss_process.py from its buff_list; unmodeledBuffs counts its phase/stack/timer buffs, which the panel
 * must disclose.
 */
export function makeMetaTarget(boss, tier, overrides = {}) {
  if (!boss || !Array.isArray(boss.tiers) || boss.tiers.length === 0) {
    throw new Error(`makeMetaTarget: boss ${boss && boss.id} has no tiers`);
  }
  const rec = boss.tiers.find((t) => t.tier === tier) || boss.tiers[boss.tiers.length - 1];
  return {
    bossId: boss.id,
    tier: rec.tier,
    name: boss.name,
    armorType: rec.armorType,
    evasion: overrides.evasion ?? rec.evasion,
    antiAir: overrides.antiAir ?? rec.antiAir,
    level: overrides.level ?? (rec.level > 0 ? rec.level : 125),
    luck: overrides.luck ?? rec.luck,
    hp: overrides.hp ?? rec.hp,
    armorReduce: overrides.armorReduce ?? DEFAULT_ARMOR_REDUCE,
    injureRatio: overrides.injureRatio ?? rec.injureRatio ?? 0,
    ammoReduce: overrides.ammoReduce ?? 0,
    tags: unitTags(boss.type, boss.nationality),
    adapt: null,
    unmodeledBuffs: rec.unmodeledBuffs ?? 0,
  };
}
