// Private fixture, reachable only on loopback in the offline test container.
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { performance } from 'node:perf_hooks';

const [socketPath, keyPath, certPath] = process.argv.slice(2);
const pending = new Map();
const upgraded = new Set();
let peakPending = 0;
let refusedPending = 0;
const edge = createServer(
  { key: readFileSync(keyPath), cert: readFileSync(certPath), maxHeaderSize: 8192 },
  (_request, response) => response.writeHead(404, { Connection: 'close' }).end(),
);

edge.on('connection', (socket) => {
  if (pending.size >= 128) {
    refusedPending += 1;
    socket.destroy();
    return;
  }
  const key = socket.remotePort;
  pending.set(key, { socket, until: performance.now() + 5000 });
  peakPending = Math.max(peakPending, pending.size);
  socket.once('close', () => pending.delete(key));
});
edge.on('clientError', (_error, socket) => socket.destroy());

function reject(socket, status = 503) {
  socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

edge.on('upgrade', (browser, downstream, buffered) => {
  const key = downstream.remotePort;
  const ownsPending = () => {
    const record = pending.get(key);
    return record !== undefined && performance.now() < record.until && !downstream.destroyed;
  };
  if (!ownsPending() || upgraded.size >= 256) {
    reject(downstream);
    return;
  }
  if (!['/v2/signaling', '/v1/signaling'].includes(browser.url) || !downstream.remoteAddress) {
    reject(downstream, 400);
    return;
  }
  // Rebuild the handshake from its allowed fields. All asserted sources and
  // other forwarding metadata from the client are discarded.
  const headers = {
    host: 'localhost',
    connection: 'Upgrade',
    upgrade: 'websocket',
    origin: browser.headers.origin,
    'sec-websocket-version': browser.headers['sec-websocket-version'],
    'sec-websocket-key': browser.headers['sec-websocket-key'],
    'driftless-client-address': downstream.remoteAddress,
  };
  for (const name of Object.keys(headers)) if (headers[name] === undefined) delete headers[name];
  const origin = request({ socketPath, path: browser.url, agent: false, headers });
  downstream.once('close', () => origin.destroy());
  origin.on('error', () => reject(downstream));
  origin.on('response', (response) => {
    response.resume();
    reject(downstream, response.statusCode ?? 503);
  });
  origin.on('upgrade', (response, upstream, data) => {
    if (!ownsPending()) {
      upstream.destroy();
      downstream.destroy();
      return;
    }
    pending.delete(key);
    upgraded.add(downstream);
    downstream.once('close', () => {
      upgraded.delete(downstream);
      upstream.destroy();
    });
    upstream.once('close', () => downstream.destroy());
    const raw = response.rawHeaders;
    const responseLines = [];
    for (let i = 0; i < raw.length; i += 2) responseLines.push(`${raw[i]}: ${raw[i + 1]}`);
    downstream.write(`HTTP/1.1 101 Switching Protocols\r\n${responseLines.join('\r\n')}\r\n\r\n`);
    if (data.length > 0) downstream.write(data);
    if (buffered.length > 0) upstream.write(buffered);
    downstream.pipe(upstream).pipe(downstream);
  });
  origin.end();
});

const sweep = setInterval(() => {
  const now = performance.now();
  for (const record of pending.values()) if (now >= record.until) record.socket.destroy();
}, 1000);

edge.listen(0, '127.0.0.1', () => process.send({ port: edge.address().port }));
process.on('message', () => {
  process.send({ pending: pending.size, upgraded: upgraded.size, peakPending, refusedPending });
});
process.on('SIGTERM', () => {
  clearInterval(sweep);
  for (const record of pending.values()) record.socket.destroy();
  for (const socket of upgraded) socket.destroy();
  edge.close(() => process.exit(0));
});
