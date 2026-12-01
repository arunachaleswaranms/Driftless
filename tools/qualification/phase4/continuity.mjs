export const POLL_PERIOD = 1000;

export function eventStatus(bounds, start, cutoff) {
  if (!bounds) return 'GAP';
  if (bounds.last < start || bounds.first > cutoff) return 'outside';
  return bounds.first < start || bounds.last > cutoff ? 'GAP' : 'inside';
}

export function mediaStatus(event, bounds, window, side) {
  if (event.uncertain) return 'GAP';
  if (event.kind === 'ratechange' && (side === 1 || event.rate === 1)) return 'outside';
  const status = eventStatus(bounds, window.t0, window.t2);
  if (event.kind === 'heartbeat_gap' && status !== 'outside') return 'GAP';
  return status === 'inside' ? 'FAIL' : status;
}

export function continuityComplete(
  { finished, lastRead, lastPaired, initial, gaps, overflow },
  window,
) {
  return Boolean(
    finished &&
    lastRead.every((bounds) => bounds && bounds.last >= window.t2 - 2 * POLL_PERIOD) &&
    initial &&
    lastPaired >= window.t1 - POLL_PERIOD &&
    !gaps &&
    !overflow,
  );
}
