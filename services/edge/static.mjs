import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  createReadStream,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { STREAM_WATERMARK } from './http.mjs';

const MAX_FILES = 128;
const MAX_ASSET_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const TYPES = new Map([
  ['html', 'text/html; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['js', 'text/javascript; charset=utf-8'],
  ['png', 'image/png'],
  ['svg', 'image/svg+xml'],
  ['webmanifest', 'application/manifest+json'],
]);

export const SECURITY_HEADERS = [
  'Strict-Transport-Security: max-age=31536000',
  "Content-Security-Policy: default-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options: nosniff',
  'Referrer-Policy: no-referrer',
  'Permissions-Policy: camera=(), microphone=(), geolocation=()',
];

function unsafe() {
  throw new Error('Unsafe web distribution');
}

function safeName(name) {
  return (
    /^(index\.html|sw\.js|manifest\.webmanifest)$/.test(name) ||
    /^assets\/[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]+\.(js|css)$/.test(name) ||
    /^icons\/[a-zA-Z0-9_-]+\.(png|svg)$/.test(name)
  );
}

function identity(current, expected) {
  return (
    current.dev === expected.dev &&
    current.ino === expected.ino &&
    current.size === expected.size &&
    current.ctimeNs === expected.ctimeNs
  );
}

function inspectDirectory(root) {
  for (let path = root; ; path = dirname(path)) {
    const stat = lstatSync(path);
    if (!stat.isDirectory()) unsafe();
    if (path === '/') return;
  }
}

function inventory(root) {
  inspectDirectory(root);
  const names = [];
  for (const name of readdirSync(root)) {
    if (name === 'assets' || name === 'icons') {
      const folder = join(root, name);
      if (!lstatSync(folder).isDirectory()) unsafe();
      for (const entry of readdirSync(folder)) names.push(name + '/' + entry);
    } else {
      names.push(name);
    }
  }
  if (names.length > MAX_FILES || !names.every(safeName)) unsafe();
  if (!['index.html', 'sw.js', 'manifest.webmanifest'].every((name) => names.includes(name)))
    unsafe();
  return names.sort();
}

function load(root) {
  let total = 0;
  return inventory(root).map((name) => {
    const path = join(root, name);
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd, { bigint: true });
      const size = Number(stat.size);
      total += size;
      if (!stat.isFile() || size > MAX_ASSET_BYTES || total > MAX_TOTAL_BYTES) unsafe();
      const bytes = readFileSync(fd);
      if (bytes.length !== size || !identity(fstatSync(fd, { bigint: true }), stat)) unsafe();
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      return { name, path, stat, size, sha256 };
    } finally {
      closeSync(fd);
    }
  });
}

export function buildManifest(root) {
  return Object.fromEntries(load(root).map(({ name, sha256 }) => [name, sha256]));
}

export function verifyStatic(root, manifestPath) {
  const stat = lstatSync(manifestPath);
  if (!stat.isFile() || stat.size > 16 * 1024 || manifestPath.startsWith(root + '/')) unsafe();
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const files = load(root);
  if (
    !manifest ||
    Object.keys(manifest).length !== files.length ||
    files.some(({ name, sha256 }) => !Object.hasOwn(manifest, name) || manifest[name] !== sha256)
  )
    unsafe();
  const routes = new Map();
  for (const file of files) {
    const type = TYPES.get(file.name.split('.').at(-1));
    const cache = file.name.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : 'no-cache';
    file.headers = [...SECURITY_HEADERS, `Content-Type: ${type}`, `Cache-Control: ${cache}`];
    routes.set('/' + file.name, file);
  }
  routes.set('/', routes.get('/index.html'));
  return routes;
}

export function openAsset(file) {
  const fd = openSync(file.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile() || !identity(stat, file.stat)) unsafe();
    return createReadStream(file.path, {
      fd,
      highWaterMark: STREAM_WATERMARK,
      end: Math.max(0, file.size - 1),
    });
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
