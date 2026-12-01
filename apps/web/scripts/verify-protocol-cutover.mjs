// Private compatibility check. The v1 executable is built from the exact
// approved baseline in a temporary directory with the existing dependencies.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const baseline = '20fe6a3cdfcc058d33268b3c3668d2a3abbbf67f';
const baselineTree = '4df290b6028f862934dca0b3028a51f158a18152';
const temp = mkdtempSync(join(tmpdir(), 'driftless-v1-'));
const dependencies = join(root, 'node_modules');
const type = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function buildBaseline() {
  const git = (args, options) => execFileSync('git', args, { cwd: root, ...options });
  assert.equal(git(['rev-parse', baseline + '^{tree}'], { encoding: 'utf8' }).trim(), baselineTree);
  const archive = join(temp, 'baseline.tar');
  git(['archive', '--output', archive, baseline]);
  execFileSync('tar', ['-xf', archive, '-C', temp]);
  mkdirSync(join(temp, 'node_modules', '@driftless'), { recursive: true });
  for (const name of readdirSync(dependencies)) {
    if (name === '@driftless' || name.startsWith('.vite')) continue;
    symlinkSync(join(dependencies, name), join(temp, 'node_modules', name));
  }
  for (const name of [
    'packages/protocol',
    'packages/sync-engine',
    'services/signaling',
    'apps/web',
  ]) {
    symlinkSync(join(temp, name), join(temp, 'node_modules', '@driftless', basename(name)));
  }
  execFileSync('npm', ['run', 'build'], { cwd: temp, stdio: 'inherit' });
}

async function start(clientRoot, serviceRoot) {
  const path = join(serviceRoot, 'services/signaling/dist/server.js');
  const { createSignalingServer } = await import(pathToFileURL(path).href);
  const assets = join(clientRoot, 'apps/web/dist');
  const sockets = new Set();
  const edge = createServer((req, response) => {
    const url = new URL(req.url, 'http://localhost');
    const file = resolve(assets, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(assets + sep)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = readFileSync(file);
      response.writeHead(200, {
        'Content-Type': type[extname(file)] ?? 'application/octet-stream',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  edge.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  edge.listen(0, '127.0.0.1');
  await once(edge, 'listening');
  const origin = 'http://127.0.0.1:' + edge.address().port;
  const service = createSignalingServer({
    host: '127.0.0.1',
    port: 0,
    allowedOrigins: [origin],
    roomTtlMs: 60_000,
  });
  const target = await service.start();
  edge.on('upgrade', (incoming, downstream, head) => {
    const upstream = request({
      host: '127.0.0.1',
      port: target.port,
      path: incoming.url,
      headers: incoming.headers,
    });
    downstream.on('error', () => upstream.destroy());
    upstream.on('error', () => downstream.destroy());
    upstream.on('response', (response) => {
      response.resume();
      downstream.end(
        'HTTP/1.1 ' +
          response.statusCode +
          ' Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
      );
    });
    upstream.on('upgrade', (response, socket, data) => {
      downstream.once('close', () => socket.destroy());
      socket.once('close', () => downstream.destroy());
      socket.on('error', () => downstream.destroy());
      const headers = [];
      for (let index = 0; index < response.rawHeaders.length; index += 2) {
        headers.push(response.rawHeaders[index] + ': ' + response.rawHeaders[index + 1]);
      }
      downstream.write('HTTP/1.1 101 Switching Protocols\r\n' + headers.join('\r\n') + '\r\n\r\n');
      if (data.length) downstream.write(data);
      if (head.length) socket.write(head);
      socket.pipe(downstream);
      downstream.pipe(socket);
    });
    upstream.end();
  });
  return {
    origin,
    service,
    async close() {
      await service.stop();
      for (const socket of sockets) socket.destroy();
      await new Promise((finish) => {
        edge.close(finish);
      });
    },
  };
}

function upgradeStatus(origin, path) {
  return new Promise((finish, reject) => {
    const connection = request(new URL(path, origin), {
      headers: {
        Origin: origin,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'MDEyMzQ1Njc4OWFiY2RlZg==',
      },
    });
    connection.on('response', (response) => {
      response.resume();
      finish(response.statusCode);
    });
    connection.on('upgrade', (response, socket) => {
      socket.destroy();
      finish(response.statusCode);
    });
    connection.on('error', reject);
    connection.end();
  });
}

async function pageAt(browser, origin) {
  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();
  await page.addInitScript(() => {
    globalThis.compatWire = { hello: null, channel: null };
    const send = globalThis.RTCDataChannel.prototype.send;
    globalThis.RTCDataChannel.prototype.send = function (data) {
      if (typeof data === 'string' && JSON.parse(data).type === 'PEER_HELLO') {
        globalThis.compatWire.hello = data;
        globalThis.compatWire.channel = this;
      }
      Reflect.apply(send, this, [data]);
    };
  });
  await page.goto('/');
  return page;
}

async function admit(browser, edge, version) {
  const host = await pageAt(browser, edge.origin);
  const guest = await pageAt(browser, edge.origin);
  await host.getByRole('button', { name: 'Create room' }).click();
  const invite = host.getByRole('group', { name: 'Invite' });
  await invite.getByRole('button', { name: 'Show invite secret' }).click();
  const secret = await invite
    .locator('dt', { hasText: 'Invite secret' })
    .locator('+ dd code')
    .textContent();
  const roomId = await invite
    .locator('dt', { hasText: 'Room ID' })
    .locator('+ dd code')
    .textContent();
  await guest.getByLabel('Room ID').fill(roomId);
  await guest.getByLabel('Invite secret').fill(secret);
  await guest.getByRole('button', { name: 'Join room' }).click();
  for (const page of [host, guest]) {
    const status =
      version === 1 ? 'Peer data channel is connected.' : 'Connected to the other participant.';
    await page.getByText(status, { exact: true }).waitFor();
  }
  assert.equal(edge.service.roomCount, 1);
  return { host, guest, roomId, secret };
}

async function mixed(browser, clientRoot, serverRoot, expectedPath, expectedStatus) {
  const edge = await start(clientRoot, serverRoot);
  try {
    const page = await pageAt(browser, edge.origin);
    const paths = [];
    page.on('websocket', (socket) => {
      paths.push(new URL(socket.url()).pathname);
    });
    await page.getByRole('button', { name: 'Create room' }).click();
    await page
      .getByText('Could not connect to the room service. Try again.', { exact: true })
      .waitFor();
    assert.deepEqual(paths, [expectedPath]);
    assert.equal(edge.service.roomCount, 0);
    assert.equal(edge.service.connectionCount, 0);
    assert.equal(await upgradeStatus(edge.origin, expectedPath), expectedStatus);
    await page.context().close();
  } finally {
    await edge.close();
  }
}

async function inject(page, oldHello) {
  await page.evaluate((hello) => {
    const channel = globalThis.compatWire.channel;
    if (!channel) throw new Error('Current native control channel unavailable.');
    globalThis.compatFailedChannel = channel;
    channel.send(hello);
  }, oldHello);
  await page.waitForFunction(() => globalThis.compatFailedChannel?.readyState === 'closed');
}

try {
  buildBaseline();
  const browser = await chromium.launch({ timeout: 20_000 });
  try {
    await mixed(browser, temp, root, '/v1/signaling', 426);
    await mixed(browser, root, temp, '/v2/signaling', 404);
    const old = await start(temp, temp);
    const next = await start(root, root);
    try {
      const oldPair = await admit(browser, old, 1);
      const newPair = await admit(browser, next, 2);
      const oldHello = await oldPair.guest.evaluate(() => globalThis.compatWire.hello);
      const newHello = await newPair.guest.evaluate(() => globalThis.compatWire.hello);
      assert.equal(JSON.parse(oldHello).protocolVersion, 1);
      assert.equal(JSON.parse(newHello).protocolVersion, 2);
      await inject(oldPair.guest, newHello);
      await inject(newPair.guest, oldHello);
      await newPair.host
        .getByText('This version cannot connect. Reload Driftless and try again.', { exact: true })
        .waitFor();
      await oldPair.host.context().close();
      await oldPair.guest.context().close();
      await newPair.host.context().close();
      await newPair.guest.context().close();
    } finally {
      await old.close();
      await next.close();
    }
    assert.equal(old.service.roomCount, 0);
    assert.equal(next.service.roomCount, 0);
    const rollback = await start(temp, temp);
    try {
      assert.equal(rollback.service.roomCount, 0);
      await admit(browser, rollback, 1);
    } finally {
      await rollback.close();
    }
    assert.equal(rollback.service.roomCount, 0);
    console.log(
      JSON.stringify({
        baseline,
        baselineTree,
        oldOld: 101,
        newNew: 101,
        oldNew: 426,
        newOld: 404,
        mixedBrowserNotice: 'CONNECT_FAILED',
        mixedMemberships: 0,
        mixedFallbacks: 0,
        oldToNewPeer: 'VERSION',
        newToOldPeer: 'PEER_CLOSED',
        pairedRollback: 'PASS',
      }),
    );
  } finally {
    await browser.close();
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
