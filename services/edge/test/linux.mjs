// Run only as root inside the disposable Linux container, with no external network.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  chownSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:https';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { buildManifest } from '../static.mjs';
import { quietResume } from './quiet-resume.mjs';

assert.equal(process.platform, 'linux');
assert.equal(process.getuid(), 0);
if (process.env.DRIFTLESS_EDGE_BROWSER === '1') {
  const routes = readFileSync('/proc/net/route', 'utf8')
    .split('\n')
    .slice(1)
    .filter(Boolean)
    .map((row) => row.trim().split(/\s+/));
  assert.ok(routes.every((route) => route[2] === '00000000'));
  assert.equal(routes.filter((route) => route[1] === '00000000').length, 1);
} else {
  assert.ok(
    Object.keys((await import('node:os')).networkInterfaces()).every((name) => name === 'lo'),
  );
}
const directory = mkdtempSync('/run/driftless-edge-');
chmodSync(directory, 0o755);
const runtime = join(directory, 'signal');
const socketPath = join(runtime, 'origin.sock');
const cert = join(directory, 'cert.pem');
const key = join(directory, 'key.pem');
const manifest = join(directory, 'manifest.json');
const configPath = join(directory, 'edge.json');
const distribution = resolve('apps/web/dist');
const serviceUid = 20401;
const edgeUid = 20402;
const otherUid = 20403;
const socketGid = 20401;
const children = new Set();
const results = [];
let edge;
let origin;

function tcpListeners() {
  return ['/proc/net/tcp', '/proc/net/tcp6'].flatMap((file) => {
    return readFileSync(file, 'utf8')
      .split('\n')
      .slice(1)
      .filter((row) => row.trim().split(/\s+/)[3] === '0A');
  });
}

// Docker's internal browser network may supply its own namespace-local DNS
// listener. Compare the service inventory against the startup snapshot.
const background = new Set(tcpListeners().map((row) => row.trim().split(/\s+/)[1]));
function listeners() {
  return tcpListeners().filter((row) => !background.has(row.trim().split(/\s+/)[1]));
}

async function port() {
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const value = reservation.address().port;
  await new Promise((done) => reservation.close(done));
  return value;
}

async function processReady(source, identity, event, env, args = []) {
  const subprocess = spawn(process.execPath, [resolve(source), ...args], {
    ...identity,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(subprocess);
  const complete = once(subprocess, 'close');
  void complete.then(() => children.delete(subprocess));
  const output = [];
  function collect(stream) {
    let text = '';
    stream.on('data', (chunk) => {
      text += chunk.toString();
      let index;
      while ((index = text.indexOf('\n')) !== -1) {
        if (output.length >= 1000) throw new Error('Fixture log limit');
        output.push(text.slice(0, index));
        text = text.slice(index + 1);
      }
    });
  }
  collect(subprocess.stdout);
  collect(subprocess.stderr);
  for (let i = 0; i < 150; i++) {
    if (
      output.some((line) => {
        try {
          return JSON.parse(line).event === event;
        } catch {
          return false;
        }
      })
    )
      return { subprocess, complete, output };
    if (subprocess.exitCode !== null) break;
    await delay(20);
  }
  subprocess.kill('SIGTERM');
  throw new Error(`Fixture service failed to reach ${event}`);
}

async function stop(child) {
  child.subprocess.kill('SIGTERM');
  assert.deepEqual(await child.complete, [0, null]);
}

function acl(path, kind, operation) {
  execFileSync(
    '/usr/bin/python3',
    [
      '-c',
      'import os,struct,sys\n' +
        'kind="system.posix_acl_"+sys.argv[2]\n' +
        'items=[(1,7,0xffffffff),(2,1,20403),(4,1,0xffffffff),(16,1,0xffffffff),(32,0,0xffffffff)]\n' +
        'value=struct.pack("<I",2)+b"".join(struct.pack("<HHI",*item) for item in items)\n' +
        'os.setxattr(sys.argv[1],kind,value) if sys.argv[3]=="set" else os.removexattr(sys.argv[1],kind)',
      path,
      kind,
      operation,
    ],
    { stdio: 'pipe' },
  );
}

function accessAs(uid, gid) {
  const result = spawnSync(
    process.execPath,
    [
      '-e',
      "const s=require('node:net').connect(process.argv[1]);s.on('error',e=>console.log(e.code));s.on('connect',()=>{console.log('connected');s.destroy()})",
      socketPath,
    ],
    { uid, gid, encoding: 'utf8', timeout: 3000 },
  );
  assert.equal(result.status, 0);
  return result.stdout.trim();
}

async function mutation(label, change, undo = () => {}) {
  try {
    change();
    const result = spawnSync(process.execPath, ['services/edge/main.mjs', configPath], {
      uid: edgeUid,
      gid: socketGid,
      encoding: 'utf8',
      timeout: 6000,
    });
    assert.equal(result.status, 1, label);
    assert.match(result.stderr, /"event":"startup_failed"/);
    assert.doesNotMatch(result.stderr, /"event":"ready"/);
    assert.equal(listeners().length, 0, label);
    results.push(label);
  } finally {
    undo();
  }
}

async function get(config, path) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: config.bind,
        port: config.port,
        servername: 'localhost',
        ca: readFileSync(cert),
        path,
        headers: { Host: new URL(config.origin).host },
        agent: false,
      },
      (response) => {
        let body = '';
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () =>
          resolve({ status: response.statusCode, headers: response.headers, body }),
        );
      },
    );
    req.on('error', reject);
    req.setTimeout(6000, () => req.destroy());
    req.end();
  });
}

try {
  mkdirSync(runtime);
  chownSync(runtime, serviceUid, socketGid);
  chmodSync(runtime, 0o710);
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
      '-addext',
      'subjectAltName=DNS:localhost',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  );
  chownSync(key, edgeUid, socketGid);
  chmodSync(key, 0o600);
  writeFileSync(manifest, JSON.stringify(buildManifest(distribution)), { mode: 0o644 });

  const edgePort = await port();
  const config = {
    mode: 'private',
    bind: '127.0.0.1',
    port: edgePort,
    origin: `https://localhost:${edgePort}`,
    certificate: cert,
    key,
    distribution,
    manifest,
    socketPath,
    serviceUid,
    edgeUid,
    edgeGid: socketGid,
    socketGid,
  };
  function writeConfig(change = {}) {
    writeFileSync(configPath, JSON.stringify({ ...config, ...change }), { mode: 0o644 });
  }
  writeConfig();
  const env = {
    PATH: process.env.PATH,
    NODE_ENV: 'production',
    SIGNALING_INGRESS_MODE: 'trusted-unix-proxy',
    SIGNALING_SOCKET_PATH: socketPath,
    SIGNALING_ALLOWED_ORIGINS: config.origin,
    SIGNALING_SERVICE_UID: String(serviceUid),
    SIGNALING_PROXY_UID: String(edgeUid),
    SIGNALING_SOCKET_GID: String(socketGid),
    SIGNALING_SHUTDOWN_GRACE_MS: '1000',
  };
  const spawnSignaling = () =>
    processReady(
      'services/signaling/dist/main.js',
      { uid: serviceUid, gid: socketGid },
      'server_started',
      env,
    );
  const spawnEdge = () =>
    processReady('services/edge/main.mjs', { uid: edgeUid, gid: socketGid }, 'ready', process.env, [
      configPath,
    ]);
  await mutation('missing_socket', () => {});
  origin = await spawnSignaling();
  assert.equal(listeners().length, 0);
  assert.equal(lstatSync(runtime).mode & 0o7777, 0o710);
  assert.equal(lstatSync(socketPath).mode & 0o7777, 0o660);
  assert.equal(accessAs(edgeUid, socketGid), 'connected');
  assert.equal(accessAs(otherUid, otherUid), 'EACCES');

  for (const [label, options] of [
    ['edge_uid', { edgeUid: otherUid }],
    ['service_uid', { serviceUid: otherUid }],
    ['root_uid', { serviceUid: 0 }],
    ['socket_group', { socketGid: otherUid }],
    ['process_group', { edgeGid: otherUid }],
    ['relative_path', { socketPath: 'signal/origin.sock' }],
    ['unnormalized_path', { socketPath: runtime + '/../signal/origin.sock' }],
    ['wildcard_origin', { origin: 'https://*' }],
    ['unapproved_bind', { bind: '0.0.0.0' }],
    ['tcp_fallback_field', { upstream: 'tcp' }],
    ['mismatched_cert_key', { key: cert }],
    ['wrong_cert_identity', { origin: 'https://wrong-name.invalid:' + edgePort }],
    ['missing_distribution', { distribution: join(directory, 'absent') }],
  ])
    await mutation(
      label,
      () => writeConfig(options),
      () => writeConfig(),
    );

  for (const [label, path, mode, original] of [
    ['runtime_mode', runtime, 0o711, 0o710],
    ['socket_mode', socketPath, 0o666, 0o660],
    ['unsafe_ancestor', directory, 0o777, 0o755],
  ])
    await mutation(
      label,
      () => chmodSync(path, mode),
      () => chmodSync(path, original),
    );

  await mutation(
    'wrong_socket_owner',
    () => chownSync(socketPath, otherUid, socketGid),
    () => chownSync(socketPath, serviceUid, socketGid),
  );
  await mutation(
    'wrong_runtime_group',
    () => chownSync(runtime, serviceUid, otherUid),
    () => chownSync(runtime, serviceUid, socketGid),
  );
  await mutation(
    'runtime_access_acl',
    () => acl(runtime, 'access', 'set'),
    () => acl(runtime, 'access', 'remove'),
  );
  await mutation(
    'runtime_default_acl',
    () => acl(runtime, 'default', 'set'),
    () => acl(runtime, 'default', 'remove'),
  );
  const alias = join(directory, 'alias');
  symlinkSync(runtime, alias);
  await mutation(
    'directory_symlink',
    () => writeConfig({ socketPath: join(alias, 'origin.sock') }),
    () => writeConfig(),
  );
  const socketAlias = join(runtime, 'alias.sock');
  symlinkSync(socketPath, socketAlias);
  await mutation(
    'socket_symlink',
    () => writeConfig({ socketPath: socketAlias }),
    () => writeConfig(),
  );
  const regular = join(runtime, 'regular');
  writeFileSync(regular, '');
  await mutation(
    'regular_file',
    () => writeConfig({ socketPath: regular }),
    () => writeConfig(),
  );
  const supplementary = spawnSync(
    '/usr/bin/setpriv',
    [
      '--reuid=' + edgeUid,
      '--regid=' + socketGid,
      '--groups=' + socketGid + ',' + otherUid,
      '--',
      process.execPath,
      'services/edge/main.mjs',
      configPath,
    ],
    { encoding: 'utf8', timeout: 6000 },
  );
  assert.equal(supplementary.status, 1);
  assert.match(supplementary.stderr, /"event":"startup_failed"/);
  assert.equal(listeners().length, 0);
  results.push('extra_supplementary_group');

  const stalePath = join(runtime, 'stale.sock');
  const stale = spawn(
    process.execPath,
    [
      '-e',
      "const fs=require('node:fs');require('node:net').createServer().listen(process.argv[1],()=>{fs.chmodSync(process.argv[1],0o660);console.log('ready')})",
      stalePath,
    ],
    { uid: serviceUid, gid: socketGid, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  children.add(stale);
  const staleClosed = once(stale, 'close');
  await once(stale.stdout, 'data', { signal: AbortSignal.timeout(3000) });
  stale.kill('SIGKILL');
  await staleClosed;
  children.delete(stale);
  assert.equal(lstatSync(stalePath).isSocket(), true);
  await mutation(
    'stale_unix_socket',
    () => writeConfig({ socketPath: stalePath }),
    () => writeConfig(),
  );

  const collision = spawnSync(process.execPath, ['services/signaling/dist/main.js'], {
    uid: serviceUid,
    gid: socketGid,
    env,
    timeout: 5000,
    encoding: 'utf8',
  });
  assert.equal(collision.status, 1);
  assert.equal(listeners().length, 0);

  edge = await spawnEdge();
  assert.equal(listeners().length, 1);
  const health = await get(config, '/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.body, '{"status":"ok"}');
  const shell = await get(config, '/');
  assert.equal(shell.status, 200);
  assert.equal(shell.body, readFileSync(join(distribution, 'index.html'), 'utf8'));
  assert.match(shell.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal((await get(config, '/sw.js')).headers['cache-control'], 'no-cache');
  assert.equal((await get(config, '/.git/config')).status, 404);

  const client = new WebSocket(config.origin.replace('https:', 'wss:') + '/v2/signaling', {
    ca: readFileSync(cert),
    origin: config.origin,
    headers: { 'Driftless-Client-Address': 'private-fixture', Forwarded: 'private-fixture' },
  });
  await once(client, 'open');
  const pong = once(client, 'pong');
  client.ping();
  await pong;
  client.close();
  await once(client, 'close');
  let quiet;
  if (process.env.DRIFTLESS_EDGE_BROWSER === '1') {
    const browser = spawn(
      '/usr/bin/setpriv',
      [
        '--reuid=pwuser',
        '--regid=pwuser',
        '--clear-groups',
        '--',
        process.execPath,
        resolve('services/edge/test/product.mjs'),
        config.origin,
        cert,
        distribution,
      ],
      { stdio: 'inherit', timeout: 120_000 },
    );
    children.add(browser);
    const outcome = await once(browser, 'close');
    children.delete(browser);
    assert.deepEqual(outcome, [0, null], 'Sandboxed browser comparison');
  } else {
    const result = await quietResume(config.origin, readFileSync(cert));
    const logs = [...edge.output, ...origin.output].join('\n');
    assert.ok(
      [...result.sentinels].every((value) => !logs.includes(value)),
      'Sensitive log sentinel',
    );
    quiet = result.observations;
  }

  await stop(origin);
  assert.equal((await get(config, '/healthz')).status, 503);
  await stop(edge);
  assert.equal(listeners().length, 0);
  origin = await spawnSignaling();
  edge = await spawnEdge();
  assert.equal((await get(config, '/healthz')).status, 200);
  await stop(edge);
  await stop(origin);
  assert.equal(listeners().length, 0);

  console.log(
    JSON.stringify({
      node: process.version,
      negativeStartupCases: results,
      collision: 'refused',
      authorizedEdge: 'connected',
      unrelatedUid: 'EACCES',
      originTcpListeners: 0,
      privateHealth: 'passed',
      v2AndPong: 'passed',
      pairedRestart: 'passed',
      quietSharedSource: quiet,
    }),
  );
} finally {
  for (const child of children) child.kill('SIGKILL');
  rmSync(directory, { force: true, recursive: true });
}
