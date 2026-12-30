/** When each salvo leaves. `stretch(n, t)` is what the reload after the n-th one, at t, takes on top of `interval`, in seconds. */
export function salvoTimes(interval, start, window, stretch = null) {
  const times = [];
  for (let t = start; interval > 0 && t <= window; t += interval + (stretch ? stretch(times.length, t) : 0)) times.push(t);
  return times;
}

export function countSalvos(reloadInterval, initialDelay, window, stretch = null) {
  if (reloadInterval <= 0 || window < initialDelay) return 0;
  if (stretch) return salvoTimes(reloadInterval, initialDelay, window, stretch).length;
  return Math.floor((window - initialDelay) / reloadInterval) + 1;
}

/**
 * `coolStart` is the opening cooldown (reload.js openingReload). `readySalvos` are the ones that need no reload: loaded
 * guns and tubes (battleplayerunit.lua setWeapon, `preload_count`) and airstrikes a skill makes ready. They come on
 * top, and the first reload runs beside them.
 */
export function rollUpWeapon(expectedSalvo, reloadInterval, { initialDelay = 0, window = 90, coolStart = 0, stretch = null, readySalvos = 0 } = {}) {
  const salvoCount = readySalvos + countSalvos(reloadInterval, initialDelay + coolStart, window, stretch);
  const total = expectedSalvo * salvoCount;
  const dps = window > 0 ? total / window : 0;
  return { salvoCount, reloadInterval, total, dps };
}
