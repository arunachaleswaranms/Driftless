import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test as base, type Browser, type Page } from '@playwright/test';
import { build, createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { parsePeerMessage, SIGNALING_PATH } from '@driftless/protocol';
import { expect, watchPage } from './support.ts';
import { SIGNALING_ORIGIN, withSignaling } from './signalingFixture.ts';
import {
  breakDataChannel,
  closePeers,
  CONNECTED_STATUS,
  createRoom,
  dropSignaling,
  EMPTY_STORAGE,
  expectConnected,
  join,
  openPeer,
  room,
  rtcState,
  status,
  storageSnapshot,
  type Peer,
} from './room-support.ts';
import {
  commands,
  commitSeek,
  matching,
  media,
  panel,
  paused,
  playing,
  ready,
  select,
} from './playback-support.ts';

const ATTACHMENT_TYPE = 'application/json';
const CHAT = 'phase4b-synthetic-plain-text-<fixture>';
let script: string;

const securityPolicy = "default-src 'self'; media-src 'self' blob:; object-src 'none'";
const markup =
  '<!doctype html><meta charset=utf-8><title>Driftless private test</title><div id=root></div><script defer src="/__phase4b_harness.js"></script>';

const test = base.extend<{ privateOrigin: string; pageProblems: string[] }>({
  privateOrigin: async ({ browserName }, exercise) => {
    if (browserName !== 'chromium') throw new Error('The private harness uses Chromium.');
    const server = await createServer({
      configFile: false,
      envDir: false,
      logLevel: 'error',
      server: {
        host: '127.0.0.1',
        port: 0,
        hmr: false,
        proxy: { [SIGNALING_PATH]: { target: SIGNALING_ORIGIN, ws: true, changeOrigin: false } },
      },
      plugins: [
        {
          name: 'phase4b-private-fixture',
          configureServer(vite) {
            vite.middlewares.use((request, response, next) => {
              if (request.url === '/') {
                response.writeHead(200, {
                  'Content-Type': 'text/html',
                  'Content-Security-Policy': securityPolicy,
                });
                response.end(markup);
              } else if (request.url === '/__phase4b_harness.js') {
                response.writeHead(200, { 'Content-Type': 'text/javascript' });
                response.end(script);
              } else if (request.url === '/favicon.ico') {
                response.writeHead(204).end();
              } else next();
            });
          },
        },
      ],
    });
    try {
      await server.listen();
      const address = server.httpServer?.address();
      if (address === null || address === undefined || typeof address === 'string') {
        throw new Error('Private harness origin unavailable.');
      }
      const origin = `http://127.0.0.1:${String(address.port)}`;
      await withSignaling(origin, () => exercise(origin));
    } finally {
      await server.close();
    }
  },
  pageProblems: async ({ page, baseURL }, exercise) => {
    const problems: string[] = [];
    watchPage(page, baseURL, problems);
    await exercise(problems);
    expect(problems).toEqual([]);
  },
});

test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    envDir: false,
    logLevel: 'error',
    plugins: [react()],
    define: {
      __DRIFTLESS_BUILD__: JSON.stringify('unversioned'),
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(new URL('./fixtures/social-harness.tsx', import.meta.url)),
        name: 'SocialHarness',
        formats: ['iife'],
      },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!output || !('output' in output))
    throw new Error('Test harness build did not emit a bundle.');
  const chunk = output.output.find((entry) => entry.type === 'chunk' && entry.isEntry);
  if (!chunk || chunk.type !== 'chunk') throw new Error('Test harness entry unavailable.');
  script = chunk.code;
});
test.afterEach(closePeers);

async function prepare(page: Page) {
  await page.addInitScript(() => {
    const send = Reflect.get(RTCDataChannel.prototype, 'send') as (data: unknown) => void;
    const native = { peak: 0, socialPeak: 0, socialBusyHandoffs: 0, binary: 0, clipboard: 0 };
    Object.defineProperty(window, 'phase4bNative', { value: native });
    Reflect.set(RTCDataChannel.prototype, 'send', function (this: RTCDataChannel, data: unknown) {
      const before = this.bufferedAmount;
      Reflect.apply(send, this, [data]);
      const after = this.bufferedAmount;
      native.peak = Math.max(native.peak, before, after);
      if (typeof data !== 'string') native.binary += 1;
      else if (/"type":"(?:CHAT|REACTION)"/.test(data)) {
        native.socialPeak = Math.max(native.socialPeak, after);
        if (before !== 0) native.socialBusyHandoffs += 1;
      }
    });
    const clipboard = navigator.clipboard;
    const write = clipboard.writeText.bind(clipboard);
    clipboard.writeText = (value) => {
      native.clipboard += 1;
      return write(value);
    };
  });
}

declare global {
  interface Window {
    phase4bNative: {
      peak: number;
      socialPeak: number;
      socialBusyHandoffs: number;
      binary: number;
      clipboard: number;
    };
  }
}

async function socialPair(browser: Browser, baseURL: string | undefined, problems: string[]) {
  const host = await openPeer(browser, baseURL, problems, prepare);
  const guest = await openPeer(browser, baseURL, problems, prepare);
  const invite = await createRoom(host);
  await join(guest, invite.roomId, invite.inviteSecret);
  await expectConnected(host, guest);
  return { host, guest, invite };
}

const snapshot = (peer: Peer) => peer.page.evaluate(() => window.phase4bSocial.getSnapshot());
const dispatches = (peer: Peer) => peer.page.evaluate(() => ({ ...window.phase4bDispatches }));
const sendChat = (peer: Peer, text = CHAT) =>
  peer.page.evaluate((value) => window.phase4bSocial.sendChat(value), text);

async function recovered(host: Peer, guest: Peer) {
  for (const peer of [host, guest]) {
    await expect(status(peer.page)).toHaveText(CONNECTED_STATUS);
  }
}

async function exchange(host: Peer, guest: Peer) {
  const peers = [host, guest];
  const before = await Promise.all(peers.map(dispatches));
  for (const peer of peers) {
    expect(await sendChat(peer)).toBe('handed_off');
    expect(await peer.page.evaluate(() => window.phase4bSocial.sendReaction('heart'))).toBe(
      'handed_off',
    );
  }
  for (const [index, peer] of peers.entries()) {
    const old = before[index];
    if (!old) throw new Error('Fixture counts unavailable.');
    await expect
      .poll(() => dispatches(peer))
      .toEqual({ CHAT: old.CHAT + 1, REACTION: old.REACTION + 1 });
  }
}

const wait = (delay: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, delay);
  });

async function profile(
  peer: Peer,
  role: 'host' | 'guest',
  mode: 'typical' | 'maximum',
  duration: number,
) {
  return peer.page.evaluate(
    async ({ role, mode, duration }) => {
      const reactions = ['thumbs_up', 'heart', 'laugh', 'surprise'] as const;
      const host = role === 'host';
      const spacing =
        mode === 'typical' ? { CHAT: 5000, REACTION: 2000 } : { CHAT: 1000, REACTION: 1000 };
      const offsets = { CHAT: host ? 100 : 350, REACTION: host ? 600 : 850 };
      const schedule = (['CHAT', 'REACTION'] as const)
        .flatMap((type) => {
          const slots: { type: typeof type; due: number; ordinal: number }[] = [];
          for (
            let due = offsets[type], ordinal = 0;
            due < duration;
            due += spacing[type], ordinal += 1
          ) {
            slots.push({ type, due, ordinal });
          }
          return slots;
        })
        .sort((a, b) => a.due - b.due);
      const count = () => ({
        scheduled: 0,
        missed: 0,
        handed: 0,
        rejected: { invalid: 0, busy: 0, limited: 0, unavailable: 0, native_failure: 0 },
      });
      const tally = { CHAT: count(), REACTION: count() };
      const start = performance.now() + 100;
      for (const slot of schedule) {
        const row = tally[slot.type];
        row.scheduled += 1;
        const due = start + slot.due;
        const delay = due - performance.now();
        if (delay > 0)
          await new Promise<void>((resolve) => {
            setTimeout(resolve, delay);
          });
        if (performance.now() - due > 100 || performance.now() >= start + duration) {
          row.missed += 1;
          continue;
        }
        const outcome =
          slot.type === 'CHAT'
            ? window.phase4bSocial.sendChat('"'.repeat(320))
            : window.phase4bSocial.sendReaction(
                reactions[slot.ordinal % reactions.length] ?? 'thumbs_up',
              );
        if (outcome === 'handed_off') row.handed += 1;
        else row.rejected[outcome] += 1;
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, Math.max(0, start + duration - performance.now()));
      });
      return tally;
    },
    { role, mode, duration },
  );
}

async function freshPeerUnderLoad(host: Peer, guest: Peer, mode: 'typical' | 'maximum') {
  await playing(host, guest);
  const work = Promise.all([
    profile(host, 'host', mode, 4000),
    profile(guest, 'guest', mode, 4000),
  ]);
  await wait(1150);
  const history = (await snapshot(host)).history;
  const generation = (await snapshot(host)).pairGeneration;
  const count = (await rtcState(host.page)).peerConnections.length;
  await breakDataChannel(guest);
  await expect.poll(async () => (await rtcState(host.page)).peerConnections.length).toBe(count + 1);
  await recovered(host, guest);
  const tally = await work;
  expect((await snapshot(host)).history.slice(0, history.length)).toEqual(history);
  expect((await snapshot(host)).pairGeneration).toBe(generation);
  for (const peer of [host, guest]) {
    expect(await media(peer).evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
    expect(await media(peer).evaluate((video: HTMLVideoElement) => video.playbackRate)).toBe(1);
    await expect(panel(peer).getByRole('button', { name: "I'm ready", exact: true })).toBeEnabled();
  }
  const beforeReady = await host.page.evaluate(() => window.rtcProbe.controlSends.length);
  await ready(host, guest);
  expect((await commands(host)).at(-1)).toMatchObject({ type: 'PAUSE', payload: { revision: 1 } });
  await expect
    .poll(async () => {
      const sends = await host.page.evaluate(
        (start) => window.rtcProbe.controlSends.slice(start).map(({ text }) => text),
        beforeReady,
      );
      for (const frame of sends) {
        const parsed = parsePeerMessage(frame);
        if (parsed.ok && parsed.message.type === 'SYNC') return parsed.message.payload;
      }
      return null;
    })
    .toMatchObject({ syncSequence: 1, clockOffsetMs: null, revision: 1, mode: 'paused' });
  return { tally, generation };
}

async function verifyPrivacy(peer: Peer) {
  expect(
    peer.requests.every(
      ({ method, url }) =>
        method === 'GET' &&
        !url.includes(CHAT) &&
        new URL(url).search === '' &&
        new URL(url).hash === '',
    ),
  ).toBe(true);
  expect(await storageSnapshot(peer.page)).toEqual(EMPTY_STORAGE);
  expect(await peer.context.cookies()).toHaveLength(0);
  expect(
    peer.frames.some(({ text }) => /"type":"(?:CHAT|REACTION)"/.test(text) || text.includes(CHAT)),
  ).toBe(false);
  const observations = await peer.page.evaluate(() => ({
    ...window.phase4bNative,
    media: window.rtcProbe.mediaCalls.length,
    maxWireBytes: Math.max(0, ...window.rtcProbe.controlSends.map(({ bytes }) => bytes)),
    channels: window.rtcProbe.channels.map(
      ({ label, ordered, maxRetransmits, maxPacketLifeTime }) =>
        label === 'driftless-control' &&
        ordered &&
        maxRetransmits === null &&
        maxPacketLifeTime === null,
    ),
  }));
  expect(observations).toMatchObject({ socialBusyHandoffs: 0, binary: 0, clipboard: 0, media: 0 });
  expect(observations.maxWireBytes).toBeLessThanOrEqual(1024);
  expect(observations.socialPeak).toBeLessThanOrEqual(899);
  expect(observations.channels.every(Boolean)).toBe(true);
  return observations;
}

test('typed social is bidirectional before media, across mismatch, at Ready and under a 60-second typical profile', async ({
  browser,
  privateOrigin,
  pageProblems,
}, testInfo) => {
  test.setTimeout(150_000);
  const { host, guest } = await socialPair(browser, privateOrigin, pageProblems);
  await exchange(host, guest);
  await select(host);
  const webm = readFileSync(new URL('./media/synthetic-256x144-6s.webm', import.meta.url));
  await guest.page
    .locator('input[type=file]')
    .setInputFiles({ name: 'mismatch.webm', mimeType: 'video/webm', buffer: webm });
  await expect(panel(guest).getByText('Media does not match.', { exact: true })).toBeVisible();
  await wait(1200);
  await exchange(host, guest);
  await select(guest);
  await matching(host, guest);
  await wait(1200);
  await exchange(host, guest);
  await ready(host, guest);
  await wait(1200);
  await exchange(host, guest);
  await playing(host, guest);
  await wait(1200);
  const initial = await Promise.all([dispatches(host), dispatches(guest)]);
  const work = Promise.all([
    profile(host, 'host', 'typical', 60_000),
    profile(guest, 'guest', 'typical', 60_000),
  ]);
  await dropSignaling(host);
  await recovered(host, guest);
  await media(guest).evaluate((video: HTMLVideoElement) => {
    video.currentTime += 0.35;
  });
  await expect
    .poll(() => media(guest).evaluate((video: HTMLVideoElement) => video.playbackRate))
    .toBe(0.95);
  expect(await media(host).evaluate((video: HTMLVideoElement) => video.playbackRate)).toBe(1);
  await paused(host, guest);
  await dropSignaling(guest);
  await recovered(host, guest);
  await commitSeek(host, guest, 2000, true);
  const tally = await work;
  const final = await Promise.all([dispatches(host), dispatches(guest)]);
  for (const [index, peer] of [host, guest].entries()) {
    const sent = tally[1 - index];
    const first = initial[index];
    const last = final[index];
    if (!sent || !first || !last) throw new Error('Profile accounting incomplete.');
    expect(sent.CHAT.scheduled).toBe(12);
    expect(sent.REACTION.scheduled).toBe(30);
    expect(sent.CHAT.handed).toBeGreaterThanOrEqual(11);
    expect(sent.REACTION.handed).toBeGreaterThanOrEqual(29);
    expect(last.CHAT - first.CHAT).toBe(sent.CHAT.handed);
    expect(last.REACTION - first.REACTION).toBe(sent.REACTION.handed);
    expect((await snapshot(peer)).quotaDrops).toEqual({ CHAT: 0, REACTION: 0 });
    expect((await rtcState(peer.page)).peerConnections).toHaveLength(1);
    expect(peer.sockets).toHaveLength(2);
  }
  expect(await commands(guest)).toEqual([]);
  const loadedRecovery = await freshPeerUnderLoad(host, guest, 'typical');
  await testInfo.attach('typical-fixture', {
    contentType: ATTACHMENT_TYPE,
    body: JSON.stringify({
      durationMs: 60_000,
      tally,
      initial,
      final,
      loadedRecovery,
      native: await Promise.all([verifyPrivacy(host), verifyPrivacy(guest)]),
    }),
  });
});

test('maximum social profile carries legal host commands and preserves history across fresh peer and replacement', async ({
  browser,
  privateOrigin,
  pageProblems,
}, testInfo) => {
  test.setTimeout(100_000);
  const { host, guest, invite } = await socialPair(browser, privateOrigin, pageProblems);
  await select(host);
  await select(guest);
  await ready(host, guest);
  const work = Promise.all([
    profile(host, 'host', 'maximum', 16_000),
    profile(guest, 'guest', 'maximum', 16_000),
  ]);
  for (let cycle = 1; cycle <= 4; cycle += 1) {
    await playing(host, guest);
    await paused(host, guest);
    await commitSeek(host, guest, cycle * 500, true);
  }
  const beforeReadyReset = await commands(host);
  expect(beforeReadyReset.slice(-12).map(({ type }) => type)).toEqual(
    Array.from({ length: 4 }, () => ['PLAY', 'PAUSE', 'SEEK']).flat(),
  );
  await dropSignaling(host);
  await recovered(host, guest);
  await dropSignaling(guest);
  await recovered(host, guest);
  const tally = await work;
  for (const [index, peer] of [host, guest].entries()) {
    const other = tally[1 - index];
    if (!other) throw new Error('Profile accounting incomplete.');
    await expect
      .poll(() => dispatches(peer))
      .toEqual({ CHAT: other.CHAT.handed, REACTION: other.REACTION.handed });
    expect(other.CHAT.handed).toBeGreaterThanOrEqual(14);
    expect(other.REACTION.handed).toBeGreaterThanOrEqual(14);
    expect((await snapshot(peer)).quotaDrops).toEqual({ CHAT: 0, REACTION: 0 });
    expect((await rtcState(peer.page)).peerConnections).toHaveLength(1);
  }
  await wait(1200);
  const loadedRecovery = await freshPeerUnderLoad(host, guest, 'maximum');
  const { generation } = loadedRecovery;
  expect(
    await guest.page.evaluate(
      () => window.rtcProbe.sent.filter(({ type }) => type === 'CHAT').length,
    ),
  ).toBe(tally[1].CHAT.handed + loadedRecovery.tally[1].CHAT.handed);
  await wait(1200);
  await exchange(host, guest);
  await room(guest.page).getByRole('button', { name: 'Leave room' }).click();
  await expect.poll(async () => (await snapshot(host)).history.length).toBe(0);
  await join(guest, invite.roomId, invite.inviteSecret);
  await expectConnected(host, guest);
  expect((await snapshot(host)).pairGeneration).toBeGreaterThan(generation);
  expect((await snapshot(guest)).history).toEqual([]);
  await exchange(host, guest);
  const native = await Promise.all([verifyPrivacy(host), verifyPrivacy(guest)]);
  await guest.page.reload();
  await expect.poll(async () => (await snapshot(guest)).history.length).toBe(0);
  await expect(status(guest.page)).toHaveText('Not in a room.');
  await testInfo.attach('maximum-fixture', {
    contentType: ATTACHMENT_TYPE,
    body: JSON.stringify({
      durationMs: 16_000,
      tally,
      loadedRecovery,
      commandTypes: beforeReadyReset.slice(-12).map(({ type }) => type),
      native,
    }),
  });
});

test('production preview contains no typed social test bridge', async ({ page }) => {
  await page.goto('/');
  expect(await page.evaluate(() => Object.hasOwn(window, 'phase4bSocial'))).toBe(false);
  expect(await page.evaluate(() => Object.hasOwn(window, 'phase4bDispatches'))).toBe(false);
});

test('the live v2 peer frames remain within the actual transport ceiling', async ({
  browser,
  privateOrigin,
  pageProblems,
}) => {
  const { host, guest } = await socialPair(browser, privateOrigin, pageProblems);
  expect(await sendChat(host, '"'.repeat(320))).toBe('handed_off');
  expect(await sendChat(guest, '🙂'.repeat(80))).toBe('handed_off');
  for (const peer of [host, guest]) {
    const sent = await peer.page.evaluate(() => window.rtcProbe.controlSends);
    for (const frame of sent) {
      expect(frame.bytes).toBeLessThanOrEqual(1024);
      expect(parsePeerMessage(frame.text).ok).toBe(true);
    }
    expect((await verifyPrivacy(peer)).channels).toHaveLength(1);
  }
});

test('compressed typed arrivals and transient RTC callbacks preserve the active Ready cycle', async ({
  browser,
  privateOrigin,
  pageProblems,
}, testInfo) => {
  test.setTimeout(45_000);
  const { host, guest } = await socialPair(browser, privateOrigin, pageProblems);
  await select(host);
  await select(guest);
  await ready(host, guest);
  await playing(host, guest);
  const authorityBefore = await commands(host);
  const guestBefore = await dispatches(guest);
  // Hold native events at the receiver boundary. Preserve their original order
  // and release them through the real PeerSession callback.
  await guest.page.evaluate(() => {
    const channel = window.rtcProbe.channels.at(-1);
    const deliver = channel?.onmessage;
    if (!channel || !deliver) throw new Error('Current receive callback unavailable.');
    const frames: MessageEvent[] = [];
    channel.onmessage = (event) => {
      if (frames.length === 32) throw new Error('Controlled compression fixture overflow.');
      frames.push(event);
    };
    window.phase4bRelease = () => {
      channel.onmessage = deliver;
      for (const frame of frames) deliver.call(channel, frame);
      return frames.length;
    };
  });
  const sent = await host.page.evaluate(async () => {
    const channel = window.rtcProbe.channels.at(-1);
    if (!channel) throw new Error('Current send channel unavailable.');
    const delay = (ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      });
    const admit = async (family: 'CHAT' | 'REACTION') => {
      const until = performance.now() + 150;
      while (channel.bufferedAmount !== 0 && performance.now() < until) await delay(1);
      return family === 'CHAT'
        ? window.phase4bSocial.sendChat('compressed fixture')
        : window.phase4bSocial.sendReaction('laugh');
    };
    const outcomes = [];
    for (const family of ['CHAT', 'CHAT', 'REACTION'] as const) outcomes.push(await admit(family));
    await delay(520);
    outcomes.push(await admit('REACTION'));
    await delay(520);
    outcomes.push(await admit('CHAT'));
    return outcomes;
  });
  expect(sent).toEqual(Array.from({ length: 5 }, () => 'handed_off'));
  const arrivals = await guest.page.evaluate(() => window.phase4bRelease());
  expect(arrivals).toBeGreaterThanOrEqual(5);
  await expect
    .poll(() => dispatches(guest))
    .toEqual({
      CHAT: guestBefore.CHAT + 2,
      REACTION: guestBefore.REACTION + 1,
    });
  expect((await snapshot(guest)).quotaDrops).toEqual({ CHAT: 1, REACTION: 1 });
  expect(await commands(host)).toEqual(authorityBefore);
  expect(await commands(guest)).toEqual([]);
  for (const peer of [host, guest]) {
    await expect(
      panel(peer).getByText('Both participants are ready.', { exact: true }),
    ).toBeVisible();
    expect((await rtcState(peer.page)).peerConnections).toHaveLength(1);
  }

  const nativeConnection = async (peer: Peer, state: 'connected' | 'disconnected') =>
    peer.page.evaluate((next) => {
      const connection = window.rtcProbe.peerConnections.at(-1);
      if (!connection) throw new Error('Current connection unavailable.');
      Object.defineProperty(connection, 'connectionState', { configurable: true, value: next });
      connection.dispatchEvent(new Event('connectionstatechange'));
      if (next === 'connected') Reflect.deleteProperty(connection, 'connectionState');
    }, state);
  for (const [receiver, sender] of [
    [host, guest],
    [guest, host],
  ] as const) {
    const before = await dispatches(receiver);
    const nativeReactions = () =>
      receiver.page.evaluate(
        () => window.rtcProbe.received.filter(({ type }) => type === 'REACTION').length,
      );
    const received = await nativeReactions();
    await nativeConnection(receiver, 'disconnected');
    expect((await snapshot(receiver)).available).toBe(false);
    expect((await snapshot(receiver)).reactions).toEqual([]);
    expect(await sendChat(receiver)).toBe('unavailable');
    expect(await sendChat(sender)).toBe('handed_off');
    expect(await sender.page.evaluate(() => window.phase4bSocial.sendReaction('surprise'))).toBe(
      'handed_off',
    );
    await expect
      .poll(() => dispatches(receiver))
      .toEqual({
        CHAT: before.CHAT + 1,
        REACTION: before.REACTION,
      });
    await expect.poll(nativeReactions).toBe(received + 1);
    await nativeConnection(receiver, 'connected');
    expect((await snapshot(receiver)).available).toBe(true);
    await wait(1200);
  }
  await expectConnected(host, guest);
  expect((await snapshot(host)).available).toBe(true);
  expect(await commands(host)).toEqual(authorityBefore);
  expect((await rtcState(host.page)).peerConnections).toHaveLength(1);
  await paused(host, guest);
  const loadedRecovery = await freshPeerUnderLoad(host, guest, 'maximum');
  await testInfo.attach('controlled-arrival-fixture', {
    contentType: ATTACHMENT_TYPE,
    body: JSON.stringify({
      arrivals,
      socialHandoffs: 5,
      socialDispatches: 3,
      socialQuotaDrops: 2,
      transientIncomingChat: 2,
      transientIgnoredReactions: 2,
      replacementsDuringTransient: 0,
      loadedRecovery,
      native: await Promise.all([verifyPrivacy(host), verifyPrivacy(guest)]),
    }),
  });
});

declare global {
  interface Window {
    phase4bRelease: () => number;
  }
}
