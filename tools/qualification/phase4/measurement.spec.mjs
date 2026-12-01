import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';
import {
  breakDataChannel,
  closePeers,
  createRoom,
  expectConnected,
  join,
  openPeer,
} from '../../../apps/web/e2e/room-support.ts';
import { commands, media, panel, playing, ready } from '../../../apps/web/e2e/playback-support.ts';
import { withSignaling } from '../../../apps/web/e2e/signalingFixture.ts';
import { installObserver } from './browser.mjs';
import { pageCommand, verifyCurrentPair } from './collector.mjs';
import { eventStatus, mediaStatus } from './continuity.mjs';
import {
  bracket,
  collectorInterval,
  current,
  dispatcher,
  OFFSETS,
  REACTIONS,
  schedule,
  waitUntil,
} from './timing.mjs';

const longFixture = fileURLToPath(
  new URL('../../../fixtures/local/synthetic-320x180-35m-h264-aac.mp4', import.meta.url),
);
const test = base.extend({
  privateSignaling: [
    async ({ baseURL }, use) => withSignaling(baseURL, () => use(true)),
    { auto: true },
  ],
});
test.afterEach(closePeers);

async function pair(browser, baseURL, seconds) {
  const problems = [];
  const host = await openPeer(browser, baseURL, problems);
  const guest = await openPeer(browser, baseURL, problems);
  const peers = [host, guest];
  const calibrations = [new Map(), new Map()];
  for (const { page } of peers) {
    await page.evaluate(() => {
      // The disposable holder keeps the native setter, so delivery traverses
      // the observer-wrapped production handler exactly once on release.
      window.privateDelivery = Object.getOwnPropertyDescriptor(
        RTCDataChannel.prototype,
        'onmessage',
      );
    });
    await page.evaluate(installObserver, { offsets: OFFSETS, reactions: REACTIONS });
    await pageCommand(page, 'state');
  }
  const invite = await createRoom(host);
  await join(guest, invite.roomId, invite.inviteSecret);
  await expectConnected(host, guest);
  for (const { page } of peers) await page.locator('input[type=file]').setInputFiles(longFixture);
  await ready(host, guest);
  for (const { page } of peers) await expect.poll(() => pageCommand(page, 'baseline')).toBe(true);
  await playing(host, guest);
  const t0 = Math.ceil((performance.now() + 200) / 1000) * 1000;
  const window = { t0, seconds, t1: t0 + seconds * 1000, t2: t0 + seconds * 1000 + 5000 };
  for (const { page } of peers) expect(await pageCommand(page, 'arm', [window])).toBe(true);

  async function calibrate(side) {
    const previous = [...calibrations[side].values()].at(-1);
    const a = performance.now();
    const p = await pageCommand(peers[side].page, 'readClock');
    const clock = bracket(a, performance.now(), p, previous);
    expect(clock).toBeTruthy();
    expect(await pageCommand(peers[side].page, 'acceptClock', [clock])).toBe(true);
    calibrations[side].set(clock.a, clock);
    return clock;
  }
  await Promise.all(peers.map((_peer, side) => calibrate(side)));
  await waitUntil(t0 + 35);
  for (const { page } of peers) await pageCommand(page, 'drain');
  expect(problems).toEqual([]);
  return { host, guest, peers, window, calibrations, calibrate, problems };
}

async function holdReceiver(page) {
  await page.evaluate(() => {
    const channel = window.rtcProbe.channels.at(-1);
    const deliver = channel.onmessage;
    const { set } = window.privateDelivery;
    const held = [];
    set.call(channel, (event) => {
      if (held.length >= 96) throw new Error('Private receiver hold exceeded its bound.');
      held.push(event);
    });
    window.releasePrivateDelivery = () => {
      set.call(channel, deliver);
      for (const event of held) deliver.call(channel, event);
      delete window.releasePrivateDelivery;
    };
  });
}

async function releaseReceiver(page) {
  await page.evaluate(() => window.releasePrivateDelivery());
}

async function recordedSlots(fixture, side, count) {
  const sender = fixture.peers[side].page;
  const slots = schedule(fixture.window)
    .filter((slot) => slot.row % 2 === side)
    .slice(0, count);
  let clock = [...fixture.calibrations[side].values()].at(-1);
  const results = [];
  for (const slot of slots) {
    if (!current(clock, slot.target + 1250)) {
      clock = await fixture.calibrate(side);
      await fixture.calibrate(1 - side);
    }
    await waitUntil(slot.target);
    results.push(await pageCommand(sender, 'invoke', [slot.index, clock]));
  }
  return results;
}

for (const [sender, direction] of [
  [0, 'host to guest'],
  [1, 'guest to host'],
]) {
  test(`P4D1-F02 compressed typed social dispositions ${direction}`, async ({
    browser,
    baseURL,
  }) => {
    const fixture = await pair(browser, baseURL, 5);
    const { host, guest, peers } = fixture;
    const receiver = peers[1 - sender].page;
    const authority = await commands(host);
    await holdReceiver(receiver);
    const results = await recordedSlots(fixture, sender, 5);
    expect(results.map(({ outcome }) => outcome)).toEqual(Array(5).fill('handed_off'));
    await expect
      .poll(() =>
        receiver.evaluate(
          () =>
            window.rtcProbe.received.filter(({ type }) => type === 'CHAT' || type === 'REACTION')
              .length,
        ),
      )
      .toBe(5);
    await releaseReceiver(receiver);
    const observed = await pageCommand(receiver, 'drain');
    expect(observed.receipts.map(({ sequence }) => sequence)).toEqual(
      results.map(({ sequence }) => sequence),
    );
    expect(
      observed.receipts.filter(({ disposition }) => disposition === 'dispatched'),
    ).toHaveLength(3);
    expect(
      observed.receipts.filter(({ disposition }) => disposition === 'quota_dropped'),
    ).toHaveLength(2);
    expect(observed.anomalies).toEqual([]);
    for (const { page } of peers)
      expect(await pageCommand(page, 'state')).toMatchObject({
        ownerChanges: 1,
        ready: true,
        playing: true,
        peerLosses: 0,
      });
    expect(await commands(host)).toEqual(authority);
    expect(await commands(guest)).toEqual([]);
    expect(fixture.problems).toEqual([]);
  });
}

test('P4D1-F02 genuine receiver aggregate refusal on compressed normal traffic', async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(55_000);
  const fixture = await pair(browser, baseURL, 22);
  const { host, guest, peers } = fixture;
  const receiver = guest.page;
  await holdReceiver(receiver);
  const results = await recordedSlots(fixture, 0, 34);
  expect(results.filter(({ outcome }) => outcome === 'handed_off').length).toBeGreaterThanOrEqual(
    33,
  );
  await expect
    .poll(() =>
      receiver.evaluate(
        () =>
          window.rtcProbe.received.filter(({ type }) => type === 'CHAT' || type === 'REACTION')
            .length,
      ),
    )
    .toBeGreaterThanOrEqual(33);
  await releaseReceiver(receiver);
  const observed = await pageCommand(receiver, 'drain');
  expect(observed.state).toMatchObject({ peerLosses: 1, peerFailure: 'application_rate_limit' });
  const refused = observed.receipts.filter(
    ({ disposition }) => disposition === 'aggregate_refused',
  );
  const otherAggregate = observed.anomalies.filter(({ kind }) => kind === 'aggregate_refused');
  expect(refused.length + otherAggregate.length).toBe(1);
  if (refused[0]) {
    expect(results.some(({ sequence }) => sequence === refused[0].sequence)).toBe(true);
    expect(
      observed.receipts.filter(({ sequence }) => sequence === refused[0].sequence),
    ).toHaveLength(1);
  }
  expect(observed.receipts.filter(({ disposition }) => disposition === 'interrupted')).toHaveLength(
    0,
  );
  console.log(
    JSON.stringify({
      evidence: 'aggregate_refusal',
      socialHandoffs: results.filter(({ outcome }) => outcome === 'handed_off').length,
      dispatchedBeforeRefusal: observed.receipts.filter(
        ({ disposition }) => disposition === 'dispatched',
      ).length,
      socialQuotaDropsBeforeRefusal: observed.receipts.filter(
        ({ disposition }) => disposition === 'quota_dropped',
      ).length,
      aggregateRefusals: refused.length + otherAggregate.length,
      refusedFamily: refused[0]?.family ?? 'other_application',
    }),
  );
  expect(await commands(guest)).toEqual([]);
  await expectConnected(...peers);
  for (const peer of [host, guest]) {
    await expect(panel(peer).getByRole('button', { name: "I'm ready", exact: true })).toBeEnabled();
    expect(await media(peer).evaluate((video) => video.paused)).toBe(true);
  }
  expect(fixture.problems).toEqual([]);
});

test('P4D1-F03 detects intersample pause, seek, rate and lifecycle changes in the real player', async ({
  browser,
  baseURL,
}) => {
  const fixture = await pair(browser, baseURL, 5);
  const { host, guest, calibrations, window } = fixture;
  for (const { page } of fixture.peers)
    expect(await pageCommand(page, 'state')).toMatchObject({
      authenticated: true,
      ready: true,
      playing: true,
      rate: 1,
    });
  await host.page.locator('video').evaluate(async (video) => {
    const paused = new Promise((resolve) =>
      video.addEventListener('pause', resolve, { once: true }),
    );
    video.pause();
    await paused;
    await video.play();
    video.playbackRate = 1.25;
    video.playbackRate = 1;
    const seeking = new Promise((resolve) =>
      video.addEventListener('seeking', resolve, { once: true }),
    );
    video.currentTime += 1;
    await seeking;
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Reflect.deleteProperty(document, 'visibilityState');
  });
  const hostRead = await pageCommand(host.page, 'drain');
  expect(hostRead.state).toMatchObject({ playing: true, rate: 1 });
  const classified = hostRead.mediaEvents.filter(
    (event) =>
      mediaStatus(
        event,
        collectorInterval(event.first, event.last, calibrations[0].get(event.clock)),
        window,
        0,
      ) === 'FAIL',
  );
  expect(classified.map(({ kind }) => kind)).toEqual(
    expect.arrayContaining(['pause', 'seeking', 'ratechange', 'visibilitychange']),
  );
  await guest.page.evaluate(() => {
    const connection = window.rtcProbe.peerConnections.at(-1);
    Object.defineProperty(connection, 'connectionState', {
      configurable: true,
      value: 'disconnected',
    });
    connection.dispatchEvent(new Event('connectionstatechange'));
    Object.defineProperty(connection, 'connectionState', {
      configurable: true,
      value: 'connected',
    });
    connection.dispatchEvent(new Event('connectionstatechange'));
    Reflect.deleteProperty(connection, 'connectionState');
  });
  const rtc = await pageCommand(guest.page, 'drain');
  expect(rtc.state).toMatchObject({ playing: true, ready: true, ownerChanges: 1 });
  expect(
    rtc.anomalies.some(
      (event) =>
        event.kind === 'peer_interruption' &&
        eventStatus(
          collectorInterval(event.first, event.last, calibrations[1].get(event.clock)),
          window.t0,
          window.t2,
        ) === 'inside',
    ),
  ).toBe(true);
  await breakDataChannel(guest);
  await expectConnected(host, guest);
  const changed = await pageCommand(guest.page, 'drain');
  expect(changed.state).toMatchObject({ ownerChanges: 2, ready: false, playing: false });
  expect(changed.anomalies.some(({ kind }) => kind === 'owner')).toBe(true);
  await ready(host, guest);
  expect(
    (await pageCommand(guest.page, 'drain')).anomalies.some(({ kind }) => kind === 'owner'),
  ).toBe(true);
});

test('P4D1-F03 Chromium queues the native pause event beyond T2 while the operation stays before it', async ({
  browser,
  baseURL,
}) => {
  const { host, window, calibrations } = await pair(browser, baseURL, 1);
  const clock = [...calibrations[0].values()].at(-1);
  await waitUntil(window.t2 - 125);
  const eventTiming = await host.page.locator('video').evaluate((video) => {
    const observed = new Promise((resolve) =>
      video.addEventListener(
        'pause',
        (event) => {
          resolve({ created: event.timeStamp, handled: performance.now() });
        },
        { once: true },
      ),
    );
    video.pause();
    const until = performance.now() + 195;
    // Keep this one browser task running while its native media task is queued.
    while (performance.now() < until) {
      /* controlled browser delay */
    }
    return observed;
  });
  expect(collectorInterval(eventTiming.handled, eventTiming.handled, clock).first).toBeGreaterThan(
    window.t2,
  );
  const sealed = await pageCommand(host.page, 'seal');
  const transition = sealed.mediaEvents.find(({ kind }) => kind === 'pause');
  const bound = collectorInterval(transition.first, transition.last, clock);
  expect(bound.last).toBeLessThan(window.t2);
  expect(mediaStatus(transition, bound, window, 0)).toBe('FAIL');
  console.log(
    JSON.stringify({
      evidence: 'delayed_pause',
      occurrenceUpperMsFromT2: bound.last - window.t2,
      creationLowerMsFromT2:
        collectorInterval(eventTiming.created, eventTiming.created, clock)?.first - window.t2,
      deliveryLowerMsFromT2:
        collectorInterval(eventTiming.handled, eventTiming.handled, clock).first - window.t2,
    }),
  );
  expect(await pageCommand(host.page, 'seal')).toEqual(sealed);
});

test('P4D1-F03 a pre-T1 pause and resume remain visible between healthy periodic states', async ({
  browser,
  baseURL,
}) => {
  const { host, window, calibrations } = await pair(browser, baseURL, 1);
  const clock = [...calibrations[0].values()].at(-1);
  expect((await pageCommand(host.page, 'state')).playing).toBe(true);
  await waitUntil(window.t1 - 155);
  await host.page.locator('video').evaluate(async (video) => {
    video.pause();
    const played = video.play();
    const until = performance.now() + 200;
    while (performance.now() < until) {
      /* defer queued callbacks across T1 */
    }
    await played;
  });
  const read = await pageCommand(host.page, 'drain');
  expect(read.state.playing).toBe(true);
  const occurrence = read.mediaEvents.find(({ kind }) => kind === 'pause');
  const bounds = collectorInterval(occurrence.first, occurrence.last, clock);
  expect(bounds.last).toBeLessThan(window.t1);
  expect(mediaStatus(occurrence, bounds, window, 0)).toBe('FAIL');
});

test('P4D1-F03 queued visible delivery and invalid event clock retain uncertainty', async ({
  browser,
  baseURL,
}) => {
  const { host } = await pair(browser, baseURL, 2);
  await host.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    const older = new Event('visibilitychange');
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(older);
    document.dispatchEvent(new Event('visibilitychange'));
    const bad = new Event('pause');
    Object.defineProperty(bad, 'timeStamp', { value: Date.now() });
    document.querySelector('video').dispatchEvent(bad);
  });
  const read = await pageCommand(host.page, 'drain');
  expect(
    read.mediaEvents.filter(({ kind, uncertain }) => kind === 'visibilitychange' && uncertain),
  ).toHaveLength(2);
  expect(read.mediaEvents.some(({ kind, uncertain }) => kind === 'pause' && uncertain)).toBe(true);
});

test('P4D1-F05 reload invalidates the lease and observer installed on a live room is late', async ({
  browser,
  baseURL,
}) => {
  const { host } = await pair(browser, baseURL, 2);
  await pageCommand(host.page, 'dispose');
  await host.page.evaluate(installObserver, { offsets: OFFSETS, reactions: REACTIONS });
  expect(await pageCommand(host.page, 'pristine')).toBe(false);
  await host.page.reload();
  await expect(pageCommand(host.page, 'state')).rejects.toThrow();
});

test('P4D1-F05 current opposing roles must also prove the same authenticated application pair', async ({
  browser,
  baseURL,
}) => {
  const first = await pair(browser, baseURL, 2);
  const second = await pair(browser, baseURL, 2);
  const { build: sha } = await pageCommand(first.host.page, 'state');
  const options = { sha, executedBundles: [true, true] };
  expect(await verifyCurrentPair([first.host.page, first.guest.page], options)).toBe(true);
  expect(await verifyCurrentPair([first.host.page, second.guest.page], options)).toBe(false);
  expect(await verifyCurrentPair([first.guest.page, first.host.page], options)).toBe(false);
  expect(
    await verifyCurrentPair([first.host.page, first.guest.page], {
      ...options,
      sha: 'f'.repeat(40),
    }),
  ).toBe(false);
});

test('P4D1-F04 the browser seal excludes a live change after T2 and remains immutable', async ({
  browser,
  baseURL,
}) => {
  const { host, window } = await pair(browser, baseURL, 1);
  await host.page.locator('video').evaluate((video) => {
    video.playbackRate = 1.25;
    video.playbackRate = 1;
  });
  await waitUntil(window.t2 + 60);
  await host.page.locator('video').evaluate((video) => {
    video.playbackRate = 1.5;
    video.playbackRate = 1;
  });
  const sealed = await pageCommand(host.page, 'seal');
  expect(sealed.state).toBeNull();
  expect(sealed.mediaEvents.some(({ rate }) => rate === 1.25)).toBe(true);
  expect(sealed.mediaEvents.some(({ rate }) => rate === 1.5)).toBe(false);
  await host.page.locator('video').evaluate((video) => video.pause());
  expect(await pageCommand(host.page, 'seal')).toEqual(sealed);
  expect(await pageCommand(host.page, 'drain')).toBeNull();
});

test('a delayed real browser evaluation misses its slot and blocks only its own direction', async ({
  browser,
  baseURL,
}) => {
  const fixture = await pair(browser, baseURL, 3);
  const { window, peers, calibrations } = fixture;
  const observed = new Map();
  const dispatch = dispatcher({
    window,
    readClock: (side) => [...calibrations[side].values()].at(-1),
    evaluate: async (side, index, clock) => {
      if (index === 0) {
        await peers[side].page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 900)));
      }
      return pageCommand(peers[side].page, 'invoke', [index, clock]);
    },
    record: (slot, result) => observed.set(slot.index, result),
  });
  for (const slot of schedule(window).slice(0, 4)) {
    await waitUntil(slot.target);
    dispatch.offer(slot);
  }
  await expect.poll(() => observed.size).toBe(4);
  expect(observed.get(0)?.observation?.miss).toBe('late');
  expect(observed.get(2)?.miss).toBe('occupied');
  expect(observed.get(1)?.observation?.outcome).toBe('handed_off');
  expect(observed.get(3)?.observation?.outcome).toBe('handed_off');
  expect(dispatch.stop()).toBe(0);
});

test('P4D1-F02 distinguishes authorized chat from transient reaction suppression', async ({
  browser,
  baseURL,
}) => {
  const fixture = await pair(browser, baseURL, 5);
  const { guest } = fixture;
  await guest.page.evaluate(() => {
    const connection = window.rtcProbe.peerConnections.at(-1);
    Object.defineProperty(connection, 'connectionState', {
      configurable: true,
      value: 'disconnected',
    });
    connection.dispatchEvent(new Event('connectionstatechange'));
  });
  const results = await recordedSlots(fixture, 0, 2);
  expect(results.map(({ outcome }) => outcome)).toEqual(['handed_off', 'handed_off']);
  await expect
    .poll(() =>
      guest.page.evaluate(
        () =>
          window.rtcProbe.received.filter(({ type }) => type === 'CHAT' || type === 'REACTION')
            .length,
      ),
    )
    .toBe(2);
  const observed = await pageCommand(guest.page, 'drain');
  expect(observed.receipts.map(({ disposition }) => disposition)).toEqual([
    'dispatched',
    'interrupted',
  ]);
  expect(observed.state).toMatchObject({
    playing: true,
    ready: true,
    ownerChanges: 1,
    peerLosses: 0,
  });
  await guest.page.evaluate(() => {
    const connection = window.rtcProbe.peerConnections.at(-1);
    Object.defineProperty(connection, 'connectionState', {
      configurable: true,
      value: 'connected',
    });
    connection.dispatchEvent(new Event('connectionstatechange'));
    Reflect.deleteProperty(connection, 'connectionState');
  });
  expect(await pageCommand(guest.page, 'state')).toMatchObject({ usable: true, ownerChanges: 1 });
});

test('P4D1-F03 a real media error survives the next observer read', async ({
  browser,
  baseURL,
}) => {
  const fixture = await pair(browser, baseURL, 2);
  const { host, window, calibrations } = fixture;
  await host.page.locator('video').evaluate(async (video) => {
    const failed = new Promise((resolve) =>
      video.addEventListener('error', resolve, { once: true }),
    );
    const url = URL.createObjectURL(
      new Blob(['private malformed media fixture'], { type: 'video/mp4' }),
    );
    video.src = url;
    await failed;
    URL.revokeObjectURL(url);
  });
  const read = await pageCommand(host.page, 'drain');
  expect(
    read.mediaEvents.some(
      (event) =>
        event.kind === 'error' &&
        mediaStatus(
          event,
          collectorInterval(event.first, event.last, calibrations[0].get(event.clock)),
          window,
          0,
        ) === 'FAIL',
    ),
  ).toBe(true);
});
