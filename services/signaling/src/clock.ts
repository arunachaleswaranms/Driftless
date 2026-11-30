import { performance } from 'node:perf_hooks';

/** Unix timestamps anchored once; wall-clock adjustments do not change leases. */
export function createServiceClock(
  wallClock: () => number = Date.now,
  monotonicClock: () => number = () => performance.now(),
): () => number {
  const startedAt = wallClock();
  const startedMonotonic = monotonicClock();
  return () => startedAt + Math.floor(monotonicClock() - startedMonotonic);
}
