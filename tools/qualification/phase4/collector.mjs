import { performance } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';
import { accounting } from './accounting.mjs';
import { samplePair, scoreSamples } from './drift.mjs';
import { readiness } from './readiness.mjs';
import { retrieveSeal, RETRIEVAL_BUDGET_MS } from './seal.mjs';
import { continuityComplete, eventStatus, mediaStatus, POLL_PERIOD } from './continuity.mjs';
import {
  bracket,
  collectorInterval,
  current,
  cutoff,
  dispatcher,
  schedule,
  timeline,
  waitUntil,
} from './timing.mjs';

export const pageCommand = (page, method, args = []) =>
  page.evaluate(({ method, args }) => window.__driftlessPhase4Measurement[method](...args), {
    method,
    args,
  });

const WORKLOAD_RTT = 40;
const REFRESH = 8000;

export async function verifyCurrentPair(pages, { sha, executedBundles, signal }) {
  const snapshots = await boundedEvaluation(
    () => Promise.all(pages.map((page) => pageCommand(page, 'state'))),
    signal,
  );
  if (
    readiness(
      snapshots.map((state, side) => ({
        ...state,
        executedBundle: executedBundles[side],
      })),
      sha,
    ) !== 'ready'
  )
    return false;
  const challenge = randomBytes(16).toString('hex');
  const [host, guest] = await boundedEvaluation(
    () => Promise.all(pages.map((page) => pageCommand(page, 'pairProof', [challenge]))),
    signal,
  );
  return typeof host === 'string' && /^[\da-f]{64}$/.test(host) && host === guest;
}

export async function boundedEvaluation(read, signal, budget = 2000) {
  let timeout;
  let abort;
  try {
    if (signal?.aborted) throw new Error('Qualification evaluation aborted.');
    const deadline = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Qualification evaluation unresolved.')), budget);
      abort = () => reject(new Error('Qualification evaluation aborted.'));
      signal?.addEventListener('abort', abort, { once: true });
    });
    return await Promise.race([Promise.resolve().then(read), deadline]);
  } finally {
    clearTimeout(timeout);
    if (abort) signal?.removeEventListener('abort', abort);
  }
}

export async function collect(pages, { sha, seconds, profile, pairedAt, executedBundles, signal }) {
  const window = timeline(pairedAt, seconds);
  const slots = profile === 'loaded' ? schedule(window) : [];
  const totals = accounting(slots, window);
  const clocks = [new Map(), new Map()];
  const latest = [null, null];
  const previous = [null, null];
  const reads = [0, 0];
  const lastRead = [null, null];
  const occupied = [null, null];
  const samples = [];
  const receipts = [];
  const anomalies = [];
  const clockMetrics = { valid: 0, rejected: 0, maxRttMs: 0, maxAgeMs: 0 };
  const native = [null, null];
  const continuity = { complete: false, violation: false, gaps: 0, events: 0 };
  const limits = { observer: 0, receipts: 0 };
  const controller = new AbortController();
  const halt = () => controller.abort();
  signal?.addEventListener('abort', halt, { once: true });
  if (signal?.aborted) halt();
  const active = controller.signal;
  let closed = false;
  let steadyStarted = false;
  let finished = false;
  let lastPaired = 0;

  function findBounds(side, { first, last = first, clock }) {
    return collectorInterval(first, last, clocks[side].get(clock));
  }

  async function calibrate(side) {
    const a = performance.now();
    const p = await pageCommand(pages[side], 'readClock');
    const b = performance.now();
    const candidate = bracket(a, b, p, previous[side]);
    if (closed || active.aborted || b >= window.t2) return;
    if (
      candidate &&
      b - a <= WORKLOAD_RTT &&
      (await pageCommand(pages[side], 'acceptClock', [candidate]))
    ) {
      if (closed || active.aborted) return;
      latest[side] = candidate;
      previous[side] = candidate;
      clocks[side].set(candidate.a, candidate);
      clockMetrics.valid++;
      clockMetrics.maxRttMs = Math.max(clockMetrics.maxRttMs, b - a);
    } else {
      latest[side] = null;
      clockMetrics.rejected++;
    }
  }

  function addAnomaly(kind, verdict) {
    if (anomalies.length < 128) anomalies.push({ kind, verdict });
    else limits.observer++;
  }

  function consume(side, read, final = false) {
    if (closed || !read || read.sequence !== reads[side] + 1) return false;
    const readBounds = findBounds(side, { first: read.at, clock: read.clock });
    if (final && (!readBounds || readBounds.first < window.t2)) return false;
    reads[side]++;
    const readPhase = cutoff(readBounds, window.t2);
    if (!final && readPhase === 'before_cutoff') {
      if (lastRead[side] && readBounds.last - lastRead[side].first > 2 * POLL_PERIOD)
        continuity.gaps++;
      lastRead[side] = readBounds;
    }
    if (!readBounds || (!final && readPhase === 'ambiguous')) continuity.gaps++;
    else
      clockMetrics.maxAgeMs = Math.max(
        clockMetrics.maxAgeMs,
        readBounds.last - clocks[side].get(read.clock).a,
      );
    native[side] = { peak: read.peak, reads: read.bufferReads, over32KiB: read.bufferOver };
    limits.observer = Math.max(limits.observer, read.overflow + read.observerErrors);
    for (const event of read.receipts) {
      if (receipts.length >= slots.length) limits.receipts++;
      else
        receipts.push({
          receiver: side,
          event,
          bounds: findBounds(side, event),
          resolvedBounds: findBounds(side, { ...event, first: event.last }),
        });
    }
    for (const event of read.anomalies) {
      const bounds = findBounds(side, event);
      const phase = cutoff(bounds, window.t2);
      if (phase === 'after_cutoff') continue;
      const inRun = eventStatus(bounds, window.t0, window.t2);
      if (inRun !== 'outside')
        addAnomaly(
          event.kind,
          phase === 'ambiguous' || inRun === 'GAP' || event.kind === 'unattributed_receive'
            ? 'GAP'
            : 'FAIL',
        );
    }
    for (const event of read.mediaEvents) {
      const status = mediaStatus(event, findBounds(side, event), window, side);
      if (status === 'outside') continue;
      continuity.events++;
      if (status === 'GAP') continuity.gaps++;
      else continuity.violation = true;
    }
    return true;
  }

  async function poll(side) {
    const read = await pageCommand(pages[side], 'drain');
    if (!consume(side, read)) {
      if (!closed) continuity.gaps++;
      return null;
    }
    const bounds = findBounds(side, { first: read.at, clock: read.clock });
    return cutoff(bounds, window.t2) === 'before_cutoff' ? read.state : null;
  }

  // Read, refresh, and drain share one ownership lane per page.
  function pageJob(side, task) {
    if (occupied[side] || closed) return null;
    const promise = task()
      .catch(() => {
        if (!closed) continuity.gaps++;
      })
      .finally(() => {
        occupied[side] = null;
      });
    occupied[side] = promise;
    return promise;
  }

  const dispatch = dispatcher({
    window,
    readClock: (side) => latest[side],
    evaluate: (side, index, clock) => pageCommand(pages[side], 'invoke', [index, clock]),
    record: totals.record,
  });

  async function workload() {
    for (const slot of slots) {
      await waitUntil(slot.target, active);
      if (active.aborted) return;
      dispatch.offer(slot);
    }
  }

  async function sampleLoop() {
    let pending;
    for (let index = 0; index < seconds; index++) {
      const due = window.t0 + index * 1000;
      await waitUntil(due, active);
      if (active.aborted) return;
      const now = performance.now();
      if (pending || now >= due + 1000) {
        samples.push({ index, sample: null });
        continue;
      }
      pending = samplePair(...pages)
        .then(
          (sample) => {
            if (closed) return;
            samples.push({ index, sample });
            if (sample.atMs < due || sample.atMs >= due + POLL_PERIOD) return;
            if (
              !sample.host.paused &&
              !sample.guest.paused &&
              !sample.host.ended &&
              !sample.guest.ended &&
              sample.host.playbackRate === 1 &&
              !sample.host.mediaError &&
              !sample.guest.mediaError
            )
              lastPaired = Math.max(lastPaired, sample.atMs);
            else continuity.violation = true;
            if (!sample.valid)
              continuity.gaps += Number(sample.reasons.includes('invalid_observation'));
          },
          () => {
            if (!closed)
              samples.push({
                index,
                sample: {
                  atMs: performance.now(),
                  valid: false,
                  reasons: ['evaluation_failed'],
                },
              });
          },
        )
        .finally(() => {
          pending = null;
        });
    }
  }

  async function observe() {
    // Refresh during warm-up while the initial bracket still covers the
    // transition to the new bracket.
    for (let due = window.t0 - 1500; due < window.t2; due += POLL_PERIOD) {
      await waitUntil(due, active);
      if (active.aborted || performance.now() >= window.t2) return;
      for (const side of [0, 1]) {
        if (
          !pageJob(side, async () => {
            if (
              !latest[side] ||
              performance.now() >= latest[side].a + REFRESH ||
              (window.t2 - due <= 3000 && !current(latest[side], window.t2 + RETRIEVAL_BUDGET_MS))
            )
              await calibrate(side);
            if (!current(latest[side], performance.now())) continuity.gaps++;
            const snapshot = await poll(side);
            if (!snapshot || due < window.t0) return;
            if (
              !snapshot.foreground ||
              !snapshot.playing ||
              !snapshot.authenticated ||
              !snapshot.usable ||
              !snapshot.ready ||
              !snapshot.readyOwnership ||
              snapshot.mediaError ||
              snapshot.ownerChanges !== 1 ||
              snapshot.peerLosses ||
              (side === 0 && snapshot.rate !== 1)
            )
              continuity.violation = true;
          })
        )
          continuity.gaps++;
      }
    }
  }

  try {
    await boundedEvaluation(() => Promise.all(pages.map((_page, side) => calibrate(side))), active);
    const armed = await boundedEvaluation(
      () => Promise.all(pages.map((p) => pageCommand(p, 'arm', [window]))),
      active,
    );
    if (armed.some((value) => value !== true)) throw new Error('Unable to arm observers.');
    const observations = observe();
    void observations.catch(() => {
      if (!closed) continuity.gaps++;
    });
    await waitUntil(window.t0, active);
    steadyStarted = await verifyCurrentPair(pages, { sha, executedBundles, signal: active });
    if (!steadyStarted) throw new Error('Qualification pages failed the steady preflight.');
    const workers = [workload(), sampleLoop()];
    // Ensure unexpected worker faults are recorded without extending the cutoff.
    void Promise.all(workers).catch(() => {
      if (!closed) continuity.gaps++;
    });
    await waitUntil(window.t2, active);
    if (dispatch.stop()) continuity.gaps++;
    if (!active.aborted) {
      const final = await retrieveSeal(
        window.t2,
        async () => {
          if (occupied.some(Boolean)) return null;
          return Promise.all(pages.map((page) => pageCommand(page, 'seal')));
        },
        { signal: active },
      );
      finished = Boolean(final?.map((read, side) => consume(side, read, true)).every(Boolean));
      if (!finished) continuity.gaps++;
    }
    const observedAt = performance.now();
    closed = true;
    halt();
    continuity.complete = continuityComplete(
      {
        finished,
        lastRead,
        lastPaired,
        initial: samples.some(
          ({ index, sample }) =>
            index === 0 &&
            sample?.host &&
            sample?.guest &&
            sample.atMs >= window.t0 &&
            sample.atMs < window.t0 + POLL_PERIOD,
        ),
        gaps: continuity.gaps,
        overflow: limits.observer,
      },
      window,
    );
    const complete = steadyStarted && finished && observedAt >= window.t2;
    const drift = scoreSamples(samples, window);
    const social = totals.seal(receipts, {
      complete,
      observedAt,
      overflow: limits.observer + limits.receipts,
    });
    return {
      complete,
      profile,
      requestedMs: window.t1 - window.t0,
      completedMs: complete ? window.t1 - window.t0 : 0,
      drainMs: window.t2 - window.t1,
      cutoffMs: window.t2 - window.t0,
      warmupMs: window.t0 - pairedAt,
      retrievalMs: Math.max(0, observedAt - window.t2),
      elapsedMs: Math.max(0, observedAt - window.t0),
      drift,
      social,
      continuity,
      clockMetrics,
      native,
      anomalies,
    };
  } finally {
    closed = true;
    dispatch.stop();
    halt();
    signal?.removeEventListener('abort', halt);
    receipts.length = 0;
  }
}
