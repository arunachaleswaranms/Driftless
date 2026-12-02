import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect } from '@playwright/test';
import { MAX_PEER_MESSAGE_BYTES, PEER_MESSAGE_TYPES } from '@driftless/protocol';
import { createSignalingServer } from '../../signaling/dist/server.js';
import { loadConfig } from '../../signaling/dist/config.js';
import { RtcConfigIssuer } from '../../signaling/dist/rtcConfig.js';
import { webArtifacts } from '../../../tools/qualification/phase4/provenance.mjs';
import { SECURITY_HEADERS, buildManifest } from '../static.mjs';
import { launchPrivateBrowser, peerControl, privateNetwork } from './browser-control.mjs';

const SIGNALING_PATH = '/v2/signaling';

async function directLoopback(distribution, exercise) {
  const files = buildManifest(distribution);
  const sockets = new Set();
  const preview = createServer((request, response) => {
    const name = request.url === '/' ? 'index.html' : request.url.slice(1);
    const types = {
      html: 'text/html',
      js: 'text/javascript',
      css: 'text/css',
      png: 'image/png',
      svg: 'image/svg+xml',
      webmanifest: 'application/manifest+json',
    };
    if (request.method !== 'GET' || !Object.hasOwn(files, name)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': types[name.split('.').at(-1)] });
    response.end(readFileSync(join(distribution, name)));
  });
  preview.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  preview.listen(0, '127.0.0.1');
  await once(preview, 'listening');
  const origin = 'http://127.0.0.1:' + preview.address().port;
  const settings = loadConfig({ NODE_ENV: 'development', SIGNALING_ALLOWED_ORIGINS: origin });
  assert.ok(settings.ok);
  const signaling = createSignalingServer({
    ...settings.config,
    port: 0,
    rtcConfig: new RtcConfigIssuer(settings.config.rtc),
  });
  try {
    const target = await signaling.start();
    preview.on('upgrade', (request, client, head) => {
      if (request.url !== SIGNALING_PATH || request.headers.origin !== origin || head.length) {
        client.destroy();
        return;
      }
      const upstream = createConnection(target.port, '127.0.0.1', () => {
        const headers = ['GET ' + SIGNALING_PATH + ' HTTP/1.1'];
        for (let i = 0; i < request.rawHeaders.length; i += 2)
          headers.push(request.rawHeaders[i] + ': ' + request.rawHeaders[i + 1]);
        upstream.write(headers.join('\r\n') + '\r\n\r\n');
        client.pipe(upstream).pipe(client);
      });
      upstream.on('error', () => client.destroy());
      client.on('error', () => upstream.destroy());
      client.once('close', () => upstream.destroy());
      upstream.once('close', () => client.destroy());
    });
    await exercise(origin);
  } finally {
    for (const socket of sockets) socket.destroy();
    await Promise.all([new Promise((done) => preview.close(done)), signaling.stop()]);
  }
}

async function withPendingPoolOccupied(origin, exercise) {
  const port = Number(new URL(origin).port);
  const held = [];
  function connect() {
    const socket = createConnection(port, '127.0.0.1');
    socket.on('error', () => socket.destroy());
    held.push(socket);
    return socket;
  }
  try {
    for (let group = 0; group < 8; group++) {
      await Promise.all(
        Array.from({ length: 16 }, () =>
          once(connect(), 'connect', { signal: AbortSignal.timeout(1200) }),
        ),
      );
    }
    const last = connect();
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Capacity refusal did not arrive')), 1200);
      last.once('close', () => {
        clearTimeout(timeout);
        resolve();
      });
    });
    assert.equal(held.filter((socket) => !socket.destroyed).length, 128);
    await exercise();
  } finally {
    for (const socket of held) socket.destroy();
  }
}

async function productSmoke(browser, origin, distribution, edge) {
  const downloads = buildManifest(distribution);
  const artifacts = await webArtifacts(distribution);
  const signaling = origin.replace(/^http/, 'ws') + SIGNALING_PATH;
  const syntheticChats = ['edge product smoke one', 'edge product smoke two', 'edge healthy pair'];
  const sockets = [];
  const uploads = [];
  const errors = [];
  const frames = [];
  const incoming = [];
  const views = [];
  const contexts = [];
  function frameType(payload) {
    if (typeof payload !== 'string') return 'binary';
    try {
      const type = JSON.parse(payload).type;
      return /^[A-Z_]{2,32}$/.test(type) ? type : 'invalid_type';
    } catch {
      return 'malformed';
    }
  }
  const connected =
    /^(Connected to the other participant\.|Peer connection restored\.|Peer reconnected\. Both participants need to select Ready again\.)$/;
  async function page() {
    const context = await browser.newContext({
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    contexts.push(context);
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(origin + '/')) return route.continue();
      uploads.push('off_origin');
      return route.abort();
    });
    const view = await context.newPage();
    view.on('pageerror', () => errors.push('page_error'));
    view.on('request', (item) => {
      if (!['GET', 'HEAD'].includes(item.method())) uploads.push('request_method');
    });
    view.on('websocket', (socket) => {
      sockets.push(socket.url());
      socket.on('framesent', ({ payload }) => {
        frames.push(frameType(payload));
        if (typeof payload === 'string' && syntheticChats.some((text) => payload.includes(text)))
          uploads.push('social_sentinel');
      });
      socket.on('framereceived', ({ payload }) => incoming.push(frameType(payload)));
    });
    await view.addInitScript(
      ({ allowed, limit }) => {
        window.__edgeSocket = undefined;
        window.__edgePeers = [];
        window.__edgeChannels = [];
        window.__edgeConnections = [];
        window.__edgePeerFrames = { count: 0, invalid: 0 };
        const Original = window.WebSocket;
        const NativePeer = window.RTCPeerConnection;
        function observeChannel(channel) {
          window.__edgeChannels.push(channel);
          const send = channel.send;
          channel.send = function (value) {
            window.__edgePeerFrames.count++;
            try {
              if (typeof value !== 'string' || new TextEncoder().encode(value).length > limit)
                throw new Error('Unexpected peer frame size or medium');
              const message = JSON.parse(value);
              if (message.protocolVersion !== 2 || !allowed.includes(message.type))
                throw new Error('Unexpected peer frame type');
            } catch {
              window.__edgePeerFrames.invalid++;
            }
            return send.call(this, value);
          };
          return channel;
        }
        window.WebSocket = class extends Original {
          constructor(...args) {
            super(...args);
            window.__edgeSocket = this;
          }
        };
        window.RTCPeerConnection = class extends NativePeer {
          constructor(...args) {
            super(...args);
            const item = {
              states: [],
              candidates: 0,
              candidateErrors: 0,
              iceServers: this.getConfiguration().iceServers.length,
            };
            window.__edgePeers.push(item);
            window.__edgeConnections.push(this);
            const create = this.createDataChannel.bind(this);
            this.createDataChannel = (...params) => observeChannel(create(...params));
            this.addEventListener('datachannel', ({ channel }) => observeChannel(channel));
            this.addEventListener('icecandidate', (event) => {
              if (event.candidate) item.candidates++;
            });
            this.addEventListener('icecandidateerror', () => {
              item.candidateErrors++;
            });
            this.addEventListener('connectionstatechange', () =>
              item.states.push(this.connectionState),
            );
          }
        };
      },
      { allowed: PEER_MESSAGE_TYPES, limit: MAX_PEER_MESSAGE_BYTES },
    );
    views.push(view);
    const cdp = await context.newCDPSession(view);
    const scripts = [];
    cdp.on('Debugger.scriptParsed', ({ url, scriptId }) => {
      if (url === origin + artifacts.entry) scripts.push(scriptId);
    });
    await cdp.send('Debugger.enable');
    const loaded = await view.goto(origin);
    assert.equal(loaded.status(), 200);
    assert.equal(scripts.length, 1);
    const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId: scripts[0] });
    assert.equal(createHash('sha256').update(scriptSource).digest('hex'), artifacts.bundle);
    await cdp.detach();
    assert.equal(
      createHash('sha256')
        .update(await loaded.body())
        .digest('hex'),
      downloads['index.html'],
    );
    if (edge) {
      for (const header of SECURITY_HEADERS) {
        const [name, ...value] = header.split(': ');
        assert.equal(loaded.headers()[name.toLowerCase()], value.join(': '));
      }
    }
    assert.equal(await view.evaluate(() => isSecureContext), true);
    await view.waitForFunction(() =>
      navigator.serviceWorker.getRegistration().then((value) => Boolean(value?.active)),
    );
    if (views.length === 1) {
      for (const [name, expected] of Object.entries(downloads)) {
        const fetched = await view.evaluate(async (path) => {
          const response = await fetch('/' + path, { cache: 'no-store' });
          const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
          return {
            status: response.status,
            hash: Array.from(new Uint8Array(digest), (item) =>
              item.toString(16).padStart(2, '0'),
            ).join(''),
            cache: response.headers.get('Cache-Control'),
          };
        }, name);
        assert.equal(fetched.status, 200);
        assert.equal(fetched.hash, expected);
        if (edge)
          assert.equal(
            fetched.cache,
            name.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
          );
      }
    }
    return view;
  }
  let stage = 'load';
  try {
    const host = await page();
    const guest = await page();
    stage = 'create';
    await host.getByRole('button', { name: 'Create room' }).click();
    await expect(host.getByText('Waiting for a guest.')).toBeVisible();
    const invite = host.getByRole('group', { name: 'Invite' });
    const id = await invite
      .locator('dt', { hasText: 'Room ID' })
      .locator('+ dd code')
      .textContent();
    const reveal = invite.getByRole('button', { name: 'Show invite secret' });
    await reveal.click();
    const secret = await invite
      .locator('dt', { hasText: 'Invite secret' })
      .locator('+ dd code')
      .textContent();
    await reveal.click();
    async function join(value) {
      const room = guest.getByRole('region', { name: 'Room' });
      await room.getByLabel('Room ID').fill(id);
      await room.getByLabel('Invite secret').fill(value);
      await room.getByRole('button', { name: 'Join room' }).click();
    }
    stage = 'wrong-invite';
    await join((secret[0] === 'A' ? 'B' : 'A') + secret.slice(1));
    await expect(guest.getByText(/Could not join this room/)).toBeVisible();
    assert.equal(await guest.evaluate(() => window.__edgeConnections.length), 0);
    await expect(host.getByText('Waiting for a guest.')).toBeVisible();
    stage = 'join-and-peer';
    await join(secret);
    for (const [view, role] of [
      [host, 'Host'],
      [guest, 'Guest'],
    ]) {
      await expect(view.getByText(connected)).toBeVisible({
        timeout: 20_000,
      });
      await expect(view.getByText('Chat and reactions are available.')).toBeVisible();
      await expect(view.locator('dt', { hasText: 'Your role' }).locator('+ dd')).toHaveText(role);
      await view.waitForFunction(() =>
        window.__edgeChannels.some((channel) => channel.readyState === 'open'),
      );
    }
    const paths = await Promise.all(
      [host, guest].map((view) =>
        view.evaluate(async () => {
          const peer = window.__edgeConnections.at(-1);
          const stats = await peer.getStats();
          const transport = [...stats.values()].find(
            (value) => value.type === 'transport' && value.selectedCandidatePairId,
          );
          const pair = stats.get(transport?.selectedCandidatePairId);
          return [
            peer.iceConnectionState,
            stats.get(pair?.localCandidateId)?.candidateType,
            stats.get(pair?.remoteCandidateId)?.candidateType,
            stats.get(pair?.localCandidateId)?.protocol,
          ];
        }),
      ),
    );
    for (const [ice, local, remote, transport] of paths) {
      assert.ok(['connected', 'completed'].includes(ice));
      assert.deepEqual([local, remote, transport], ['host', 'host', 'udp']);
    }
    stage = 'chat';
    for (const [sender, receiver, text] of [
      [host, guest, syntheticChats[0]],
      [guest, host, syntheticChats[1]],
    ]) {
      await sender.getByLabel('Message', { exact: true }).fill(text);
      await sender.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(receiver.getByText(text, { exact: true })).toBeVisible();
    }
    stage = 'reactions';
    for (const [i, name] of ['Thumbs up', 'Heart', 'Laugh', 'Surprise'].entries()) {
      const [sender, receiver] = i < 2 ? [host, guest] : [guest, host];
      const picker = sender.getByRole('button', { name: 'Reactions', exact: true });
      if ((await picker.getAttribute('aria-expanded')) !== 'true') await picker.click();
      await sender
        .getByRole('group', { name: 'Choose a reaction' })
        .getByRole('button', { name })
        .click();
      await expect(receiver.getByRole('list', { name: 'Active reactions' })).toContainText(name);
      await delay(550);
    }
    stage = 'local-sync';
    const media = readFileSync('apps/web/e2e/media/synthetic-320x180-8s-h264-aac.mp4');
    for (const view of [host, guest]) {
      await view.locator('input[type=file]').setInputFiles({
        name: 'fixture.mp4',
        mimeType: 'video/mp4',
        buffer: media,
      });
    }
    for (const view of [host, guest]) {
      const ready = view.getByRole('button', { name: "I'm ready", exact: true });
      await expect(ready).toBeEnabled({ timeout: 15_000 });
      await ready.click();
    }
    for (const view of [host, guest])
      await expect(view.getByText('Both participants are ready.', { exact: true })).toBeVisible();
    const localSync = host.getByRole('region', { name: 'Local Sync setup' });
    await localSync.getByRole('button', { name: 'Play', exact: true }).click();
    for (const view of [host, guest])
      await view.waitForFunction(() => !document.querySelector('video').paused);
    await localSync.getByRole('button', { name: 'Pause', exact: true }).click();
    for (const view of [host, guest])
      await view.waitForFunction(() => document.querySelector('video').paused);

    if (edge) {
      stage = 'healthy-pair-under-pending-cap';
      await withPendingPoolOccupied(origin, async () => {
        await host.getByLabel('Message', { exact: true }).fill(syntheticChats[2]);
        await host.getByRole('button', { name: 'Send', exact: true }).click();
        await expect(guest.getByText(syntheticChats[2], { exact: true })).toBeVisible({
          timeout: 2000,
        });
        await expect(host.getByText('Both participants are ready.', { exact: true })).toBeVisible({
          timeout: 1000,
        });
      });
      await expect
        .poll(
          () =>
            host.evaluate(() =>
              fetch('/healthz', { cache: 'no-store' }).then(
                (value) => value.status,
                () => 0,
              ),
            ),
          { timeout: 6500 },
        )
        .toBe(200);
    }

    stage = 'recovery';
    await host.evaluate(() => {
      window.__beforeSocket = window.__edgeSocket;
      window.__edgeSocket.close();
    });
    await host.waitForFunction(
      () => window.__edgeSocket !== window.__beforeSocket && window.__edgeSocket?.readyState === 1,
    );
    await expect(host.getByText(connected)).toBeVisible();
    await expect(host.getByText('Both participants are ready.', { exact: true })).toBeVisible();
    for (const view of [host, guest])
      assert.deepEqual(
        await view.evaluate(() => [
          window.__edgeConnections.length,
          window.__edgeChannels.filter((channel) => channel.readyState === 'open').length,
          window.__edgePeers.every((peer) => peer.iceServers === 0),
        ]),
        [1, 1, true],
      );
    stage = 'diagnostics';
    await host.getByText('Connection diagnostics', { exact: true }).click();
    await host.getByRole('button', { name: 'Copy diagnostics' }).click();
    await expect(host.getByText('Copied the diagnostics.')).toBeVisible();
    const copied = await host.evaluate(() => navigator.clipboard.readText());
    const privacyValues = [id, secret, ...syntheticChats, 'fixture.mp4'];
    assert.ok(privacyValues.every((value) => !copied.includes(value)));
    for (const view of [host, guest]) {
      const observed = await view.evaluate(() => window.__edgePeerFrames);
      assert.ok(observed.count > 0);
      assert.equal(observed.invalid, 0);
      assert.deepEqual(
        await view.evaluate(async () => [
          localStorage.length,
          sessionStorage.length,
          (await indexedDB.databases()).length,
          (await caches.keys()).length,
        ]),
        [0, 0, 0, 0],
      );
    }
    assert.ok(sockets.length >= 2);
    assert.ok(sockets.every((url) => url === signaling));
    assert.ok(
      !frames.some((kind) =>
        ['binary', 'malformed', 'CHAT', 'REACTION', 'PLAY', 'SYNC'].includes(kind),
      ),
    );
    assert.deepEqual(uploads, []);
    assert.deepEqual(errors, []);
    stage = 'leave';
    await guest.getByRole('button', { name: 'Leave room' }).click();
    await expect(guest.getByRole('button', { name: 'Create room' })).toBeVisible();
    await host.getByRole('button', { name: 'Leave room' }).click();
    console.log(
      JSON.stringify({
        product: 'passed',
        stage: edge ? 'C trusted Unix TLS edge' : 'B direct-loopback',
        chromium: browser.version(),
        privateCertificateSpki: edge,
        room: true,
        reactions: 4,
        localSync: true,
        recovery: true,
        protectedPairAtPendingCap: edge,
        diagnostics: true,
        distribution: artifacts.dist,
        executedModule: artifacts.bundle,
        worker: artifacts.worker,
        paths,
      }),
    );
  } catch {
    const peerCounts = await Promise.all(
      views.map((view) => view.evaluate(() => window.__edgePeers)),
    );
    const safeTypes = [
      'HELLO',
      'CREATE',
      'CREATED',
      'JOIN',
      'JOINED',
      'RTC_CONFIG',
      'RTC_CONFIG_REQUEST',
      'OFFER',
      'ANSWER',
      'ICE_CANDIDATE',
      'ICE_COMPLETE',
      'PEER_JOINED',
      'ERROR',
      'binary',
      'malformed',
    ];
    const counts = (items) =>
      Object.fromEntries(
        safeTypes.map((item) => [item, items.filter((type) => type === item).length]),
      );
    console.log(
      JSON.stringify({
        product: edge ? 'C trusted Unix TLS edge' : 'B direct-loopback',
        fixtureStage: stage,
        outgoing: counts(frames),
        incoming: counts(incoming),
        peerCounts,
      }),
    );
    throw new Error(`Private browser smoke failed in ${stage}`);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

const [edgeOrigin, certificate, distributionArg] = process.argv.slice(2);
const endpoint = new URL(edgeOrigin);
assert.equal(endpoint.protocol, 'https:');
assert.ok(['localhost', '127.0.0.1'].includes(endpoint.hostname));
assert.equal(endpoint.origin, edgeOrigin);
const distribution = resolve(distributionArg);
const network = await privateNetwork();
assert.equal(network.defaultIPv4, 'link-only without gateway');
const spki = new X509Certificate(readFileSync(certificate)).publicKey.export({
  type: 'spki',
  format: 'der',
});
const fingerprint = createHash('sha256').update(spki).digest('base64');
const browser = await launchPrivateBrowser('chromium', [
  '--ignore-certificate-errors-spki-list=' + fingerprint,
]);
try {
  const control = await peerControl(browser);
  console.log(JSON.stringify({ stage: 'A native WebRTC control', network, ...control }));
  assert.equal(control.bidirectional, true);
  await directLoopback(distribution, (origin) =>
    productSmoke(browser, origin, distribution, false),
  );
  await productSmoke(browser, edgeOrigin, distribution, true);
} finally {
  await browser.close();
}
