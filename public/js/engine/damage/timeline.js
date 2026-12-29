/** When each salvo leaves. `stretch(n)` is what the reload after the n-th one takes on top of `interval`, in seconds. */
export function salvoTimes(interval, start, window, stretch = null) {
  const times = [];
  for (let t = start; interval > 0 && t <= window; t += interval + (stretch ? stretch(times.length) : 0)) times.push(t);
  return times;
}

export function countSalvos(reloadInterval, initialDelay, window, stretch = null) {
  if (reloadInterval <= 0 || window < initialDelay) return 0;
  if (stretch) return salvoTimes(reloadInterval, initialDelay, window, stretch).length;
  return Math.floor((window - initialDelay) / reloadInterval) + 1;
}

/**
 * `coolStart` is the opening cooldown (reload.js openingReload). `preloadShare` is the mounts that skip it:
 * battleplayerunit.lua setWeapon flags the first `preload_count[slot]` of `base_list[slot]`. Returns the two
 * groups' MEAN, so it can be fractional.
 */
export function countSalvosWithPreload(reloadInterval, initialDelay, coolStart, window, preloadShare = 0, stretch = null) {
  const ready = countSalvos(reloadInterval, initialDelay, window, stretch);
  if (!(coolStart > 0) || preloadShare >= 1) return ready;
  const late = countSalvos(reloadInterval, initialDelay + coolStart, window, stretch);
  return preloadShare > 0 ? preloadShare * ready + (1 - preloadShare) * late : late;
}

/** `readySalvos`: airstrikes a skill makes ready at the start. They come on top, and the first reload runs on. */
export function rollUpWeapon(expectedSalvo, reloadInterval, { initialDelay = 0, window = 90, coolStart = 0, preloadShare = 0, stretch = null, readySalvos = 0 } = {}) {
  const salvoCount = readySalvos + countSalvosWithPreload(reloadInterval, initialDelay, coolStart, window, preloadShare, stretch);
  const total = expectedSalvo * salvoCount;
  const dps = window > 0 ? total / window : 0;
  return { salvoCount, reloadInterval, total, dps };
}
