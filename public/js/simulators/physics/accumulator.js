import { VIEW_FPS } from './constants.js';

const TICK_MS = 1000 / VIEW_FPS;

/**
 * Excess whole ticks are discarded, so a long stall (backgrounded tab, GC pause) causes no catch-up burst.
 * `remainder` is in ms.
 */
export function drainAccumulator(accumulatedMs, maxTicks = 4) {
  // A negative or NaN accumulator would poison the carried remainder permanently.
  if (!(accumulatedMs > 0)) return { ticks: 0, remainder: 0 };
  const rawTicks = Math.floor(accumulatedMs / TICK_MS);
  const ticks = Math.min(Math.max(rawTicks, 0), maxTicks);
  const remainder = accumulatedMs - rawTicks * TICK_MS;
  return { ticks, remainder };
}
