// Actual controlled IPv4 and IPv6 peer attribution. Run the supervisor in a
// disposable Linux container with --network none and --cap-add NET_ADMIN.
import assert from 'node:assert/strict';
import { execFileSync, fork } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, chownSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { connect, createSecureContext } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { createSignalingServer } from '../../signaling/dist/server.js';
import { readHead, responseHead } from '../http.mjs';
import { createEdge } from '../server.mjs';

const origin = 'https://localhost';
const serviceUid = 20401;
const proxyUid = 20402;
const socketGid = 20401;

async function signalFixture(path) {
  const server = createSignalingServer({
    unix: { path, serviceUid, proxyUid, socketGid },
    allowedOrigins: [origin],
    roomTtlMs: 60_000,
    clock: () => 0,
  });
  await server.start();
  process.send('ready');
  process.on('message', (message) => {
    if (message === 'source-count') process.send(server.sourceKeyCount);
  });
  process.once('SIGTERM', () => {
    void server.stop().then(() => process.disconnect());
  });
}

async function supervisor() {
  assert.equal(process.platform, 'linux');
  assert.equal(process.getuid(), 0);
  assert.deepEqual(Object.keys(networkInterfaces()), ['lo']);
  const addresses = ['fd00:4d2a:1:1::2', 'fd00:4d2a:1:1::3', 'fd00:4d2a:1:2::2'];
  execFileSync(
    '/usr/bin/python3',
    [
      '-c',
      [
        'import fcntl,socket,struct,sys',
        'with socket.socket(socket.AF_INET6,socket.SOCK_DGRAM) as sock:',
        ' for addr in sys.argv[1:]:',
        '  req=struct.pack("16sII",socket.inet_pton(socket.AF_INET6,addr),128,socket.if_nametoindex("lo"))',
        '  fcntl.ioctl(sock.fileno(),0x8916,req)',
      ].join('\n'),
      ...addresses,
    ],
    { stdio: 'pipe', timeout: 5000 },
  );
  const directory = mkdtempSync('/run/driftless-source-');
  chmodSync(directory, 0o755);
  const runtime = join(directory, 'signaling');
  const socketPath = join(runtime, 'local.sock');
  const keyPath = join(directory, 'key.pem');
  const certPath = join(directory, 'cert.pem');
  mkdirSync(runtime);
  chownSync(runtime, serviceUid, socketGid);
  chmodSync(runtime, 0o710);
  const owned = [];
  let service;
  try {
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
    service = fork(fileURLToPath(import.meta.url), ['origin', socketPath], {
      uid: serviceUid,
      gid: socketGid,
    });
    assert.equal(
      (await once(service, 'message', { signal: AbortSignal.timeout(6000) }))[0],
      'ready',
    );
    const count = async () => {
      const reply = once(service, 'message', { signal: AbortSignal.timeout(2000) });
      service.send('source-count');
      return (await reply)[0];
    };
    const ca = readFileSync(certPath);
    const secureContext = createSecureContext({ cert: ca, key: readFileSync(keyPath) });
    async function start(bind) {
      const edge = createEdge({
        config: { bind, port: 0, socketPath, host: 'localhost', origin },
        secureContext,
        assets: new Map(),
        checkOrigin() {},
      });
      owned.push(edge);
      return (await edge.listen()).port;
    }
    const v4 = await start('127.0.0.1');
    // This listener has only loopback on this network-disabled namespace.
    const dual = await start('::');
    async function sample(host, port, localAddress, expectedSources) {
      const socket = connect({ host, port, localAddress, servername: 'localhost', ca });
      socket.on('error', () => socket.destroy());
      socket.setTimeout(1000, () => socket.destroy());
      await once(socket, 'secureConnect', { signal: AbortSignal.timeout(2000) });
      const reply = readHead(socket);
      socket.write(
        [
          'GET /v2/signaling HTTP/1.1',
          'Host: localhost',
          'Origin: https://localhost',
          'Connection: Upgrade',
          'Upgrade: websocket',
          'Sec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==',
          'Sec-WebSocket-Version: 13',
          'Forwarded: private-sentinel',
          'X-Forwarded-For: private-sentinel',
          'Driftless-Client-Address: private-sentinel',
          'DRIFTLESS-CLIENT-ADDRESS: duplicate-sentinel',
          '',
          '',
        ].join('\r\n'),
      );
      const { head } = await reply;
      socket.destroy();
      assert.equal(head && responseHead(head).status, 101);
      assert.equal(await count(), expectedSources);
    }
    await sample('127.0.0.1', v4, '127.0.0.1', 1);
    await sample('127.0.0.1', dual, '127.0.0.1', 1);
    await sample('127.0.0.1', v4, '127.0.0.2', 2);
    await sample('::1', dual, addresses[0], 3);
    await sample('::1', dual, addresses[1], 3);
    await sample('::1', dual, addresses[2], 4);
    console.log(
      JSON.stringify({
        ipv4MappedEquivalence: true,
        distinctIpv4: true,
        nativeIpv6SamePrefix: true,
        nativeIpv6DifferentPrefix: true,
        verifiedUpgrades: 6,
        uniqueGroups: 4,
      }),
    );
  } finally {
    for (const edge of owned) await edge.close();
    if (service?.exitCode === null && service.pid) {
      const exit = once(service, 'exit', { signal: AbortSignal.timeout(5000) });
      service.kill('SIGTERM');
      try {
        await exit;
      } catch {
        service.kill('SIGKILL');
      }
    }
    rmSync(directory, { force: true, recursive: true });
  }
}

if (process.argv[2] === 'origin') await signalFixture(process.argv[3]);
else await supervisor();
