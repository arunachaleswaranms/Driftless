import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, isAbsolute, normalize } from 'node:path';
import { constants, X509Certificate, createPrivateKey } from 'node:crypto';
import { createSecureContext } from 'node:tls';

function fail() {
  throw new Error('Unsafe edge configuration');
}

function absolute(path) {
  if (
    typeof path !== 'string' ||
    !isAbsolute(path) ||
    normalize(path) !== path ||
    path.endsWith('/') ||
    /[\0\r\n]/.test(path)
  )
    fail();
  return path;
}

export function ipLiteral(value) {
  return (
    typeof value === 'string' &&
    value.length <= 45 &&
    /^[0-9a-f:.]+$/i.test(value) &&
    isIP(value) !== 0
  );
}

function identity(value) {
  if (!Number.isInteger(value) || value <= 0 || value >= 0xffffffff) fail();
  return value;
}

export function readConfig(configFile) {
  const file = absolute(configFile);
  if (!lstatSync(file).isFile() || lstatSync(file).size > 16 * 1024) fail();
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const allowed = [
    'mode',
    'bind',
    'port',
    'origin',
    'certificate',
    'key',
    'distribution',
    'manifest',
    'socketPath',
    'serviceUid',
    'edgeUid',
    'edgeGid',
    'socketGid',
  ];
  if (
    !config ||
    Object.keys(config).length !== allowed.length ||
    !allowed.every((name) => Object.hasOwn(config, name))
  )
    fail();
  if (
    !ipLiteral(config.bind) ||
    !Number.isInteger(config.port) ||
    config.port < 1 ||
    config.port > 65535
  )
    fail();
  if (config.mode !== 'private' && config.mode !== 'public') fail();
  if (config.mode === 'private' && config.bind !== '127.0.0.1' && config.bind !== '::1') fail();
  const url = new URL(config.origin);
  if (
    url.protocol !== 'https:' ||
    url.origin !== config.origin ||
    url.href !== config.origin + '/' ||
    url.hostname.includes('*') ||
    url.hostname.length > 253 ||
    Number(url.port || 443) !== config.port
  )
    fail();
  for (const name of ['certificate', 'key', 'distribution', 'manifest', 'socketPath']) {
    absolute(config[name]);
  }
  if (Buffer.byteLength(config.socketPath) > 107) fail();
  for (const name of ['serviceUid', 'edgeUid', 'edgeGid', 'socketGid']) identity(config[name]);
  if (config.serviceUid === config.edgeUid) fail();
  return { ...config, host: url.host, hostname: url.hostname };
}

const LIST = { encoding: 'utf8', env: { LC_ALL: 'C' }, timeout: 500, maxBuffer: 4096 };

function noAcl(path, stat) {
  const listing = execFileSync('/bin/ls', ['-ldn', '--', path], LIST);
  const token = listing.split(/\s/, 1)[0];
  const expected = stat.isDirectory() ? 'd' : 's';
  if (!/^[ds][rwxstST-]{9}\.?$/.test(token) || token[0] !== expected) fail();
}

function sameObject(a, b) {
  return (
    a.ino === b.ino && a.dev === b.dev && a.uid === b.uid && a.gid === b.gid && a.mode === b.mode
  );
}

export function verifyOrigin(config) {
  const groups = process.getgroups?.();
  if (
    process.platform !== 'linux' ||
    process.getuid() !== config.edgeUid ||
    process.geteuid() !== config.edgeUid ||
    process.getgid() !== config.edgeGid ||
    process.getegid() !== config.edgeGid ||
    !groups.includes(config.socketGid) ||
    groups.some((group) => group !== config.edgeGid && group !== config.socketGid) ||
    !execFileSync('/bin/ls', ['--version'], LIST).startsWith('ls (GNU coreutils)')
  )
    fail();
  const runtime = dirname(config.socketPath);
  const pins = new Map();
  let prefix = '';
  for (const component of ['.', ...absolute(config.socketPath).slice(1).split('/')]) {
    prefix = prefix === '' ? '/' : prefix === '/' ? '/' + component : prefix + '/' + component;
    const stat = lstatSync(prefix, { bigint: true });
    const mode = Number(stat.mode & 0o7777n);
    const service = stat.uid === BigInt(config.serviceUid);
    const group = stat.gid === BigInt(config.socketGid);
    if (prefix === config.socketPath) {
      if (!stat.isSocket() || !service || !group || mode !== 0o660) fail();
    } else if (!stat.isDirectory()) {
      fail();
    } else if (prefix === runtime) {
      if (!service || !group || mode !== 0o710) fail();
    } else if ((stat.uid !== 0n && !service) || (mode & 0o022) !== 0) {
      fail();
    }
    noAcl(prefix, stat);
    pins.set(prefix, stat);
  }
  // Fail closed on path replacement. A coordinated origin restart requires
  // an edge restart and a new ACL and readiness verification.
  return () => {
    for (const [path, original] of pins) {
      const current = lstatSync(path, { bigint: true });
      if (!sameObject(current, original)) fail();
      if (current.ctimeNs !== original.ctimeNs) {
        noAcl(path, current);
        pins.set(path, current);
      }
    }
  };
}

export function edgeTls(config) {
  const certStat = lstatSync(config.certificate);
  const keyStat = lstatSync(config.key);
  if (
    !certStat.isFile() ||
    certStat.size > 128 * 1024 ||
    !keyStat.isFile() ||
    keyStat.size > 32 * 1024 ||
    keyStat.uid !== config.edgeUid ||
    (keyStat.mode & 0o077) !== 0
  )
    fail();
  const cert = readFileSync(config.certificate);
  const key = readFileSync(config.key);
  const leaf = new X509Certificate(cert);
  const name = config.hostname.replace(/^\[|\]$/g, '');
  if (
    !(isIP(name) ? leaf.checkIP(name) : leaf.checkHost(name)) ||
    !leaf.checkPrivateKey(createPrivateKey(key)) ||
    Date.now() < Date.parse(leaf.validFrom) ||
    Date.now() >= Date.parse(leaf.validTo)
  )
    fail();
  return createSecureContext({
    cert,
    key,
    minVersion: 'TLSv1.2',
    secureOptions: constants.SSL_OP_NO_RENEGOTIATION,
  });
}
