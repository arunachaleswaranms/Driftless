import { performance } from 'node:perf_hooks';
import { read } from '../phase3/sampler.mjs';
import { measure, summarize, thresholds } from '../phase3/metrics.mjs';

export async function samplePair(host, guest) {
  const h = await read(host);
  const g = await read(guest);
  return { atMs: performance.now(), host: h, guest: g, ...measure(h, g) };
}

export function scoreSamples(records, window) {
  // The outer validator never drops a record to improve the historical score.
  const observed = new Set();
  let invalidSlots = 0;
  for (const { index, sample } of records) {
    if (!Number.isInteger(index) || index < 0 || index >= window.seconds) {
      invalidSlots++;
      continue;
    }
    if (observed.has(index) || (sample && Math.floor((sample.atMs - window.t0) / 1000) !== index))
      invalidSlots++;
    observed.add(index);
  }
  return {
    invalidSlots,
    unaccountedSlots: window.seconds - observed.size,
    summary: summarize(
      records.flatMap(({ sample }) => (sample ? [sample] : [])),
      {
        startMs: window.t0,
        endMs: window.t1,
      },
    ),
  };
}

export function aggregate(states) {
  return states.includes('FAIL') ? 'FAIL' : states.includes('GAP') ? 'GAP' : 'PASS';
}

export function driftGates(run, comparison) {
  const summary = run?.drift?.summary;
  const evidence = run?.drift && !run.drift.invalidSlots && !run.drift.unaccountedSlots;
  const checks = Object.fromEntries(
    Object.keys(thresholds)
      .filter((key) => ['coveragePercent', 'p95Ms', 'p99Ms', 'maximumMs'].includes(key))
      .map((key) => [
        key,
        summary?.validSamples && Number.isFinite(summary[key])
          ? (
              key === 'coveragePercent'
                ? summary[key] >= thresholds[key]
                : summary[key] <= thresholds[key]
            )
            ? 'PASS'
            : 'FAIL'
          : 'GAP',
      ]),
  );
  checks.duration =
    run?.completedMs >= thresholds.durationMs ? 'PASS' : run?.complete ? 'FAIL' : 'GAP';
  checks.consecutive = summary?.validSamples
    ? summary.maximumConsecutiveOver500 <= thresholds.consecutiveOver500
      ? 'PASS'
      : 'FAIL'
    : 'GAP';
  checks.slots = evidence ? 'PASS' : 'GAP';
  checks.continuity = run?.continuity?.violation
    ? 'FAIL'
    : run?.continuity?.complete
      ? 'PASS'
      : 'GAP';
  if (comparison !== undefined) {
    const matched =
      run?.profile === 'loaded' &&
      comparison?.profile === 'unloaded' &&
      run.matchKey &&
      run.matchKey === comparison.matchKey &&
      run.complete &&
      comparison.complete;
    for (const [key, limit] of [
      ['p95Ms', 50],
      ['p99Ms', 100],
    ]) {
      const delta =
        matched &&
        Number.isFinite(summary?.[key]) &&
        Number.isFinite(comparison.drift?.summary[key])
          ? summary[key] - comparison.drift.summary[key]
          : null;
      checks[`delta_${key}`] = delta === null ? 'GAP' : delta <= limit ? 'PASS' : 'FAIL';
    }
  }
  return { checks, state: aggregate(Object.values(checks)) };
}
