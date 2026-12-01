import { link, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { sha256 } from './provenance.mjs';
import { aggregate, driftGates } from './drift.mjs';
import { CADENCE, DRAIN, ROWS, WARMUP } from './timing.mjs';
import { RETRIEVAL_BUDGET_MS } from './seal.mjs';
import { thresholds } from '../phase3/metrics.mjs';

const count = (value) => Number.isSafeInteger(value) && value >= 0;
const number = (value) => Number.isFinite(value) && value >= 0;
const signed = (value) => Number.isFinite(value);
const nullable = (check) => (value) => value === null || check(value);
const boolean = (value) => typeof value === 'boolean';
const fixed =
  (...choices) =>
  (value) =>
    choices.includes(value);
const version = (value) => typeof value === 'string' && /^\d+(\.\d+){1,3}$/.test(value);
const hex = (length) => (value) =>
  typeof value === 'string' && value.length === length && /^[0-9a-f]+$/.test(value);
const verdict = fixed('PASS', 'FAIL', 'GAP');
const array =
  (item, maximum, exact = false) =>
  (value) =>
    Array.isArray(value) &&
    value.length <= maximum &&
    (!exact || value.length === maximum) &&
    value.every(item);
const shape = (fields) => (value) =>
  Boolean(
    value &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === Object.keys(fields).length &&
    Object.entries(fields).every(([key, check]) => {
      const entry = Object.getOwnPropertyDescriptor(value, key);
      return entry?.enumerable && Object.hasOwn(entry, 'value') && check(entry.value);
    }),
  );

const stats = shape({
  scheduled: count,
  missed: count,
  attempted: count,
  handedOff: count,
  received: count,
  dispatched: count,
  quotaDropped: count,
  aggregateRefused: count,
  interrupted: count,
  rejected: count,
  reasons: shape({
    busy: count,
    limited: count,
    unavailable: count,
    invalid: count,
    native_failure: count,
  }),
  misses: shape({
    collector_deadline: count,
    occupied: count,
    calibration: count,
    early: count,
    late: count,
    owner: count,
    duplicate_or_slot: count,
  }),
  name: fixed(...ROWS),
});
const faults = fixed(
  'owner',
  'binary',
  'revision',
  'guest_authority',
  'playback_command',
  'unexplained_send',
  'unexpected_context',
  'unattributed_receive',
  'aggregate_refused',
  'invalid_receive',
  'duplicate_receive',
  'peer_interruption',
);
const run = shape({
  profile: fixed('loaded', 'unloaded'),
  complete: boolean,
  requestedMs: count,
  completedMs: count,
  drainMs: fixed(5000),
  cutoffMs: count,
  warmupMs: number,
  matchKey: hex(64),
  retrievalMs: number,
  elapsedMs: number,
  cleanup: boolean,
  drift: shape({
    invalidSlots: count,
    unaccountedSlots: count,
    summary: shape({
      state: verdict,
      durationMs: number,
      expectedSamples: count,
      validSamples: count,
      rejectedSamples: count,
      excludedSamples: fixed(0),
      missingSlots: count,
      coveragePercent: number,
      p50Ms: nullable(number),
      p95Ms: nullable(number),
      p99Ms: nullable(number),
      maximumMs: nullable(number),
      over250: count,
      over500: count,
      over750: count,
      maximumConsecutiveOver500: count,
      exclusions: array(() => false, 0),
      checks: shape({
        duration: boolean,
        coverage: boolean,
        p95: boolean,
        p99: boolean,
        maximum: boolean,
        consecutive: boolean,
      }),
    }),
  }),
  social: shape({
    state: verdict,
    rows: array(stats, 4, true),
    rowStates: array(verdict, 4, true),
    issues: shape({
      missing: count,
      duplicate: count,
      unmatched: count,
      ambiguous: count,
      late: count,
      nativeMismatch: count,
      wrongOwner: count,
      overflow: count,
    }),
    timing: shape({
      count,
      maxJitterMs: signed,
      firstInvocationMs: nullable(number),
      lastInvocationMs: nullable(number),
    }),
  }),
  continuity: shape({ complete: boolean, violation: boolean, gaps: count, events: count }),
  clockMetrics: shape({ valid: count, rejected: count, maxRttMs: number, maxAgeMs: number }),
  native: array(nullable(shape({ peak: count, reads: count, over32KiB: count })), 2, true),
  anomalies: array(shape({ kind: faults, verdict: fixed('FAIL', 'GAP') }), 128),
});
const manifest = shape({
  format: fixed(2),
  classification: fixed('private_same_host_software'),
  qualification: fixed('GAP'),
  instrument: verdict,
  source: hex(40),
  browser: shape({ name: fixed('Chromium', 'Chrome'), version }),
  acquisition: fixed('launched', 'external_cdp'),
  platform: fixed('darwin', 'linux', 'win32'),
  hashes: shape({
    html: hex(64),
    executedBundle: hex(64),
    servedWorker: hex(64),
    webDistribution: hex(64),
    signalingDistribution: hex(64),
    toolSources: hex(64),
    observer: hex(64),
  }),
  fixture: shape({ sha256: hex(64), bytes: fixed(11976311), seconds: fixed(2100) }),
  state: fixed('sealed', 'aborted'),
  runs: array(run, 2),
});

export function rehearsalKey({ source, browser, acquisition, platform, hashes, fixture }) {
  const fields = (object) => Object.entries(object).sort(([a], [b]) => a.localeCompare(b));
  return sha256(
    JSON.stringify([
      source,
      fields(browser),
      acquisition,
      platform,
      fields(hashes),
      fields(fixture),
    ]),
  );
}

const sum = (object) => Object.values(object).reduce((total, value) => total + value, 0);

function privateRun(r, comparison) {
  const seconds = r.requestedMs / CADENCE;
  const loaded = r.profile === 'loaded';
  const { summary, invalidSlots, unaccountedSlots } = r.drift;
  const { issues, rows, timing } = r.social;
  const accounted =
    summary.expectedSamples === seconds &&
    summary.durationMs === r.requestedMs &&
    summary.validSamples + summary.rejectedSamples <= seconds &&
    summary.missingSlots === seconds - summary.validSamples &&
    summary.coveragePercent === (summary.validSamples / seconds) * 100 &&
    summary.over750 <= summary.over500 &&
    summary.over500 <= summary.over250 &&
    summary.over250 <= summary.validSamples &&
    summary.maximumConsecutiveOver500 <= summary.over500 &&
    (!summary.validSamples ||
      (summary.p50Ms <= summary.p95Ms &&
        summary.p95Ms <= summary.p99Ms &&
        summary.p99Ms <= summary.maximumMs)) &&
    summary.checks.duration === r.requestedMs >= thresholds.durationMs &&
    summary.checks.coverage === summary.coveragePercent >= thresholds.coveragePercent &&
    summary.checks.p95 === (summary.p95Ms !== null && summary.p95Ms <= thresholds.p95Ms) &&
    summary.checks.p99 === (summary.p99Ms !== null && summary.p99Ms <= thresholds.p99Ms) &&
    summary.checks.maximum ===
      (summary.maximumMs !== null && summary.maximumMs <= thresholds.maximumMs) &&
    summary.checks.consecutive ===
      summary.maximumConsecutiveOver500 <= thresholds.consecutiveOver500 &&
    ['p50Ms', 'p95Ms', 'p99Ms', 'maximumMs'].every(
      (name) => (summary[name] !== null) === Boolean(summary.validSamples),
    );
  const { duration, ...quality } = driftGates(r, comparison).checks;
  const windowComplete =
    Number.isInteger(seconds) &&
    seconds >= 1 &&
    seconds <= 120 &&
    r.complete &&
    r.completedMs === r.requestedMs &&
    r.warmupMs >= WARMUP &&
    r.warmupMs < WARMUP + CADENCE &&
    r.cutoffMs === r.requestedMs + DRAIN &&
    r.retrievalMs <= RETRIEVAL_BUDGET_MS &&
    Math.abs(r.elapsedMs - (r.cutoffMs + r.retrievalMs)) < 0.001;
  return aggregate([
    ...Object.values(quality),
    ...r.anomalies.map((event) => event.verdict),
    r.cleanup &&
    windowComplete &&
    accounted &&
    !invalidSlots &&
    !unaccountedSlots &&
    r.clockMetrics.valid >= 2 &&
    r.clockMetrics.maxRttMs <= 40 &&
    r.clockMetrics.maxAgeMs <= 10000 &&
    r.continuity.complete &&
    !r.continuity.gaps
      ? 'PASS'
      : 'GAP',
    issues.duplicate || issues.wrongOwner ? 'FAIL' : sum(issues) ? 'GAP' : 'PASS',
    timing.count === rows.reduce((total, row) => total + row.attempted, 0) ? 'PASS' : 'GAP',
    ...rows.map((row, i) => {
      if (row.quotaDropped || row.aggregateRefused || row.interrupted) return 'FAIL';
      if (
        row.name !== ROWS[i] ||
        row.scheduled !== (loaded ? seconds : 0) ||
        row.scheduled !== row.missed + row.attempted ||
        row.attempted !== row.rejected + row.handedOff ||
        sum(row.reasons) !== row.rejected ||
        sum(row.misses) !== row.missed
      )
        return 'GAP';
      if (sum(issues)) return 'GAP';
      const floor = seconds === 60 ? 59 : seconds;
      return row.received === row.handedOff &&
        row.dispatched === row.received &&
        (!loaded || row.handedOff >= floor)
        ? 'PASS'
        : 'FAIL';
    }),
  ]);
}

function matchedRuns(provenance, runs) {
  const [unloaded, loaded] = runs;
  const key = rehearsalKey(provenance);
  return (
    unloaded?.profile === 'unloaded' &&
    loaded?.profile === 'loaded' &&
    unloaded.requestedMs === loaded.requestedMs &&
    runs.every((r) => r.matchKey === key)
  );
}

function instrumentState(provenance, runs) {
  const [unloaded, loaded] = runs;
  const matched = matchedRuns(provenance, runs);
  return aggregate([
    matched ? 'PASS' : 'GAP',
    ...runs.map((r) => privateRun(r, r === loaded && matched ? unloaded : undefined)),
  ]);
}

export function serialize(value) {
  if (
    !manifest(value) ||
    value.instrument !== instrumentState(value, value.runs) ||
    (value.state === 'sealed') !==
      (matchedRuns(value, value.runs) && value.runs.every(({ complete }) => complete)) ||
    value.runs.some(
      (r, index) =>
        r.profile !== (index === 0 ? 'unloaded' : 'loaded') ||
        r.social.rows.some((row, i) => row.name !== ROWS[i]),
    )
  )
    throw new Error('Invalid qualification manifest.');
  return JSON.stringify(value, null, 2) + '\n';
}

export function makeManifest(provenance, runs) {
  return {
    ...provenance,
    format: 2,
    classification: 'private_same_host_software',
    qualification: 'GAP',
    instrument: instrumentState(provenance, runs),
    state:
      matchedRuns(provenance, runs) && runs.every(({ complete }) => complete)
        ? 'sealed'
        : 'aborted',
    runs,
  };
}

export async function writeManifest(path, value, repository, writeStage = writeFile) {
  const data = serialize(value);
  const output = join(await realpath(dirname(resolve(path))), basename(path));
  const root = await realpath(repository);
  if (output === root || output.startsWith(root + sep))
    throw new Error('Qualification output must be outside the repository.');
  // Final hard link is atomic and exclusive. The staged file is private.
  const directory = await mkdtemp(join(dirname(output), '.driftless-'));
  try {
    const staged = join(directory, basename(output));
    await writeStage(staged, data, { mode: 0o600, flag: 'wx' });
    await link(staged, output);
  } catch {
    throw new Error('Qualification output could not be finalized.');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  return { bytes: Buffer.byteLength(data), sha256: sha256(data) };
}
