// Run as root only inside a disposable, network-disabled test container.
// The production signaling process and its allowed caller use distinct UIDs.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chownSync, chmodSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { get as httpsGet } from 'node:https';
import { createConnection } from 'node:net';
import { connect as secureConnect } from 'node:tls';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

assert.equal(process.getuid(), 0);
const originUid = 20401;
const proxyUid = 20402;
const restrictedGid = 20401;
const otherUid = 20403;
const runtime = '/run/driftless-fixture';
const path = `${runtime}/signaling.sock`;
const origin = 'https://driftless.example';
const main = fileURLToPath(new URL('./dist/main.js', import.meta.url));
mkdirSync(runtime, { mode: 0o700 });
chownSync(runtime, originUid, restrictedGid);
chmodSync(runtime, 0o710);
const settings = {
  uid: originUid,
  gid: restrictedGid,
  env: {
    PATH: process.env.PATH,
    NODE_ENV: 'production',
    SIGNALING_INGRESS_MODE: 'trusted-unix-proxy',
    SIGNALING_SOCKET_PATH: path,
    SIGNALING_ALLOWED_ORIGINS: origin,
    SIGNALING_SERVICE_UID: String(originUid),
    SIGNALING_PROXY_UID: String(proxyUid),
    SIGNALING_SOCKET_GID: String(restrictedGid),
  },
  stdio: ['ignore', 'pipe', 'inherit'],
};

// Adding a named ACL entry can preserve all nine mode bits. Exercise the
// native check with the container's existing POSIX ACL implementation.
const aclFixture = spawnSync(
  '/usr/local/bin/python3',
  [
    '-c',
    `
import os, struct, sys
entries = [(1, 7, 0xffffffff), (2, 1, 20403), (4, 1, 0xffffffff),
           (16, 1, 0xffffffff), (32, 0, 0xffffffff)]
acl = struct.pack('<I', 2) + b''.join(struct.pack('<HHI', *entry) for entry in entries)
if sys.argv[1] == 'set':
    os.setxattr(sys.argv[2], 'system.posix_acl_access', acl)
else:
    os.removexattr(sys.argv[2], 'system.posix_acl_access')
`,
    'set',
    runtime,
  ],
  { encoding: 'utf8' },
);
assert.equal(aclFixture.status, 0, aclFixture.stderr);
assert.equal(lstatSync(runtime).mode & 0o777, 0o710);
const unsafe = spawnSync(process.execPath, [main], { ...settings, stdio: 'pipe', timeout: 3000 });
assert.equal(unsafe.status, 1);
assert.doesNotMatch(unsafe.stdout.toString(), /server_started/);
assert.equal(
  spawnSync('/usr/local/bin/python3', [
    '-c',
    "import os,sys;os.removexattr(sys.argv[1], 'system.posix_acl_access')",
    runtime,
  ]).status,
  0,
);
const service = spawn(process.execPath, [main], settings);
const output = createInterface({ input: service.stdout });
const exits = once(service, 'exit');
const logs = [];
let timer;
const started = new Promise((resolve, reject) => {
  output.on('line', (line) => {
    const event = JSON.parse(line);
    logs.push(event);
    if (event.event === 'server_started') resolve(event);
  });
  void exits.then(([status]) => reject(new Error(`Origin exited before readiness: ${status}`)));
  timer = setTimeout(() => reject(new Error('Timed out waiting for origin readiness.')), 5000);
});

const connectScript = String.raw`
  const http = require('node:http');
  const [socketPath, origin, ...assertions] = process.argv.slice(1);
  const req = http.get({
    socketPath,
    path: '/v2/signaling',
    agent: false,
    headers: [
      'Host', 'localhost', 'Connection', 'Upgrade', 'Upgrade', 'websocket',
      'Origin', origin, 'Sec-WebSocket-Version', '13',
      'Sec-WebSocket-Key', 'MDEyMzQ1Njc4OWFiY2RlZg==',
      ...assertions,
    ],
  });
  req.setTimeout(1500, () => req.destroy());
  req.on('response', (res) => { console.log(res.statusCode); res.resume(); });
  req.on('upgrade', (res, socket) => { console.log(res.statusCode); socket.destroy(); });
  req.on('error', (error) => { console.log(error.code); });
`;

async function request(uid, gid, headers = [], requestOrigin = origin) {
  const worker = spawn(process.execPath, ['-e', connectScript, path, requestOrigin, ...headers], {
    uid,
    gid,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let value = '';
  worker.stdout.on('data', (chunk) => {
    value += chunk.toString();
  });
  const [status] = await once(worker, 'close');
  assert.equal(status, 0);
  return value.trim();
}

async function verifyTlsEdge() {
  const cert = fileURLToPath(new URL('./fixture.crt', import.meta.url));
  const key = fileURLToPath(new URL('./fixture.key', import.meta.url));
  const file = fileURLToPath(new URL('./tls-edge.mjs', import.meta.url));
  const edge = spawn(process.execPath, [file, path, key, cert], {
    uid: proxyUid,
    gid: restrictedGid,
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const stopped = once(edge, 'exit');
  const held = [];
  const snapshot = async () => {
    const result = once(edge, 'message');
    edge.send('snapshot');
    return (await result)[0];
  };
  try {
    const { port } = await Promise.race([
      once(edge, 'message').then(([message]) => message),
      stopped.then(() => {
        throw new Error('TLS edge exited before readiness.');
      }),
    ]);
    const ca = readFileSync(cert);
    const get = (assertedOrigin, headers, requestPath = '/v2/signaling') =>
      new Promise((resolve, reject) => {
        const connection = httpsGet({
          host: '127.0.0.1',
          port,
          ca,
          servername: 'driftless.invalid',
          path: requestPath,
          agent: false,
          headers: [
            'Host',
            'localhost',
            'Connection',
            'Upgrade',
            'Upgrade',
            'websocket',
            'Origin',
            assertedOrigin,
            'Sec-WebSocket-Version',
            '13',
            'Sec-WebSocket-Key',
            'MDEyMzQ1Njc4OWFiY2RlZg==',
            ...headers,
          ],
        });
        connection.on('response', (response) => {
          response.resume();
          resolve(response.statusCode);
        });
        connection.on('upgrade', (response, socket) => {
          socket.destroy();
          resolve(response.statusCode);
        });
        connection.on('error', reject);
      });
    const forged = [
      'Driftless-Client-Address',
      'not-an-ip',
      'dRIFTLESS-cLIENT-aDDRESS',
      '192.0.2.7',
      'Forwarded',
      'for=192.0.2.8',
      'X-Forwarded-For',
      '192.0.2.9',
      'X-Real-IP',
      '192.0.2.10',
      'CF-Connecting-IP',
      '192.0.2.11',
    ];
    assert.equal(await get(origin, forged), 101);
    assert.equal(await get(origin, forged, '/v1/signaling'), 426);
    assert.equal(await get('https://untrusted.example', forged), 403);
    await assert.rejects(get(origin, ['X-Fixture', 'x'.repeat(8192)]), { code: 'ECONNRESET' });

    const incompleteHeader = secureConnect({
      host: '127.0.0.1',
      port,
      ca,
      servername: 'driftless.invalid',
    });
    incompleteHeader.on('error', () => undefined);
    incompleteHeader.on('secureConnect', () =>
      incompleteHeader.write('GET /v2/signaling HTTP/1.1\r\nHost:'),
    );
    held.push(incompleteHeader);
    for (let index = 0; index < 128; index += 1) {
      const socket = createConnection({ host: '127.0.0.1', port });
      socket.on('error', () => undefined);
      held.push(socket);
    }
    let state;
    for (let index = 0; index < 150; index += 1) {
      state = await snapshot();
      if (state.peakPending === 128 && state.refusedPending >= 1) break;
      await delay(20);
    }
    assert.equal(state.peakPending, 128);
    assert.equal(state.refusedPending, 1);
    assert.equal(state.pending, 128);
    for (let index = 0; index < 350; index += 1) {
      state = await snapshot();
      if (state.pending === 0) break;
      await delay(20);
    }
    assert.equal(state.pending, 0);
    assert.equal(state.upgraded, 0);
    console.log(
      'Private TLS edge: stripping, Origin, 128 pending, cap+1 refusal and age cleanup verified.',
    );
  } finally {
    for (const socket of held) socket.destroy();
    edge.kill('SIGTERM');
    await stopped;
  }
}

try {
  assert.equal((await started).mode, 'trusted-unix-proxy');
  for (const net of ['/proc/net/tcp', '/proc/net/tcp6']) {
    const sockets = readFileSync(net, 'utf8').trim().split('\n').slice(1);
    assert.equal(
      sockets.some((line) => line.trim().split(/\s+/)[3] === '0A'),
      false,
    );
  }
  const socket = lstatSync(path);
  assert.equal(socket.isSocket(), true);
  assert.equal(socket.uid, originUid);
  assert.equal(socket.gid, restrictedGid);
  assert.equal(socket.mode & 0o777, 0o660);
  const header = 'Driftless-Client-Address';
  const valid = [header, '192.0.2.1'];
  assert.equal(await request(otherUid, otherUid, valid), 'EACCES');
  assert.equal(await request(proxyUid, restrictedGid, valid), '101');
  assert.equal(await request(proxyUid, restrictedGid, valid, 'https://untrusted.example'), '403');
  for (const invalid of [
    [],
    [header, ''],
    [header, 'invalid-source-sentinel'],
    [header, '192.0.2.1', header, '192.0.2.2'],
    [header, '192.0.2.1', 'dRIFTLESS-cLIENT-aDDRESS', '2001:db8::1'],
    ['X-Forwarded-For', '192.0.2.1', 'Forwarded', 'for=192.0.2.1'],
  ]) {
    assert.equal(await request(proxyUid, restrictedGid, invalid), '403');
  }
  assert.doesNotMatch(JSON.stringify(logs), /192\.0\.2\.|2001:db8|invalid-source-sentinel/);
  console.log(
    'Unix ingress: extended ACL rejected, distinct UID accepted, unrelated UID denied, no TCP origin, strict assertions and Origin verified.',
  );
  await verifyTlsEdge();
} finally {
  clearTimeout(timer);
  service.kill('SIGTERM');
  await exits;
}
