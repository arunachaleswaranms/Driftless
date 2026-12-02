import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, connect as tcpConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { TLSSocket, connect } from 'node:tls';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket, WebSocketServer } from 'ws';
import {
  HEADER_BYTES,
  downstreamUpgrade,
  readHead,
  requestHead,
  upstreamRequest,
  websocketAccept,
} from '../http.mjs';
import { createEdge } from '../server.mjs';
import { edgeTls } from '../config.mjs';

const KEY = 'MDEyMzQ1Njc4OWFiY2RlZg==';
const directory = mkdtempSync(join(realpathSync(tmpdir()), 'edge-test-'));
const socketPath = join(directory, 'origin.sock');
const certPath = join(directory, 'cert.pem');
const keyPath = join(directory, 'key.pem');
const body = Buffer.from('fixture');
const wire = [];
const originSockets = new Set();
const clients = new Set();
const browsers = new Set();
const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
let cert;
let endpoint;
let edge;
let origin;
let replyMode;
let asset;
let rows;
let acceptanceClock;
let holdHealth = false;

function prepareAsset() {
  const path = join(directory, 'asset.html');
  writeFileSync(path, body);
  return { path, bytes: body };
}

function request(path, extras = []) {
  return [`GET ${path} HTTP/1.1`, `Host: ${endpoint.host}`, ...extras].join('\r\n') + '\r\n\r\n';
}

function headers(extra = []) {
  return [
    `Origin: ${endpoint.origin}`,
    'Connection: Upgrade',
    'Upgrade: websocket',
    `Sec-WebSocket-Key: ${KEY}`,
    'Sec-WebSocket-Version: 13',
    ...extra,
  ];
}

async function tls(options = {}) {
  const client = connect({
    port: endpoint.port,
    host: endpoint.bind,
    servername: 'localhost',
    ca: cert,
    ...options,
  });
  clients.add(client);
  client.on('close', () => clients.delete(client));
  client.on('error', () => client.destroy());
  await once(client, 'secureConnect');
  return client;
}

async function transact(parts) {
  const client = await tls();
  return new Promise((resolve) => {
    const chunks = [];
    client.on('data', (value) => chunks.push(value));
    client.on('close', () => resolve(Buffer.concat(chunks).toString('utf8')));
    client.setTimeout(6500, () => client.destroy());
    void (async () => {
      for (const part of parts) {
        client.write(part);
        if (parts.length > 1) await delay(5);
      }
    })();
  });
}

function status(message) {
  return Number(message.split(' ')[1]) || 0;
}

async function until(predicate, deadline = 3000) {
  const start = performance.now();
  while (!predicate()) {
    if (performance.now() - start > deadline) assert.fail('condition timed out');
    await delay(10);
  }
}

before(async () => {
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-keyout',
      keyPath,
      '-out',
      certPath,
    ],
    { stdio: 'ignore' },
  );
  chmodSync(keyPath, 0o600);
  cert = readFileSync(certPath);
  asset = prepareAsset();
  const { lstatSync } = await import('node:fs');
  origin = createServer({ allowHalfOpen: true }, (socket) => {
    originSockets.add(socket);
    socket.on('close', () => originSockets.delete(socket));
    socket.on('error', () => socket.destroy());
    void (async () => {
      const result = await readHead(socket);
      if (!result.head) return;
      const req = await requestHead(result.head);
      if (req?.target === '/healthz') {
        if (!holdHealth) socket.end('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n');
        return;
      }
      if (!req) {
        socket.destroy();
        return;
      }
      wire.push(req.fields);
      if (wire.length > 8) wire.shift();
      const accept = websocketAccept(req.fields.get('sec-websocket-key')[0]);
      if (typeof replyMode === 'function') {
        replyMode(socket, accept);
        return;
      }
      if (replyMode === 'stall') return;
      if (replyMode === 'sink') {
        socket.write(downstreamUpgrade(accept));
        return;
      }
      if (replyMode === 'invalid') {
        socket.end(downstreamUpgrade(websocketAccept('invalid')));
        return;
      }
      if (replyMode === 'tail') {
        socket.write(Buffer.concat([downstreamUpgrade(accept), Buffer.from([0x81, 1, 0x78])]));
        return;
      }
      wss.handleUpgrade(
        { method: 'GET', headers: Object.fromEntries([...req.fields].map(([k, v]) => [k, v[0]])) },
        socket,
        Buffer.alloc(0),
        (websocket) => {
          websocket.on('error', () => {});
          websocket.on('message', (data, binary) => websocket.send(data, { binary }));
          socket.resume();
        },
      );
    })().catch(() => socket.destroy());
  });
  origin.listen(socketPath);
  await once(origin, 'listening');
  endpoint = { bind: '127.0.0.1', port: 0, socketPath };
  rows = [];
  const largePath = join(directory, 'large.bin');
  const largeSize = 8 * 1024 * 1024;
  writeFileSync(largePath, Buffer.alloc(largeSize));
  edge = createEdge({
    config: endpoint,
    secureContext: edgeTls({
      certificate: certPath,
      key: keyPath,
      edgeUid: process.getuid(),
      hostname: 'localhost',
    }),
    assets: new Map([
      [
        '/',
        {
          path: asset.path,
          stat: lstatSync(asset.path, { bigint: true }),
          size: asset.bytes.length,
          headers: ['Content-Type: text/html'],
        },
      ],
      [
        '/large-fixture',
        {
          path: largePath,
          stat: lstatSync(largePath, { bigint: true }),
          size: largeSize,
          headers: ['Content-Type: application/octet-stream'],
        },
      ],
    ]),
    checkOrigin: () => {},
    log: (event, age) => rows.push([event, age]),
    clock: () => acceptanceClock ?? performance.now(),
  });
  endpoint.port = (await edge.listen()).port;
  endpoint.host = `localhost:${endpoint.port}`;
  endpoint.origin = `https://${endpoint.host}`;
});

after(async () => {
  for (const client of browsers) client.terminate();
  for (const client of clients) client.destroy();
  for (const socket of originSockets) socket.destroy();
  const clean = await edge?.close();
  origin?.close();
  wss.close();
  rmSync(directory, { recursive: true, force: true });
  assert.equal(clean, true);
});

test('standard TLS HTTP, static, conservative framing and health', { timeout: 8000 }, async () => {
  const text = await transact([request('/')]);
  assert.equal(status(text), 200);
  assert.ok(text.endsWith('fixture'));
  assert.ok((await transact([request('/healthz')])).endsWith('{"status":"ok"}'));
  for (const [supplied, expected] of [
    [request('/v2/signaling?x', headers()), 400],
    [request('/v1/signaling', headers()), 426],
    [request('/v2/signaling/', headers()), 404],
    [request('/v2/signaling', headers(['Origin: https://alternate.invalid'])), 403],
    [request('/v2/signaling', headers(['Content-Length: 0'])), 400],
    [request('/', ['X-Field: a\r\n b']), 400],
    [request('/') + request('/healthz'), 400],
    [request('/', ['Transfer-Encoding: chunked']), 400],
  ])
    assert.equal(status(await transact([supplied])), expected);
});

for (const paddingFields of [1, 16, 110]) {
  test(
    `serialized header boundaries with ${paddingFields} padding fields`,
    { timeout: 8000 },
    async () => {
      for (const size of [8191, 8192, 8193]) {
        const small = Array.from(
          { length: paddingFields - 1 },
          (_, index) => 'X-Pad-' + index + ': ' + 'a'.repeat(paddingFields === 110 ? 61 : 1),
        );
        const template = request('/', [...small, 'X-Pad:  ']);
        const message =
          template.slice(0, -4) + 'a'.repeat(size - Buffer.byteLength(template)) + '\r\n\r\n';
        assert.equal(Buffer.byteLength(message), size);
        const expected = size > HEADER_BYTES ? 431 : 200;
        assert.equal(status(await transact([message])), expected);
        assert.equal(
          status(await transact([message.slice(0, 3), message.slice(3, -1), message.slice(-1)])),
          expected,
        );
      }
    },
  );
}

test('TLS completion cannot revive a pending record at equality', async (t) => {
  await until(() => edge.snapshot().records === 0);
  acceptanceClock = 0;
  t.after(() => {
    acceptanceClock = undefined;
  });
  const raw = tcpConnect({ host: endpoint.bind, port: endpoint.port });
  raw.on('error', () => raw.destroy());
  await once(raw, 'connect');
  await until(() => edge.snapshot().pending === 1);
  // Advancing the fake clock invokes no timer. Real TLS completion and the
  // sweep can race, and either observable order must reclaim the record.
  acceptanceClock = 5000;
  try {
    const client = await tls({ socket: raw });
    const closing = once(client, 'close', { signal: AbortSignal.timeout(2000) });
    let anyResponse = false;
    client.on('data', () => {
      anyResponse = true;
    });
    client.write(request('/'));
    await closing;
    assert.equal(anyResponse, false);
  } catch (error) {
    assert.ok(['ECONNRESET', 'EPIPE'].includes(error.code), 'Unexpected TLS outcome');
  }
  await until(() => edge.snapshot().records === 0);
});

test('upstream serialization includes the new source assertion and the terminal line', () => {
  const base = upstreamRequest('localhost', 'https://localhost', KEY, '127.0.0.1').length;
  const pad = 'x'.repeat(HEADER_BYTES - base);
  assert.equal(
    upstreamRequest('localhost', 'https://localhost' + pad.slice(1), KEY, '127.0.0.1').length,
    HEADER_BYTES - 1,
  );
  assert.equal(
    upstreamRequest('localhost', 'https://localhost' + pad, KEY, '127.0.0.1').length,
    HEADER_BYTES,
  );
  assert.equal(
    upstreamRequest('localhost', 'https://localhost' + pad + 'x', KEY, '127.0.0.1'),
    undefined,
  );
  // The canonical hostname is at most 253 characters and the port at most five.
  const longestHost = 'a'.repeat(253) + ':65535';
  const upper = upstreamRequest(longestHost, 'https://' + longestHost, KEY, 'f'.repeat(45));
  assert.ok(upper.length < 1024);
});

test('private TLS uses the reviewed protocol floor and validates the leaf identity', async () => {
  for (const version of ['TLSv1.2', 'TLSv1.3']) {
    const socket = await tls({ minVersion: version, maxVersion: version });
    assert.equal(socket.getProtocol(), version);
    const closed = once(socket, 'close');
    socket.resume();
    socket.write(request('/'));
    await closed;
  }
  await assert.rejects(
    tls({ minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'DEFAULT@SECLEVEL=0' }),
  );
  await assert.rejects(tls({ servername: 'wrong-name.invalid' }), {
    code: 'ERR_TLS_CERT_ALTNAME_INVALID',
  });
  await assert.rejects(tls({ ca: undefined }), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
  await until(() => edge.snapshot().records === 0, 6500);
});

test('invalid request framing is refused locally without an origin connection', async () => {
  const invalid = [
    request('/', ['Host: another.invalid']),
    request('/').replace('GET / ', 'GET //example.invalid/ '),
    request('/').replace('HTTP/1.1', 'HTTP/1.0'),
    request('/').replace('GET ', 'OPTIONS '),
    request('/', ['Bad Field: text']),
    request('/', ['Field : text']),
    request('/', ['Field: a\u0000b']),
    request('/', ['Field: a\nb']),
    request('/', ['Content-Length: 0', 'Content-Length: 0']),
    request('/', ['Content-Length: 1']),
    request('/', ['Content-Length: 0', 'Transfer-Encoding: chunked']),
    request('/', ['Expect: 100-continue']),
    request('/').replace('GET / ', 'GET https://example.invalid/ '),
    request(
      '/',
      Array.from({ length: 128 }, (_, index) => 'X-Field-' + index + ': value'),
    ),
    request('/v2/signaling', headers(['Connection: close'])),
    request('/v2/signaling', headers(['Upgrade: other'])),
    request('/v2/signaling', headers()).replace(KEY, 'invalid'),
    request('/v2/signaling', headers()).replace('Version: 13', 'Version: 12'),
    request('/v2/signaling', headers(['Sec-WebSocket-Version: 13'])),
    request('/v2/signaling', headers(['Sec-WebSocket-Protocol: private-fixture'])),
  ];
  const seen = wire.at(-1);
  for (const message of invalid) {
    assert.equal(status(await transact([message.slice(0, -1), message.slice(-1)])), 400);
    assert.equal(wire.at(-1), seen);
    await until(() => edge.snapshot().records === 0);
  }
  assert.equal(status(await transact([request('/v2/signaling', headers()) + 'x'])), 400);
  assert.equal(wire.at(-1), seen);
  assert.equal(status(await transact([request('/%76%32/signaling', headers())])), 404);
  assert.equal(status(await transact([request('/').slice(0, -4) + 'a'.repeat(8193)])), 431);
});

test('origin response validation rejects incomplete, invalid and duplicate fields', async (t) => {
  t.after(() => {
    replyMode = undefined;
  });
  const scenarios = [
    [(_socket, head) => head.replace('Upgrade: websocket\r\n', ''), 502],
    [(_socket, head) => head.replace('Upgrade: websocket', 'Upgrade: test'), 502],
    [
      (_socket, head) =>
        head.replace('Connection: Upgrade', 'Connection: Upgrade\r\nConnection: close'),
      502,
    ],
    [(_socket, head) => head.replace('Sec-WebSocket-Accept: ', 'X-Ignored: '), 502],
    [
      (_socket, head) =>
        head.replace('\r\n\r\n', '\r\nSec-WebSocket-Protocol: private-fixture\r\n\r\n'),
      502,
    ],
    [
      (_socket, head) =>
        head.replace('\r\n\r\n', '\r\nSec-WebSocket-Extensions: permessage-deflate\r\n\r\n'),
      502,
    ],
    [(_socket, head) => head.slice(0, -2), 502],
    [
      (_socket, head) =>
        head.replace('\r\n\r\n', '\r\nX-Oversize: ' + 'a'.repeat(8192) + '\r\n\r\n'),
      502,
    ],
    [(_socket, head) => head + head, 502],
    [() => '', 502],
    [() => 'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n', 403],
  ];
  for (const [serialize, expected] of scenarios) {
    replyMode = (socket, accept) => {
      const head = downstreamUpgrade(accept).toString('ascii');
      socket.end(serialize(socket, head));
    };
    assert.equal(status(await transact([request('/v2/signaling', headers())])), expected);
    await until(() => edge.snapshot().records === 0);
  }
});

test('TCP acceptance owns the deadline through incomplete TLS and fragmented HTTP', async (t) => {
  await until(() => edge.snapshot().records === 0);
  acceptanceClock = 0;
  t.after(() => {
    acceptanceClock = undefined;
  });
  const partialTLS = tcpConnect({ host: endpoint.bind, port: endpoint.port });
  partialTLS.on('error', () => partialTLS.destroy());
  const partialClosed = once(partialTLS, 'close');
  await once(partialTLS, 'connect');
  // A TLS record header promises handshake bytes that are never sent.
  partialTLS.write(Buffer.from([22, 3, 1, 0, 32]));
  await until(() => edge.snapshot().pending === 1);

  const raw = tcpConnect({ host: endpoint.bind, port: endpoint.port });
  await once(raw, 'connect');
  await until(() => edge.snapshot().pending === 2);
  acceptanceClock = 4700;
  const client = await tls({ socket: raw });
  const received = [];
  client.on('data', (chunk) => received.push(chunk));
  const closed = once(client, 'close');
  client.write('GET / HTTP/1.1\r\n');
  await delay(10);
  acceptanceClock = 4999;
  client.write('Host: ' + endpoint.host + '\r\n');
  await delay(10);
  assert.equal(edge.snapshot().pending, 2);
  acceptanceClock = 5000;
  client.write('\r\n');
  await Promise.all([closed, partialClosed]);
  assert.equal(received.length, 0);
  await until(() => edge.snapshot().records === 0);
});

for (const action of ['deadline', 'downstream close', 'upstream close', 'failed callback']) {
  test('real reserved transport cleans up after ' + action, async (t) => {
    await until(() => edge.snapshot().records === 0);
    acceptanceClock = 0;
    t.after(() => {
      acceptanceClock = undefined;
      replyMode = undefined;
    });
    let originTransport;
    let resumeWrite;
    replyMode = (socket, accept) => {
      originTransport = socket;
      socket.write(downstreamUpgrade(accept));
    };
    const nativeWrite = TLSSocket.prototype.write;
    t.mock.method(TLSSocket.prototype, 'write', function (buffer, ...args) {
      if (Buffer.isBuffer(buffer) && buffer.subarray(0, 12).toString() === 'HTTP/1.1 101') {
        const [callback] = args;
        return nativeWrite.call(this, buffer, (nativeError) => {
          resumeWrite = (error) => callback(error ?? nativeError);
        });
      }
      return nativeWrite.call(this, buffer, ...args);
    });
    const client = await tls();
    client.resume();
    const closed = once(client, 'close');
    client.write(request('/v2/signaling', headers()));
    await until(() => typeof resumeWrite === 'function');
    assert.equal(edge.snapshot().pending, 1);
    assert.equal(edge.snapshot().upgraded, 1);
    assert.equal(edge.snapshot().upstream, 1);
    if (action === 'deadline') {
      acceptanceClock = 5000;
      resumeWrite();
    } else if (action === 'failed callback') {
      resumeWrite(new Error('controlled write failure'));
    } else {
      (action === 'upstream close' ? originTransport : client).destroy();
    }
    await closed;
    await until(() => edge.snapshot().records === 0);
    resumeWrite();
    assert.equal(edge.snapshot().upgraded, 0);
    assert.equal(edge.snapshot().upstream, 0);
  });
}

test('a late origin response cannot bridge and a failed Unix connect reclaims ownership', async (t) => {
  await until(() => edge.snapshot().records === 0);
  acceptanceClock = 0;
  const original = endpoint.socketPath;
  t.after(() => {
    replyMode = undefined;
    acceptanceClock = undefined;
    endpoint.socketPath = original;
  });
  let deliver;
  replyMode = (socket, accept) => {
    deliver = () => socket.write(downstreamUpgrade(accept));
  };
  const pending = await tls();
  const closed = once(pending, 'close');
  const chunks = [];
  pending.on('data', (chunk) => chunks.push(chunk));
  pending.write(request('/v2/signaling', headers()));
  await until(() => Boolean(deliver));
  assert.equal(edge.snapshot().pending, 1);
  assert.equal(edge.snapshot().upgraded, 1);
  acceptanceClock = 5001;
  deliver();
  await closed;
  assert.equal(chunks.length, 0);
  await until(() => edge.snapshot().records === 0);

  acceptanceClock = undefined;
  endpoint.socketPath = join(directory, 'unavailable.sock');
  assert.equal(status(await transact([request('/v2/signaling', headers())])), 502);
  await until(() => edge.snapshot().records === 0);
});

test(
  'a real event-loop stall cannot admit a queued 101 after the original deadline',
  { timeout: 8000 },
  async (t) => {
    await until(() => edge.snapshot().records === 0);
    t.after(() => {
      replyMode = undefined;
    });
    let answer;
    replyMode = (socket, accept) => {
      answer = () => socket.write(downstreamUpgrade(accept));
    };
    const client = await tls();
    const closed = once(client, 'close', { signal: AbortSignal.timeout(6500) });
    const received = [];
    client.on('data', (chunk) => received.push(chunk));
    const beforeRequest = performance.now();
    client.write(request('/v2/signaling', headers()));
    await until(() => Boolean(answer));
    await delay(Math.max(0, beforeRequest + 4850 - performance.now()));
    assert.equal(edge.snapshot().pending, 1);
    answer();
    while (performance.now() < beforeRequest + 5120) {
      // Keep ready I/O and timer callbacks queued across the transport lease.
    }
    await closed;
    await until(() => edge.snapshot().records === 0);
    assert.equal(received.length, 0);
  },
);

test('a pending rejection write keeps the original deadline and its eventual cleanup', async (t) => {
  await until(() => edge.snapshot().records === 0);
  acceptanceClock = 0;
  t.after(() => {
    acceptanceClock = undefined;
  });
  const nativeEnd = TLSSocket.prototype.end;
  let queued;
  t.mock.method(TLSSocket.prototype, 'end', function (buffer, ...args) {
    if (Buffer.isBuffer(buffer) && status(buffer.toString('ascii')) === 400) {
      queued = true;
      return this;
    }
    return nativeEnd.call(this, buffer, ...args);
  });
  const client = await tls();
  acceptanceClock = 4999;
  const closed = once(client, 'close', { signal: AbortSignal.timeout(2000) });
  client.write(request('/', ['Content-Length: 5']));
  await until(() => queued);
  assert.equal(edge.snapshot().pending, 1);
  acceptanceClock = 5000;
  await closed;
  await until(() => edge.snapshot().records === 0);
});

test(
  'the occupied static and health pools refuse extra work without borrowing pending slots',
  { timeout: 12000 },
  async (t) => {
    await until(() => edge.snapshot().records === 0);
    holdHealth = true;
    const staticClients = [];
    t.after(() => {
      holdHealth = false;
      for (const client of staticClients) client.destroy();
    });
    for (let index = 0; index < 16; index++) {
      const client = await tls();
      staticClients.push(client);
      client.pause();
      client.write(request('/large-fixture'));
    }
    const health = await tls();
    staticClients.push(health);
    health.write(request('/healthz'));
    await until(() => edge.snapshot().static === 16 && edge.snapshot().health === 1);
    assert.equal(edge.snapshot().pending, 0);
    assert.equal(status(await transact([request('/large-fixture')])), 503);
    assert.equal(status(await transact([request('/healthz')])), 503);
    console.log(
      JSON.stringify({
        staticCeiling: edge.snapshot().static,
        healthCeiling: edge.snapshot().health,
      }),
    );
    for (const client of staticClients) client.destroy();
    await until(() => edge.snapshot().records === 0, 7000);
  },
);

test(
  'valid handshake strips external metadata and relays binary and fragmented frames',
  { timeout: 5000 },
  async () => {
    const client = new WebSocket(endpoint.origin.replace('https:', 'wss:') + '/v2/signaling', {
      ca: cert,
      origin: endpoint.origin,
      headers: {
        Forwarded: 'synthetic',
        'DRIFTLESS-CLIENT-ADDRESS': 'synthetic',
        Cookie: 'synthetic',
      },
    });
    browsers.add(client);
    client.on('close', () => browsers.delete(client));
    await once(client, 'open');
    const forwarded = wire.at(-1);
    assert.deepEqual(forwarded.get('driftless-client-address'), ['127.0.0.1']);
    assert.deepEqual(forwarded.get('origin'), [endpoint.origin]);
    assert.equal(forwarded.size, 7);
    for (const name of ['forwarded', 'cookie', 'sec-websocket-extensions'])
      assert.equal(forwarded.has(name), false);
    const message = once(client, 'message');
    client.send(Buffer.from('first'), { fin: false });
    client.send(Buffer.from('second'));
    assert.deepEqual(await message, [Buffer.from('firstsecond'), true]);
    const pong = once(client, 'pong');
    client.ping('liveness');
    assert.deepEqual(await pong, [Buffer.from('liveness')]);
    client.close();
    await once(client, 'close');
    await until(() => edge.snapshot().upgraded === 0);
  },
);

test(
  'invalid origin handshake is denied and legitimate origin head is retained',
  { timeout: 6000 },
  async () => {
    replyMode = 'invalid';
    assert.equal(status(await transact([request('/v2/signaling', headers())])), 502);
    replyMode = 'tail';
    const client = await tls();
    const received = once(client, 'data');
    client.write(request('/v2/signaling', headers()));
    const [first] = await received;
    assert.equal(status(first.toString()), 101);
    const tail = first.subarray(first.indexOf('\r\n\r\n') + 4);
    const following = tail.length ? tail : (await once(client, 'data'))[0];
    assert.deepEqual(following, Buffer.from([0x81, 1, 0x78]));
    client.destroy();
    replyMode = undefined;
  },
);

test(
  'raw acceptance cap and deadline include idle TCP, incomplete headers and stalled origin',
  { timeout: 14000 },
  async () => {
    await until(() => edge.snapshot().records === 0);
    replyMode = 'stall';
    const partial = await tls();
    partial.write('GET /');
    const pending = await tls();
    pending.write(request('/v2/signaling', headers()));
    await until(() => edge.snapshot().upstream === 1);
    const raw = [];
    for (let i = 0; i < 127; i++) {
      const client = tcpConnect({ host: endpoint.bind, port: endpoint.port });
      client.on('error', () => client.destroy());
      raw.push(client);
    }
    await until(() => edge.snapshot().pending === 128);
    await until(() => rows.some(([event]) => event === 'capacity'));
    await until(() => edge.snapshot().records === 0, 8000);
    assert.deepEqual(edge.snapshot(), {
      pending: 0,
      upgraded: 0,
      static: 0,
      health: 0,
      closing: 0,
      records: 0,
      upstream: 0,
    });
    raw.forEach((client) => client.destroy());
    replyMode = undefined;
  },
);

test(
  'real upgraded capacity is 256 and a refused newcomer does not evict a healthy peer',
  { timeout: 16_000 },
  async (t) => {
    await until(() => edge.snapshot().records === 0);
    const held = [];
    t.after(() => held.forEach((client) => client.terminate()));
    const start = process.memoryUsage();
    const open = async () => {
      const client = new WebSocket(endpoint.origin.replace('https:', 'wss:') + '/v2/signaling', {
        ca: cert,
        origin: endpoint.origin,
      });
      held.push(client);
      client.on('error', () => client.terminate());
      await once(client, 'open');
      return client;
    };
    for (let n = 0; n < 255; n += 15) {
      await Promise.all(Array.from({ length: 15 }, open));
    }
    assert.equal(edge.snapshot().upgraded, 255);
    await open();
    assert.equal(edge.snapshot().upgraded, 256);
    const saturated = process.memoryUsage();
    assert.equal(status(await transact([request('/v2/signaling', headers())])), 503);
    assert.equal(edge.snapshot().upgraded, 256);

    const idle = Array.from({ length: 128 }, () => {
      const socket = tcpConnect({ host: endpoint.bind, port: endpoint.port });
      socket.on('error', () => socket.destroy());
      return socket;
    });
    t.after(() => idle.forEach((socket) => socket.destroy()));
    await until(() => edge.snapshot().pending === 128);
    const occupied = edge.snapshot();
    assert.equal(occupied.upgraded, 256);
    const health = once(held[0], 'message');
    held[0].send('healthy-fixture');
    assert.equal((await health)[0].toString(), 'healthy-fixture');
    const cleanupStart = performance.now();
    for (const client of held) client.terminate();
    for (const socket of idle) socket.destroy();
    await until(() => edge.snapshot().records === 0, 7000);
    console.log(
      JSON.stringify({
        mixed: occupied,
        heapUsed: [start.heapUsed, saturated.heapUsed, process.memoryUsage().heapUsed],
        rss: [start.rss, saturated.rss, process.memoryUsage().rss],
        cleanupMs: Math.round(performance.now() - cleanupStart),
      }),
    );
  },
);

test(
  'upstream stall activates bounded bridge backpressure and cleanup',
  { timeout: 12_000 },
  async (t) => {
    await until(() => edge.snapshot().records === 0);
    replyMode = 'sink';
    t.after(() => {
      replyMode = undefined;
    });
    const client = new WebSocket(endpoint.origin.replace('https:', 'wss:') + '/v2/signaling', {
      ca: cert,
      origin: endpoint.origin,
    });
    t.after(() => client.terminate());
    client.on('error', () => client.terminate());
    await once(client, 'open');
    const chunk = Buffer.alloc(16 * 1024);
    const complete = once(client, 'close');
    let peak = 0;
    const sending = async () => {
      for (let i = 0; i < 256 && client.readyState === WebSocket.OPEN; i++) {
        await new Promise((resolve) => client.send(chunk, () => resolve()));
      }
    };
    void sending();
    await until(() => {
      const gauge = edge.bridgeBuffers()[0];
      if (gauge) peak = Math.max(peak, gauge.inboundWritable);
      return Boolean(gauge?.inboundBlocked);
    });
    const start = performance.now();
    await complete;
    await until(() => edge.snapshot().records === 0);
    assert.ok(peak <= 32 * 1024);
    console.log(
      JSON.stringify({
        upstreamStallPeakNativeWritable: peak,
        closedAfterMs: Math.round(performance.now() - start),
      }),
    );
  },
);

async function openRawBridge(t) {
  await until(() => edge.snapshot().records === 0);
  let upstream;
  replyMode = (socket, accept) => {
    upstream = socket;
    socket.write(downstreamUpgrade(accept));
  };
  const client = await tls();
  t.after(() => {
    replyMode = undefined;
    client.destroy();
    upstream?.destroy();
  });
  const head = once(client, 'data');
  client.write(request('/v2/signaling', headers()));
  assert.equal(status((await head)[0].toString()), 101);
  await until(() => edge.snapshot().pending === 0 && edge.snapshot().upgraded === 1);
  client.pause();
  return { upstream, client };
}

const BRIDGE_BYTES = 6 * 1024 * 1024;
const PRIVATE_CHUNK = Buffer.alloc(16 * 1024, 0x61);

async function writeBatch(upstream) {
  for (let sent = 0; sent < BRIDGE_BYTES && !upstream.destroyed; sent += PRIVATE_CHUNK.length) {
    await new Promise((done) => upstream.write(PRIVATE_CHUNK, done));
  }
}

async function observeDownstreamBackpressure() {
  let peak = 0;
  let readable = 0;
  await until(() => {
    const gauge = edge.bridgeBuffers()[0];
    if (!gauge) return false;
    peak = Math.max(peak, gauge.outboundWritable);
    readable = Math.max(readable, gauge.upstreamReadable);
    return gauge.outboundBlocked;
  });
  return { peak, readable };
}

test(
  'a temporarily blocked downstream resumes bounded bidirectional delivery and half-close',
  { timeout: 10000 },
  async (t) => {
    const { upstream, client } = await openRawBridge(t);
    const sending = writeBatch(upstream);
    const observed = await observeDownstreamBackpressure();
    let received = 0;
    let unexpectedByte = false;
    client.on('data', (chunk) => {
      received += chunk.length;
      unexpectedByte ||= chunk.some((byte) => byte !== 0x61);
    });
    const reverse = once(upstream, 'data', { signal: AbortSignal.timeout(2000) });
    upstream.resume();
    client.resume();
    client.write('private-reverse-control');
    assert.equal((await reverse)[0].toString(), 'private-reverse-control');
    await sending;
    await until(() => received >= BRIDGE_BYTES);
    assert.equal(received, BRIDGE_BYTES);
    assert.equal(unexpectedByte, false);
    await until(() => !edge.bridgeBuffers()[0]?.outboundBlocked);
    const transportClosed = once(client, 'close', { signal: AbortSignal.timeout(2000) });
    upstream.end();
    await transportClosed;
    await until(() => edge.snapshot().records === 0);
    console.log(JSON.stringify({ downstreamRecovered: observed, checkedBytes: received }));
  },
);

test(
  'actual transport errors in either direction cannot orphan a committed bridge',
  { timeout: 10000 },
  async (t) => {
    for (const side of ['upstream', 'downstream']) {
      const { upstream, client } = await openRawBridge(t);
      const transport = side === 'upstream' ? upstream : client;
      transport.destroy(new Error('controlled local transport error'));
      await until(() => edge.snapshot().records === 0);
    }
    assert.equal(edge.snapshot().upstream, 0);
  },
);

test(
  'shutdown observes cleanup of pending TCP and blocked upgraded transports',
  { timeout: 10000 },
  async (t) => {
    const { upstream, client } = await openRawBridge(t);
    const pending = tcpConnect({ host: endpoint.bind, port: endpoint.port });
    pending.on('error', () => pending.destroy());
    t.after(() => pending.destroy());
    const sending = writeBatch(upstream);
    const observations = await observeDownstreamBackpressure();
    const originalWrite = TLSSocket.prototype.write;
    let observedUpgradeWrite;
    t.mock.method(TLSSocket.prototype, 'write', function (buffer, ...args) {
      if (Buffer.isBuffer(buffer) && buffer.subarray(0, 12).toString() === 'HTTP/1.1 101') {
        return originalWrite.call(this, buffer, (error) => {
          observedUpgradeWrite = () => args[0](error);
        });
      }
      return originalWrite.call(this, buffer, ...args);
    });
    replyMode = (transport, accept) => transport.write(downstreamUpgrade(accept));
    const reserved = await tls();
    reserved.write(request('/v2/signaling', headers()));
    await until(() => Boolean(observedUpgradeWrite));
    assert.equal(edge.snapshot().pending, 2);
    assert.equal(edge.snapshot().upgraded, 2);
    const started = performance.now();
    const stopping = edge.close();
    assert.equal(edge.close(), stopping);
    assert.equal(await stopping, true);
    observedUpgradeWrite();
    await sending;
    assert.equal(edge.snapshot().records, 0);
    assert.equal(edge.snapshot().upstream, 0);
    assert.equal(edge.snapshot().upgraded, 0);
    assert.equal(edge.snapshot().pending, 0);
    await until(() => upstream.destroyed);
    client.destroy();
    console.log(
      JSON.stringify({
        shutdownDuringBlockedWrite: observations,
        observedMs: Math.round(performance.now() - started),
      }),
    );
  },
);
