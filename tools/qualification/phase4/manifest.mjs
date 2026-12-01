import { link, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { sha256 } from './provenance.mjs';
import { aggregate } from './drift.mjs';
import { ROWS } from './timing.mjs';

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
  format: fixed(1),
  classification: fixed('private_same_host_software'),
  qualification: fixed('GAP'),
  instrument: verdict,
  source: hex(40),
  browser: shape({ name: fixed('Chromium', 'Chrome'), version }),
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

function instrumentState(runs) {
  return aggregate(
    runs
      .flatMap((r) => [
        r.social.state,
        ...(r.continuity.violation ? ['FAIL'] : []),
        ...r.anomalies.map(({ verdict }) => verdict),
        r.complete && r.cleanup && r.continuity.complete && r.drift.summary.coveragePercent >= 95
          ? 'PASS'
          : 'GAP',
      ])
      .concat(runs.length === 2 ? 'PASS' : 'GAP'),
  );
}

export function serialize(value) {
  if (
    !manifest(value) ||
    value.instrument !== instrumentState(value.runs) ||
    (value.state === 'sealed') !==
      (value.runs.length === 2 && value.runs.every(({ complete }) => complete)) ||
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
    format: 1,
    classification: 'private_same_host_software',
    qualification: 'GAP',
    instrument: instrumentState(runs),
    ...provenance,
    state: runs.length === 2 && runs.every(({ complete }) => complete) ? 'sealed' : 'aborted',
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
