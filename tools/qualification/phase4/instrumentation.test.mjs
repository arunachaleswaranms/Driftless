import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { accounting } from './accounting.mjs';
import { continuityComplete, eventStatus, mediaStatus } from './continuity.mjs';
import { retrieveSeal } from './seal.mjs';
import { driftGates, samplePair, scoreSamples } from './drift.mjs';
import { makeManifest, rehearsalKey, serialize, writeManifest } from './manifest.mjs';
import { boundedEvaluation, verifyCurrentPair } from './collector.mjs';
import { readiness } from './readiness.mjs';
import {
  bracket,
  collectorInterval,
  current,
  cutoff,
  dispositionCutoff,
  dispatcher,
  pageInterval,
  REACTIONS,
  ROWS,
  schedule,
  timeline,
} from './timing.mjs';
import { measure, summarize } from '../phase3/metrics.mjs';

test('workload has four independent rows, 7,200 unique slots and the frozen first and last offsets', () => {
  const window = timeline(8251.4);
  assert.deepEqual(window, { t0: 19000, t1: 1819000, t2: 1824000, seconds: 1800 });
  const slots = schedule(window);
  assert.equal(slots.length, 7200);
  assert.equal(new Set(slots.map(({ due }) => due)).size, 7200);
  for (const [row, offset] of [100, 350, 600, 850].entries()) {
    const family = slots.filter((slot) => slot.row === row);
    assert.equal(family.length, 1800);
    assert.equal(family.at(0).due, window.t0 + offset);
    assert.equal(family.at(-1).due, window.t1 - 1000 + offset);
    assert.ok(family.every((slot) => slot.target === slot.due + 35 && slot.due < window.t1));
  }
  assert.equal(timeline(9000).t0, 19000);
  assert.deepEqual(REACTIONS, ['thumbs_up', 'heart', 'laugh', 'surprise']);
  for (const invalid of [0, 1.5, NaN, 1801]) assert.throws(() => timeline(0, invalid), /timeline/);
});

test('clock accepts zero, 39 and 40 ms and preserves signed offsets', () => {
  assert.deepEqual(bracket(100.5, 100.5, 42.25), {
    a: 100.5,
    b: 100.5,
    p: 42.25,
    low: -58.25,
    high: -58.25,
  });
  assert.deepEqual(bracket(19, 58, 1000), { a: 19, b: 58, p: 1000, low: 942, high: 981 });
  assert.ok(bracket(90, 130, 300));
  for (const vector of [
    [90, 130.001, 300],
    [100, 99, 200],
    [1, 2, NaN],
    [1, Infinity, 2],
    [1, 2, -1],
  ])
    assert.equal(bracket(...vector), null);
});

test('calibration overlap, reversed clocks and exact freshness boundaries are fenced', () => {
  const earlier = bracket(500, 500, 1700);
  assert.equal(current(earlier, 499.999), false);
  assert.equal(current(earlier, 10500), true);
  assert.equal(current(earlier, 10500.001), false);
  assert.ok(bracket(700, 700, 1920, earlier));
  assert.equal(bracket(700, 700, 1920.001, earlier), null);
  assert.equal(bracket(600, 610, 1600, earlier), null);
  assert.equal(bracket(400, 400, 1600, earlier), null);
});

test('safe page interval projects back to the collector without comparing origins', () => {
  const clock = bracket(100, 140, 650);
  assert.deepEqual(pageInterval(200, clock), { lower: 760, upper: 800 });
  assert.deepEqual(collectorInterval(760, 760, clock), { first: 200, last: 260 });
  assert.deepEqual(collectorInterval(800, 800, clock), { first: 240, last: 300 });
  assert.equal(pageInterval(100 + 10000, clock), null);
  assert.equal(collectorInterval(610, 600, clock), null);
  assert.equal(collectorInterval(650, 650, clock), null);
});

test('collector skips early, late, occupied, expired and out-of-order dispatches', async () => {
  const window = timeline(0, 2);
  const slots = schedule(window);
  const records = [];
  const calls = [];
  let at;
  let release;
  const busy = new Promise((resolve) => {
    release = resolve;
  });
  const t = dispatcher({
    window,
    now: () => at,
    readClock: () => bracket(window.t0, window.t0, 1),
    evaluate: (side, index) => {
      calls.push([side, index]);
      return busy;
    },
    record: ({ index }, value) => records.push([index, value.miss ?? 'settled']),
  });
  at = slots[0].target - 0.001;
  t.offer(slots[0]);
  at = slots[1].target;
  t.offer(slots[1]);
  at = slots[2].due + 100;
  t.offer(slots[2]);
  at = slots[3].target;
  t.offer(slots[3]);
  at = slots[4].due + 100.001;
  t.offer(slots[4]);
  assert.throws(() => t.offer(slots[4]), /Unordered/);
  at = window.t1;
  t.offer(slots[5]);
  assert.deepEqual(calls, [
    [1, 1],
    [0, 2],
  ]);
  assert.deepEqual(records, [
    [0, 'collector_deadline'],
    [3, 'occupied'],
    [4, 'collector_deadline'],
    [5, 'collector_deadline'],
  ]);
  assert.equal(t.stop(), 2);
  release({ outcome: 'handed_off' });
  await busy;
  assert.equal(records.length, 4);
});

test('settled evaluation frees only its direction for the next scheduled slot', async () => {
  const window = timeline(0, 1);
  const slots = schedule(window);
  const results = [];
  let at;
  const t = dispatcher({
    window,
    now: () => at,
    readClock: (side) => (side ? null : bracket(window.t0, window.t0, 1)),
    evaluate: async () => ({ miss: 'early' }),
    record: (slot, result) => results.push([slot.index, result.miss ?? result.observation.miss]),
  });
  for (const slot of slots) {
    at = slot.target;
    t.offer(slot);
    await Promise.resolve();
  }
  assert.deepEqual(results, [
    [0, 'early'],
    [1, 'calibration'],
    [2, 'early'],
    [3, 'calibration'],
  ]);
  assert.equal(t.stop(), 0);
});

const sha = 'a'.repeat(40);
const base = {
  role: 'host',
  build: sha,
  executedBundle: true,
  videoCount: 1,
  foreground: true,
  protocol: 2,
  authenticated: true,
  inRoom: true,
  owner: true,
  currentPeer: true,
  usable: true,
  signaling: true,
  status: 'Connected to the other participant.',
  localFile: true,
  mediaMatched: true,
  mediaReady: true,
  mediaError: false,
  ready: true,
  pausedBaseline: true,
  readyOwnership: true,
  hostPlay: true,
  playing: true,
};

test('P4C-N01 accepts current post-Play pair only with independent production state', () => {
  const guest = { ...base, role: 'guest' };
  assert.equal(readiness([base, guest], sha), 'ready');
  assert.equal(readiness([base, guest, guest], sha), 'ambiguous_page');
  for (const [change, expected] of [
    [{ build: 'b'.repeat(40) }, 'build'],
    [{ executedBundle: false }, 'build'],
    [{ status: 'Peer data channel is connected.' }, 'connection'],
    [{ status: 'Connecting to the other participant…', authenticated: false }, 'protocol'],
    [{ protocol: 1 }, 'protocol'],
    [{ owner: false }, 'ownership'],
    [{ status: 'Peer connection interrupted.', usable: false }, 'ownership'],
    [{ status: 'Recovering the peer connection…' }, 'connection'],
    [{ status: 'Peer reconnected. Both participants need to select Ready again.' }, 'connection'],
    [{ ready: false }, 'ready'],
    [{ videoCount: 0 }, 'page'],
    [{ role: 'host' }, 'role'],
    [{ mediaMatched: false }, 'media'],
    [{ mediaError: true }, 'media'],
    [{ foreground: false }, 'page'],
    [{ playing: false }, 'play'],
  ])
    assert.equal(readiness([base, { ...guest, ...change }], sha), expected);
  const signaling = {
    ...guest,
    status: 'Signaling is reconnecting. The peer connection is active.',
    signaling: false,
  };
  assert.equal(readiness([base, signaling], sha), 'connection');
  assert.equal(readiness([base, signaling], sha, { allowSignalingRecovery: true }), 'ready');
});

function example(seconds, miss = () => null, delivery = () => 'dispatched') {
  const window = timeline(0, seconds);
  const slots = schedule(window);
  const totals = accounting(slots, window);
  const receipts = [];
  for (const slot of slots) {
    const missReason = miss(slot);
    if (missReason && missReason !== 'native_failure') {
      totals.record(slot, { miss: missReason });
      continue;
    }
    const clock = bracket(slot.due, slot.due, slot.due + 500);
    const family = ROWS[slot.row].split(':')[1];
    totals.record(slot, {
      at: slot.target,
      clock,
      observation: {
        at: slot.target + 500,
        family,
        sequence: missReason ? null : slot.index,
        bytes: missReason ? null : 899,
        nativeCalls: 1,
        outcome: missReason ?? 'handed_off',
      },
    });
    const disposition = delivery(slot);
    if (!missReason && disposition)
      receipts.push({
        receiver: 1 - (slot.row % 2),
        event: { sequence: slot.index, family, disposition },
        bounds: { first: slot.target, last: slot.target + 1 },
      });
  }
  return { totals, receipts, window, slots };
}
const seal = ({ totals, receipts, window }, complete = true) =>
  totals.seal(receipts, { complete, observedAt: window.t2 });

test('full load and the exact 1,782 floor pass independently for all four rows', () => {
  const full = seal(example(1800));
  assert.equal(full.state, 'PASS');
  assert.ok(full.rows.every((row) => row.handedOff === 1800 && row.dispatched === 1800));
  const boundary = seal(example(1800, (slot) => (slot.cycle < 18 ? 'occupied' : null)));
  assert.equal(boundary.state, 'PASS');
  assert.ok(boundary.rows.every((row) => row.handedOff === 1782 && row.dispatched === 1782));
  const lower = seal(
    example(1800, (slot) => (slot.row === 2 && slot.cycle < 19 ? 'occupied' : null)),
  );
  assert.equal(lower.state, 'FAIL');
  assert.deepEqual(lower.rowStates, ['PASS', 'PASS', 'FAIL', 'PASS']);
});

test('native send failure is a rejection, measured quota drop retains FAIL amidst evidence gaps', () => {
  const result = seal(
    example(
      1,
      ({ row }) => (row === 0 ? 'native_failure' : null),
      ({ row }) => (row === 1 ? 'quota_dropped' : 'dispatched'),
    ),
    false,
  );
  assert.equal(result.state, 'FAIL');
  assert.equal(result.rows[0].reasons.native_failure, 1);
  assert.equal(result.rows[0].handedOff, 0);
  assert.equal(result.rows[1].received, 1);
  assert.equal(result.rows[1].quotaDropped, 1);
  assert.equal(result.rows[1].dispatched, 0);
  assert.ok(result.issues.missing > 0);
});

test('timed accounting keeps late and ambiguous receive evidence distinct', () => {
  const x = example(1);
  x.receipts[0].bounds = { first: x.window.t2 - 1, last: x.window.t2 };
  x.receipts[1].bounds = { first: x.window.t2 + 0.001, last: x.window.t2 + 1 };
  x.receipts[2].bounds = { first: x.window.t2 - 1, last: x.window.t2 + 1 };
  const result = seal(x);
  assert.equal(result.state, 'GAP');
  assert.equal(result.rows[0].received, 1);
  assert.equal(result.rows[1].received, 0);
  assert.equal(result.issues.late, 1);
  assert.equal(result.issues.ambiguous, 1);
  assert.equal(cutoff({ first: x.window.t2, last: x.window.t2 }, x.window.t2), 'before_cutoff');
  x.totals.record(x.slots[0], { miss: 'owner' });
  assert.equal(seal(x), result);
  assert.throws(() => {
    result.rows[0].handedOff++;
  }, TypeError);
});

test('duplicate attempts, duplicate receipts, wrong direction and wrong family cannot inflate totals', () => {
  const x = example(2);
  x.totals.record(x.slots[0], { miss: 'calibration' });
  x.receipts[1] = x.receipts[0];
  x.receipts[2].receiver = 1 - x.receipts[2].receiver;
  x.receipts[3].event.family = 'CHAT';
  const result = seal(x);
  assert.equal(result.state, 'FAIL');
  assert.equal(result.issues.duplicate, 2);
  assert.equal(result.issues.unmatched, 2);
  assert.equal(
    result.rows.reduce((sum, row) => sum + row.received, 0),
    5,
  );
});

test('missing eligible delivery fails when complete, missing attribution is GAP', () => {
  const valid = seal(
    example(
      1,
      () => null,
      ({ row }) => (row ? 'dispatched' : null),
    ),
  );
  assert.equal(valid.state, 'FAIL');
  const missing = seal(
    example(
      1,
      () => null,
      () => 'unknown',
    ),
  );
  assert.equal(missing.state, 'GAP');
  const replaced = seal(example(1, () => 'owner'));
  assert.equal(replaced.state, 'FAIL');
  assert.equal(replaced.issues.wrongOwner, 4);
});

test('sequential reader invokes host and then guest and uses the exact historical projection', async () => {
  const order = [];
  const states = [
    { currentTime: 11, playbackRate: 1 },
    { currentTime: 11.25, playbackRate: 1.05 },
  ];
  const p = (side) => ({
    evaluate: async () => {
      order.push(side);
      assert.equal(order.at(0), 0);
      return { ...states[side], paused: false };
    },
  });
  const sample = await samplePair(p(0), p(1));
  assert.deepEqual(order, [0, 1]);
  assert.ok(sample.host.afterMs <= sample.guest.beforeMs);
  assert.equal(sample.driftMs, measure(sample.host, sample.guest).driftMs);
});

test('frozen scorer parity retains adverse repeats and distinguishes missing and rejected samples', () => {
  const window = timeline(0, 1800);
  const values = [501, NaN, 700, null, 750];
  const records = values.map((value, index) => ({
    index,
    sample:
      value === null
        ? null
        : {
            atMs: window.t0 + index * 1000,
            driftMs: value,
            valid: Number.isFinite(value),
          },
  }));
  records.push({ index: 4, sample: { ...records[4].sample, driftMs: 800 } });
  const result = scoreSamples(records, window);
  assert.equal(result.invalidSlots, 1);
  assert.deepEqual(
    result.summary,
    summarize(
      records.flatMap((r) => (r.sample ? [r.sample] : [])),
      {
        startMs: window.t0,
        endMs: window.t1,
      },
    ),
  );
  assert.equal(result.summary.expectedSamples, 1800);
  assert.equal(result.summary.maximumConsecutiveOver500, 4);
  assert.equal(result.summary.rejectedSamples, 1);
  assert.equal(result.summary.missingSlots, 1797);
});

test('drift comparisons are inclusive at each frozen threshold and preserve simultaneous failure and GAP', () => {
  const comparison = {
    profile: 'unloaded',
    matchKey: 'same',
    complete: true,
    completedMs: 1800000,
    continuity: { complete: true },
    drift: {
      summary: {
        validSamples: 1710,
        coveragePercent: 95,
        p95Ms: 200,
        p99Ms: 400,
        maximumMs: 750,
        maximumConsecutiveOver500: 2,
      },
      invalidSlots: 0,
      unaccountedSlots: 0,
    },
  };
  const loaded = structuredClone(comparison);
  loaded.profile = 'loaded';
  loaded.drift.summary.p95Ms = 250;
  loaded.drift.summary.p99Ms = 500;
  assert.equal(driftGates(loaded, comparison).state, 'PASS');
  for (const [key, value] of [
    ['coveragePercent', 94.999],
    ['p95Ms', 250.001],
    ['p99Ms', 500.001],
    ['maximumMs', 750.001],
    ['maximumConsecutiveOver500', 3],
  ]) {
    const failed = structuredClone(loaded);
    failed.drift.summary[key] = value;
    assert.equal(driftGates(failed, { ...comparison, matchKey: 'different' }).state, 'FAIL');
  }
  assert.equal(driftGates(loaded, null).checks.delta_p95Ms, 'GAP');
  assert.equal(driftGates({ ...loaded, continuity: { complete: false } }, comparison).state, 'GAP');
  assert.equal(
    driftGates({ ...loaded, continuity: { violation: true } }, comparison).state,
    'FAIL',
  );
});

const digest = 'd'.repeat(64);
const provenance = {
  source: sha,
  browser: { name: 'Chromium', version: '158.0.1.0' },
  acquisition: 'launched',
  platform: 'darwin',
  hashes: Object.fromEntries(
    [
      'html',
      'executedBundle',
      'servedWorker',
      'webDistribution',
      'signalingDistribution',
      'toolSources',
      'observer',
    ].map((key) => [key, digest]),
  ),
  fixture: { sha256: digest, bytes: 11976311, seconds: 2100 },
};

function privateRuns(miss = () => null, seconds = 60) {
  const window = timeline(0, seconds);
  const unloaded = accounting([], window).seal([], { complete: true, observedAt: window.t2 });
  return structuredClone(
    ['unloaded', 'loaded'].map((profile) => ({
      profile,
      matchKey: rehearsalKey(provenance),
      warmupMs: 10000,
      complete: true,
      requestedMs: seconds * 1000,
      completedMs: seconds * 1000,
      drainMs: 5000,
      cutoffMs: seconds * 1000 + 5000,
      retrievalMs: 60,
      elapsedMs: seconds * 1000 + 5060,
      cleanup: true,
      drift: scoreSamples(
        Array.from({ length: seconds }, (_, index) => ({
          index,
          sample: { atMs: window.t0 + 1000 * index + 1, valid: true, driftMs: 5 },
        })),
        window,
      ),
      social: profile === 'unloaded' ? unloaded : seal(example(seconds, miss)),
      continuity: { complete: true, violation: false, gaps: 0, events: 0 },
      clockMetrics: { valid: 2, rejected: 0, maxRttMs: 20, maxAgeMs: 1000 },
      native: [null, null],
      anomalies: [],
    })),
  );
}

const changeRun = (fn) => {
  const runs = privateRuns();
  fn(runs[1], runs);
  return runs;
};

test('P4D1-F06 private readiness requires 59 in every 60-second row and explicit work when shortened', () => {
  for (const [runs, verdict] of [
    [privateRuns(), 'PASS'],
    [privateRuns(({ cycle }) => (cycle === 0 ? 'occupied' : null)), 'PASS'],
    [privateRuns(({ cycle, row }) => (row === 2 && cycle < 2 ? 'occupied' : null)), 'FAIL'],
    [privateRuns(() => 'occupied'), 'FAIL'],
    [privateRuns(() => 'native_failure'), 'FAIL'],
    [privateRuns(() => 'late', 2), 'FAIL'],
    [privateRuns(() => null, 2), 'PASS'],
  ]) {
    const result = makeManifest(provenance, runs);
    assert.equal(result.instrument, verdict);
    assert.equal(result.qualification, 'GAP');
    assert.equal(JSON.parse(serialize(result)).instrument, verdict);
  }
});

for (const [name, change, expected] of [
  [
    'wrong scheduled denominator',
    (r) => {
      r.social.rows[0].scheduled--;
    },
    'GAP',
  ],
  [
    'wrong attempted arithmetic',
    (r) => {
      r.social.rows[0].attempted--;
    },
    'GAP',
  ],
  [
    'wrong rejection reason totals',
    (r) => {
      r.social.rows[0].reasons.busy++;
    },
    'GAP',
  ],
  [
    'wrong miss reason totals',
    (r) => {
      r.social.rows[0].misses.occupied++;
    },
    'GAP',
  ],
  [
    'handoff without dispatch',
    (r) => {
      r.social.rows[0].dispatched--;
    },
    'FAIL',
  ],
  [
    'invalid or mistimed sample',
    (r) => {
      r.drift.invalidSlots++;
    },
    'GAP',
  ],
  [
    'duplicate sample record',
    (r) => {
      const w = timeline(0, 1);
      r.drift.invalidSlots = scoreSamples(
        [
          { index: 0, sample: null },
          { index: 0, sample: null },
        ],
        w,
      ).invalidSlots;
    },
    'GAP',
  ],
  [
    'unaccounted slot',
    (r) => {
      r.drift.unaccountedSlots++;
    },
    'GAP',
  ],
  [
    'incorrect coverage denominator',
    (r) => {
      r.drift.summary.expectedSamples--;
    },
    'GAP',
  ],
  [
    'unequal legitimate durations',
    (_r, runs) => {
      runs[1] = privateRuns(() => null, 59)[1];
    },
    'GAP',
  ],
  [
    'excessive retrieval',
    (r) => {
      r.retrievalMs = 251;
      r.elapsedMs = 65251;
    },
    'GAP',
  ],
  [
    'unexpected duplicate slot',
    (r) => {
      r.social.issues.duplicate++;
    },
    'FAIL',
  ],
  [
    'post-cutoff or unmatched evidence',
    (r) => {
      r.social.issues.late++;
    },
    'GAP',
  ],
  [
    'measured violation and missing evidence',
    (r) => {
      r.cleanup = false;
      r.continuity.violation = true;
    },
    'FAIL',
  ],
  [
    'matched drift delta outside the frozen limit',
    (r) => {
      r.drift.summary.p95Ms = r.drift.summary.p99Ms = r.drift.summary.maximumMs = 100;
    },
    'FAIL',
  ],
  [
    'unfinished run',
    (r) => {
      r.complete = false;
      r.completedMs = 0;
    },
    'GAP',
  ],
]) {
  test('P4D1-F06 rejects private readiness with ' + name, () => {
    const value = makeManifest(provenance, changeRun(change));
    assert.equal(value.instrument, expected);
    assert.throws(() => serialize({ ...value, instrument: 'PASS' }), /Invalid/);
  });
}

test('P4D1-F06 disallows reordered or duplicate rows and independently binds each run provenance', () => {
  const runs = privateRuns();
  assert.throws(() => serialize(makeManifest(provenance, runs.toReversed())), /Invalid/);
  assert.throws(
    () =>
      serialize(
        makeManifest(
          provenance,
          changeRun((r) => {
            r.social.rows[1].name = r.social.rows[0].name;
          }),
        ),
      ),
    /Invalid/,
  );
  for (const changed of [
    { source: 'f'.repeat(40) },
    { hashes: { ...provenance.hashes, executedBundle: 'f'.repeat(64) } },
    { hashes: { ...provenance.hashes, observer: 'f'.repeat(64) } },
    { fixture: { ...provenance.fixture, sha256: 'f'.repeat(64) } },
  ]) {
    const value = makeManifest({ ...provenance, ...changed }, runs);
    assert.equal(value.instrument, 'GAP');
    assert.equal(value.state, 'aborted');
  }
  const valid = makeManifest(provenance, runs);
  assert.throws(() => serialize({ ...valid, qualification: 'PASS' }), /Invalid/);
});

test('P4D1-F05 compares opposite roles, exact executed build and ephemeral same-pair proofs', async () => {
  const make = (state, proof) => ({
    evaluate: async (_fn, { method }) => (method === 'state' ? state : proof),
  });
  const guest = { ...base, role: 'guest' };
  const options = { sha, executedBundles: [true, true] };
  const hash = 'b'.repeat(64);
  const host = make(base, hash);
  assert.equal(await verifyCurrentPair([host, make(guest, hash)], options), true);
  for (const [state, proof] of [
    [base, hash],
    [{ ...guest, build: 'e'.repeat(40) }, hash],
    [{ ...guest, usable: false }, hash],
    [guest, 'c'.repeat(64)],
    [guest, null],
  ])
    assert.equal(await verifyCurrentPair([host, make(state, proof)], options), false);
});

test('P4D1-F05 unresolved and aborted external evaluation settle within their boundary', async () => {
  const never = () => new Promise(() => {});
  await assert.rejects(boundedEvaluation(never, undefined, 5), /unresolved/);
  const signal = AbortSignal.abort();
  await assert.rejects(boundedEvaluation(never, signal), /aborted/);
});

test('schema rejects nested private fields, arbitrary names, nonfinite and status forgery', () => {
  const data = makeManifest(provenance, []);
  assert.equal(JSON.parse(serialize(data)).state, 'aborted');
  assert.throws(() => serialize({ ...data, qualification: 'PASS' }), /Invalid/);
  assert.throws(() => serialize({ ...data, instrument: 'PASS' }), /Invalid/);
  assert.throws(() => serialize({ ...data, state: 'sealed' }), /Invalid/);
  assert.throws(
    () => serialize({ ...data, fixture: { ...data.fixture, path: '/synthetic' } }),
    /Invalid/,
  );
  assert.throws(
    () => serialize({ ...data, browser: { ...data.browser, version: 'a private value' } }),
    /Invalid/,
  );
  assert.throws(
    () => serialize({ ...data, fixture: { ...data.fixture, bytes: Infinity } }),
    /Invalid/,
  );
  assert.throws(() => serialize({ ...data, hashes: Object.create(data.hashes) }), /Invalid/);
});

test('artifact finalization is exclusive, private, hashed, and rejects a repository alias', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'driftless-phase4-test-'));
  try {
    const file = join(directory, 'example.json');
    const data = makeManifest(provenance, []);
    const result = await writeManifest(file, data, process.cwd());
    assert.equal(result.bytes, (await readFile(file)).length);
    assert.match(result.sha256, /^[a-f0-9]{64}$/);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    await assert.rejects(writeManifest(file, data, process.cwd()), /finalized/);
    const alias = join(directory, 'alias');
    await symlink(process.cwd(), alias);
    await assert.rejects(
      writeManifest(join(alias, 'example.json'), data, process.cwd()),
      /outside/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('both receipt and resolution must be cutoff-eligible at inclusive T2', () => {
  const window = timeline(0, 1);
  for (const [event, resolution, expected] of [
    [[window.t2 - 2, window.t2 - 1], [window.t2 - 1, window.t2 - 1], 'before_cutoff'],
    [[window.t2, window.t2], [window.t2, window.t2], 'before_cutoff'],
    [[window.t2 + 1, window.t2 + 2], [window.t2 + 2, window.t2 + 2], 'after_cutoff'],
    [[window.t2 - 2, window.t2 + 2], [window.t2 + 1, window.t2 + 2], 'after_cutoff'],
    [[window.t2 - 2, window.t2 + 2], [window.t2 - 1, window.t2 + 2], 'ambiguous'],
  ]) {
    const interval = ([first, last]) => ({ first, last });
    assert.equal(dispositionCutoff(interval(event), interval(resolution), window.t2), expected);
  }
});

test('a partial staged artifact is cleaned and never becomes a published manifest', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'driftless-phase4-partial-'));
  try {
    await assert.rejects(
      writeManifest(
        join(directory, 'manifest.json'),
        makeManifest(provenance, []),
        process.cwd(),
        async (file, data, options) => {
          await writeFile(file, data.slice(0, 10), options);
          throw new Error('Fixture interrupted after partial write.');
        },
      ),
      /could not be finalized/,
    );
    assert.deepEqual(await readdir(directory), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a delayed collector cannot restart the retrieval budget and late responses cannot seal', async () => {
  let at = 250;
  let reads = 0;
  const read = () => {
    reads++;
    return 'sealed';
  };
  const wait = async () => {};
  assert.equal(await retrieveSeal(0, read, { now: () => at, wait }), null);
  assert.equal(reads, 0);
  at = 249;
  let resolveRead;
  const pending = retrieveSeal(
    0,
    () =>
      new Promise((resolve) => {
        resolveRead = resolve;
      }),
    { now: () => at, wait },
  );
  assert.equal(await pending, null);
  resolveRead('late_success');
  at = 50;
  assert.equal(await retrieveSeal(0, read, { now: () => at, wait }), 'sealed');
  const abort = AbortSignal.abort();
  assert.equal(await retrieveSeal(0, read, { now: () => at, wait, signal: abort }), null);
  assert.equal(reads, 1);
});

test('continuity separates actual intersample failures from incomplete observation coverage', () => {
  const window = timeline(0, 5);
  const inRun = { first: window.t0 + 100, last: window.t0 + 120 };
  for (const kind of ['pause', 'seeking', 'error', 'visibilitychange', 'freeze']) {
    assert.equal(mediaStatus({ kind }, inRun, window, 0), 'FAIL');
    assert.equal(mediaStatus({ kind }, null, window, 0), 'GAP');
  }
  assert.equal(mediaStatus({ kind: 'ratechange', rate: 1.25 }, inRun, window, 0), 'FAIL');
  assert.equal(mediaStatus({ kind: 'ratechange', rate: 1.25 }, inRun, window, 1), 'outside');
  assert.equal(
    eventStatus({ first: window.t2 - 1, last: window.t2 + 1 }, window.t0, window.t2),
    'GAP',
  );
  const freshRead = { first: window.t2 - 1000, last: window.t2 - 980 };
  const base = {
    finished: true,
    lastRead: [freshRead, freshRead],
    lastPaired: window.t1 - 900,
    initial: true,
    gaps: 0,
    overflow: 0,
  };
  assert.equal(continuityComplete(base, window), true);
  for (const change of [
    { finished: false },
    { lastRead: [freshRead, null] },
    { lastPaired: window.t1 - 1001 },
    { initial: false },
    { gaps: 1 },
    { overflow: 1 },
    { lastRead: [freshRead, { first: window.t2 - 3000, last: window.t2 - 2980 }] },
  ])
    assert.equal(continuityComplete({ ...base, ...change }, window), false);
});
