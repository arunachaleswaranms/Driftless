import { aggregate } from './drift.mjs';
import { collectorInterval, dispositionCutoff, ROWS } from './timing.mjs';

const missNames = [
  'collector_deadline',
  'occupied',
  'calibration',
  'early',
  'late',
  'owner',
  'duplicate_or_slot',
];
const rejectNames = ['busy', 'limited', 'unavailable', 'invalid', 'native_failure'];

export function accounting(slots, window) {
  const entries = Array.from({ length: slots.length }, () => null);
  const sequenceMap = [new Map(), new Map()];
  const rows = ROWS.map((name) => ({
    name,
    scheduled: 0,
    missed: 0,
    attempted: 0,
    handedOff: 0,
    received: 0,
    dispatched: 0,
    quotaDropped: 0,
    aggregateRefused: 0,
    interrupted: 0,
    rejected: 0,
    reasons: Object.fromEntries(rejectNames.map((reason) => [reason, 0])),
    misses: Object.fromEntries(missNames.map((reason) => [reason, 0])),
  }));
  for (const slot of slots) rows[slot.row].scheduled++;

  let sealed;
  const issues = {
    missing: 0,
    duplicate: 0,
    unmatched: 0,
    ambiguous: 0,
    late: 0,
    nativeMismatch: 0,
    wrongOwner: 0,
    overflow: 0,
  };
  const timing = { count: 0, maxJitterMs: 0, firstInvocationMs: null, lastInvocationMs: null };

  function record(slot, result) {
    if (sealed) return;
    if (slots[slot.index] !== slot || entries[slot.index]) {
      issues.duplicate++;
      return;
    }
    const row = rows[slot.row];
    entries[slot.index] = result;
    if (result.miss || result.observation?.miss) {
      const reason = result.miss ?? result.observation.miss;
      if (!missNames.includes(reason)) {
        issues.missing++;
        return;
      }
      if (reason === 'owner') issues.wrongOwner++;
      if (reason === 'duplicate_or_slot') issues.duplicate++;
      row.misses[reason]++;
      row.missed++;
      return;
    }
    const obs = result.observation;
    const bounds = collectorInterval(obs?.at, obs?.at, result.clock);
    if (
      !bounds ||
      bounds.first < slot.due ||
      bounds.last > slot.due + 100 ||
      bounds.first < window.t0 ||
      bounds.last >= window.t1 ||
      obs.family !== row.name.split(':')[1]
    ) {
      issues.missing++;
      return;
    }
    timing.count++;
    timing.maxJitterMs = Math.max(timing.maxJitterMs, result.at - slot.target);
    timing.firstInvocationMs = Math.min(
      timing.firstInvocationMs ?? Infinity,
      bounds.first - window.t0,
    );
    timing.lastInvocationMs = Math.max(timing.lastInvocationMs ?? 0, bounds.last - window.t0);
    row.attempted++;
    if (
      obs.outcome === 'handed_off' &&
      obs.nativeCalls === 1 &&
      Number.isSafeInteger(obs.sequence) &&
      obs.sequence >= 0 &&
      Number.isSafeInteger(obs.bytes) &&
      obs.bytes > 0 &&
      obs.bytes <= 899
    ) {
      const map = sequenceMap[slot.row % 2];
      if (map.has(obs.sequence)) issues.duplicate++;
      else {
        map.set(obs.sequence, { row, outcome: false });
        row.handedOff++;
      }
      return;
    }
    if (
      rejectNames.includes(obs.outcome) &&
      obs.sequence === null &&
      obs.nativeCalls === Number(obs.outcome === 'native_failure')
    ) {
      row.rejected++;
      row.reasons[obs.outcome]++;
    } else issues.nativeMismatch++;
  }

  function seal(observations, { complete, observedAt, overflow = 0 }) {
    if (sealed) return sealed;
    if (!Number.isFinite(observedAt) || observedAt < window.t2 || !complete) issues.missing++;
    issues.overflow = overflow;
    issues.missing += entries.filter((entry) => !entry).length;
    if (observations.length > slots.length) issues.overflow++;
    for (const { receiver, event, bounds, resolvedBounds } of observations.slice(0, slots.length)) {
      const phase = dispositionCutoff(bounds, resolvedBounds, window.t2);
      if (phase === 'after_cutoff') {
        issues.late++;
        continue;
      }
      if (phase === 'ambiguous' || bounds.first < window.t0) {
        issues.ambiguous++;
        continue;
      }
      const handoff = sequenceMap[1 - receiver]?.get(event.sequence);
      if (handoff?.outcome) issues.duplicate++;
      else if (!handoff || !handoff.row.name.endsWith(':' + event.family)) issues.unmatched++;
      else if (
        !['dispatched', 'quota_dropped', 'aggregate_refused', 'interrupted'].includes(
          event.disposition,
        )
      )
        issues.missing++;
      else {
        handoff.outcome = true;
        const { row } = handoff;
        if (event.disposition === 'aggregate_refused') row.aggregateRefused++;
        else {
          row.received++;
          if (event.disposition === 'dispatched') row.dispatched++;
          else if (event.disposition === 'quota_dropped') row.quotaDropped++;
          else row.interrupted++;
        }
      }
    }
    const measurementGap =
      issues.missing ||
      issues.nativeMismatch ||
      issues.unmatched ||
      issues.ambiguous ||
      issues.overflow;
    const verdicts = rows.map((row) => {
      if (
        row.quotaDropped ||
        row.aggregateRefused ||
        row.interrupted ||
        (row.rejected > 18 && window.seconds === 1800)
      )
        return 'FAIL';
      if (
        measurementGap ||
        row.scheduled !== row.missed + row.attempted ||
        row.attempted !== row.handedOff + row.rejected ||
        row.received !== row.dispatched + row.quotaDropped + row.interrupted
      )
        return 'GAP';
      if (
        row.received !== row.handedOff ||
        (window.seconds === 1800 && row.scheduled && row.handedOff < 1782)
      )
        return 'FAIL';
      return 'PASS';
    });
    const state = aggregate([...verdicts, issues.duplicate || issues.wrongOwner ? 'FAIL' : 'PASS']);
    for (const row of rows) {
      Object.freeze(row.reasons);
      Object.freeze(row.misses);
      Object.freeze(row);
    }
    sealed = Object.freeze({
      state,
      rows: Object.freeze(rows),
      rowStates: Object.freeze(verdicts),
      issues: Object.freeze(issues),
      timing: Object.freeze(timing),
    });
    entries.length = 0;
    for (const map of sequenceMap) map.clear();
    return sealed;
  }

  return { record, seal };
}
