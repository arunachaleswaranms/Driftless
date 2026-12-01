import { performance } from 'node:perf_hooks';

export const DURATION = 1_800_000;
export const CADENCE = 1000;
export const WARMUP = 10_000;
export const DRAIN = 5000;
export const CLOCK_RTT = 40;
export const CLOCK_AGE = 10_000;
export const HEADROOM = 10;
export const DISPATCH_TARGET = 35;
export const EXPIRY = 100;
export const ROWS = Object.freeze(['host:CHAT', 'guest:CHAT', 'host:REACTION', 'guest:REACTION']);
export const OFFSETS = Object.freeze([100, 350, 600, 850]);
export const REACTIONS = Object.freeze(['thumbs_up', 'heart', 'laugh', 'surprise']);

export function timeline(pairedAt, seconds = DURATION / CADENCE) {
  if (
    !Number.isFinite(pairedAt) ||
    pairedAt < 0 ||
    !Number.isInteger(seconds) ||
    seconds < 1 ||
    seconds > DURATION / CADENCE
  )
    throw new Error('Invalid qualification timeline.');
  const t0 = Math.ceil((pairedAt + WARMUP) / CADENCE) * CADENCE;
  const t1 = t0 + seconds * CADENCE;
  return Object.freeze({ t0, t1, t2: t1 + DRAIN, seconds });
}

export function schedule({ t0, seconds }) {
  return Array.from({ length: seconds * ROWS.length }, (_, index) => {
    const row = index % ROWS.length;
    const cycle = Math.floor(index / ROWS.length);
    return Object.freeze({
      index,
      row,
      cycle,
      due: t0 + cycle * CADENCE + OFFSETS[row],
      target: t0 + cycle * CADENCE + OFFSETS[row] + DISPATCH_TARGET,
    });
  });
}

export function bracket(a, b, p, previous) {
  if (![a, b, p].every(Number.isFinite) || a < 0 || p < 0 || b < a || b - a > CLOCK_RTT)
    return null;
  const low = p - b;
  const high = p - a;
  if (
    previous &&
    (a < previous.b ||
      p < previous.p ||
      low - HEADROOM > previous.high + HEADROOM ||
      high + HEADROOM < previous.low - HEADROOM)
  )
    return null;
  return Object.freeze({ a, b, p, low, high });
}

export function current(clock, now) {
  return Boolean(clock && Number.isFinite(now) && now >= clock.b && now <= clock.a + CLOCK_AGE);
}

export function pageInterval(due, clock) {
  if (!clock || !Number.isFinite(due)) return null;
  const lower = due + clock.high + HEADROOM;
  const upper = Math.min(
    due + EXPIRY + clock.low - HEADROOM,
    clock.a + CLOCK_AGE + clock.low - HEADROOM,
  );
  return [lower, upper].every(Number.isFinite) && lower <= upper ? { lower, upper } : null;
}

export function collectorInterval(firstPageMs, lastPageMs, clock) {
  if (!clock || ![firstPageMs, lastPageMs].every(Number.isFinite) || lastPageMs < firstPageMs)
    return null;
  const first = firstPageMs - clock.high - HEADROOM;
  const last = lastPageMs - clock.low + HEADROOM;
  if (first < clock.a || last > clock.a + CLOCK_AGE) return null;
  return { first, last };
}

export function cutoff(bounds, t2) {
  if (!bounds) return 'ambiguous';
  if (bounds.last <= t2) return 'before_cutoff';
  if (bounds.first > t2) return 'after_cutoff';
  return 'ambiguous';
}

export function dispositionCutoff(arrivalAndResolution, resolution, t2) {
  if (cutoff(resolution, t2) === 'after_cutoff') return 'after_cutoff';
  return cutoff(arrivalAndResolution, t2);
}

/** Use the same collector clock as the historical Phase 3 reader. */
export async function waitUntil(target, signal) {
  while (!signal?.aborted && performance.now() < target) {
    const delay = Math.max(1, Math.ceil(target - performance.now()));
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, delay);
      signal?.addEventListener('abort', done, { once: true });
    });
  }
}

/** A late response owns its direction until settlement. There is no send queue. */
export function dispatcher({ window, evaluate, readClock, record, now = () => performance.now() }) {
  const occupied = [false, false];
  let next = 0;
  let stopped = false;
  return {
    offer(slot) {
      if (stopped || slot.index !== next) throw new Error('Unordered or closed workload.');
      next++;
      const at = now();
      const side = slot.row % 2;
      const clock = readClock(side);
      if (at < slot.target || at > slot.due + EXPIRY || at >= window.t1)
        return record(slot, { miss: 'collector_deadline' });
      if (occupied[side]) return record(slot, { miss: 'occupied' });
      if (!current(clock, at) || !pageInterval(slot.due, clock))
        return record(slot, { miss: 'calibration' });
      occupied[side] = true;
      const result = async () => {
        try {
          const observation = await evaluate(side, slot.index, clock);
          if (!stopped) record(slot, { at, clock, observation });
        } catch {
          if (!stopped) record(slot, { at, gap: 'evaluation_unresolved' });
        } finally {
          occupied[side] = false;
        }
      };
      void result();
    },
    stop() {
      stopped = true;
      return occupied.filter(Boolean).length;
    },
  };
}
