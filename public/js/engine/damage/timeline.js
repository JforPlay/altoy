export function countSalvos(reloadInterval, initialDelay, window) {
  if (reloadInterval <= 0 || window < initialDelay) return 0;
  return Math.floor((window - initialDelay) / reloadInterval) + 1;
}

/**
 * `coolStart` is the opening cooldown: the RAW reload, with no salvo-firing time (battleweaponunit.lua
 * InitialCD). `preloadShare` is the mounts that skip it: battleplayerunit.lua setWeapon flags the first
 * `preload_count[slot]` of `base_list[slot]`. Returns the two groups' MEAN, so it can be fractional.
 */
export function countSalvosWithPreload(reloadInterval, initialDelay, coolStart, window, preloadShare = 0) {
  const ready = countSalvos(reloadInterval, initialDelay, window);
  if (!(coolStart > 0) || preloadShare >= 1) return ready;
  const late = countSalvos(reloadInterval, initialDelay + coolStart, window);
  return preloadShare > 0 ? preloadShare * ready + (1 - preloadShare) * late : late;
}

export function rollUpWeapon(expectedSalvo, reloadInterval, { initialDelay = 0, window = 90, coolStart = 0, preloadShare = 0 } = {}) {
  const salvoCount = countSalvosWithPreload(reloadInterval, initialDelay, coolStart, window, preloadShare);
  const total = expectedSalvo * salvoCount;
  const dps = window > 0 ? total / window : 0;
  return { salvoCount, reloadInterval, total, dps };
}
