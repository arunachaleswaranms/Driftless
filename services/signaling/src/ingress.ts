import { execFileSync } from 'node:child_process';
import { lstatSync, chmodSync, chownSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, isAbsolute, normalize } from 'node:path';

export const CLIENT_ADDRESS_HEADER = 'driftless-client-address';
export const MAX_PENDING_CONNECTIONS = 128;
export const MAX_HEADER_BYTES = 8192;
export const PENDING_LEASE_MS = 5000;

export interface TrustedUnixIngress {
  readonly path: string;
  readonly serviceUid: number;
  readonly proxyUid: number;
  readonly socketGid: number;
}

export function isLoopbackBind(host: string): boolean {
  return host === '127.0.0.1' || host === '::1';
}

export function directSource(remoteAddress: string | undefined): Uint8Array | undefined {
  if (remoteAddress === undefined) return undefined;
  const source = parseSource(remoteAddress);
  if (source?.length === 4 && source[0] === 127) return source;
  return remoteAddress === '::1' ? source : undefined;
}

export function trustedSource(rawHeaders: readonly string[]): Uint8Array | undefined {
  let assertion: string | undefined;
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (rawHeaders[i]?.toLowerCase() !== CLIENT_ADDRESS_HEADER) continue;
    if (assertion !== undefined) return undefined;
    assertion = rawHeaders[i + 1];
    if (assertion === undefined) return undefined;
  }
  return assertion === undefined ? undefined : parseSource(assertion);
}

function ipv4Bytes(input: string): number[] {
  return input.split('.').map(Number);
}

/** Strict literal validation, then byte normalization for source attribution. */
function parseSource(input: string): Uint8Array | undefined {
  if (input.length > 45 || !/^[0-9A-Fa-f:.]+$/.test(input)) return undefined;
  const family = isIP(input);
  if (family === 4) return Uint8Array.from(ipv4Bytes(input));
  if (family !== 6) return undefined;

  let literal = input;
  if (literal.includes('.')) {
    const start = literal.lastIndexOf(':') + 1;
    const bytes = Buffer.from(ipv4Bytes(literal.slice(start)));
    literal =
      literal.slice(0, start) +
      bytes.readUInt16BE(0).toString(16) +
      ':' +
      bytes.readUInt16BE(2).toString(16);
  }
  const parseHextets = (part: string): number[] =>
    part === '' ? [] : part.split(':').map((hex) => Number.parseInt(hex, 16));
  const [before = '', after] = literal.split('::');
  const head = parseHextets(before);
  const tail = after === undefined ? [] : parseHextets(after);
  const bytes = Buffer.alloc(16);
  head.forEach((part, i) => bytes.writeUInt16BE(part, i * 2));
  tail.forEach((part, i) => bytes.writeUInt16BE(part, (8 - tail.length + i) * 2));
  if (bytes.subarray(0, 10).every((part) => part === 0) && bytes.readUInt16BE(10) === 0xffff) {
    return bytes.subarray(12);
  }
  return bytes.subarray(0, 8);
}

function unsafeIngress(): never {
  throw new Error('Trusted signaling ingress configuration is unsafe.');
}

const LIST_OPTIONS = {
  encoding: 'utf8',
  env: { LC_ALL: 'C' },
  timeout: 1000,
  stdio: 'pipe',
} as const;

/** POSIX mode bits alone cannot establish exclusivity in the presence of ACLs. */
function verifyAccessAcl(path: string): void {
  if (process.platform === 'linux') {
    const listing = execFileSync('/bin/ls', ['-ldn', '--', path], LIST_OPTIONS);
    if (!/^[ds][rwxstST-]{9}\.?\s/.test(listing)) unsafeIngress();
    return;
  }
  if (process.platform === 'darwin') {
    const listing = execFileSync('/bin/ls', ['-ledn', path], LIST_OPTIONS);
    if (listing.split('\n').some((line) => /^\s+\d+:.*\ballow\b/.test(line))) unsafeIngress();
    return;
  }
  unsafeIngress();
}

export function verifyUnixDirectory(ingress: TrustedUnixIngress): void {
  if (
    !isAbsolute(ingress.path) ||
    normalize(ingress.path) !== ingress.path ||
    ingress.path.endsWith('/') ||
    /[\0\r\n]/.test(ingress.path) ||
    ingress.serviceUid <= 0 ||
    ingress.proxyUid <= 0 ||
    ingress.serviceUid === ingress.proxyUid ||
    ingress.socketGid <= 0 ||
    process.getuid?.() !== ingress.serviceUid ||
    process.getgroups?.().includes(ingress.socketGid) !== true
  )
    unsafeIngress();
  if (
    process.platform === 'linux' &&
    !execFileSync('/bin/ls', ['--version'], LIST_OPTIONS).startsWith('ls (GNU coreutils)')
  )
    unsafeIngress();

  const runtime = dirname(ingress.path);
  let prefix = '';
  for (const component of runtime.split('/').filter(Boolean)) {
    prefix += `/${component}`;
    const stat = lstatSync(prefix);
    if (!stat.isDirectory()) unsafeIngress();
    verifyAccessAcl(prefix);
    if (prefix === runtime) {
      if (
        stat.uid !== ingress.serviceUid ||
        stat.gid !== ingress.socketGid ||
        (stat.mode & 0o7777) !== 0o710
      )
        unsafeIngress();
    } else if ((stat.uid !== 0 && stat.uid !== ingress.serviceUid) || (stat.mode & 0o022) !== 0)
      unsafeIngress();
  }
}

export function verifyUnixSocket(ingress: TrustedUnixIngress): void {
  verifyUnixDirectory(ingress);
  const current = lstatSync(ingress.path);
  if (!current.isSocket() || current.uid !== ingress.serviceUid) unsafeIngress();
  if (current.gid !== ingress.socketGid)
    chownSync(ingress.path, ingress.serviceUid, ingress.socketGid);
  chmodSync(ingress.path, 0o660);
  const stat = lstatSync(ingress.path);
  verifyAccessAcl(ingress.path);
  if (
    !stat.isSocket() ||
    stat.ino !== current.ino ||
    stat.dev !== current.dev ||
    stat.uid !== ingress.serviceUid ||
    stat.gid !== ingress.socketGid ||
    (stat.mode & 0o7777) !== 0o660
  )
    unsafeIngress();
}
