import { createServer, createConnection } from 'node:net';
import { TLSSocket } from 'node:tls';
import { ipLiteral } from './config.mjs';
import {
  HEALTH_REQUEST,
  STREAM_WATERMARK,
  downstreamUpgrade,
  httpReply,
  one,
  readHead,
  requestHead,
  responseHead,
  upstreamRequest,
  validUpgrade,
  websocketAccept,
  websocketKey,
} from './http.mjs';
import { Ownership, PENDING_MS } from './ownership.mjs';
import { openAsset, SECURITY_HEADERS } from './static.mjs';

const SWEEP_MS = 50;
const BRIDGE_DRAIN_MS = 500;
const SHUTDOWN_MS = 2000;
const BACKLOG = 128;
const HEALTH_BODY = Buffer.from('{"status":"ok"}');
const ORIGIN_FAILURES = new Set([400, 403, 404, 426, 503]);

function dial(path) {
  return createConnection({ path, highWaterMark: STREAM_WATERMARK, allowHalfOpen: true });
}

async function originHealth(socket) {
  const reply = readHead(socket);
  socket.once('connect', () => socket.end(HEALTH_REQUEST));
  const { head, tail } = await reply;
  const response = head && responseHead(head);
  return (
    response?.status === 200 &&
    tail.length === 0 &&
    one(response.fields, 'content-type') === 'application/json'
  );
}

export async function verifyOriginReady(config, checkOrigin, signal) {
  checkOrigin();
  if (signal?.aborted) throw new Error('Edge startup interrupted');
  const socket = dial(config.socketPath);
  socket.on('error', () => socket.destroy());
  const abort = () => socket.destroy();
  signal?.addEventListener('abort', abort, { once: true });
  const started = performance.now();
  const deadline = setTimeout(abort, PENDING_MS);
  try {
    if (
      !(await originHealth(socket)) ||
      signal?.aborted ||
      performance.now() >= started + PENDING_MS
    ) {
      throw new Error('Signaling origin not ready');
    }
    checkOrigin();
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener('abort', abort);
    socket.destroy();
  }
}

export function createEdge({
  config,
  secureContext,
  checkOrigin,
  assets,
  log = () => {},
  clock = () => performance.now(),
}) {
  const owner = new Ownership(clock);
  let sweep;
  let stop;
  let closingListener = false;
  let resolveStop;
  let shutdownTimer;

  function recordEvent(record, event) {
    log(event, clock() - record.acceptedAt);
  }

  function settled(record) {
    owner.settle(record);
    finishStop();
  }

  function finishStop() {
    if (!resolveStop || !closingListener || owner.records.size !== 0) return;
    clearTimeout(shutdownTimer);
    resolveStop(true);
  }

  function closeRecord(record, reason) {
    if (record.state !== 'released' && record.state !== 'closing' && reason) {
      recordEvent(record, reason);
    }
    owner.teardown(record);
  }

  function current(record) {
    if (owner.eligible(record)) return true;
    closeRecord(record, 'expired');
    return false;
  }

  function reply(record, status, length = 0, headers = [], body) {
    if (!current(record) || record.responding) return;
    record.responding = true;
    const head = httpReply(status, length, headers);
    record.tls.once('finish', () => record.tls.destroy());
    record.tls.end(body ? Buffer.concat([head, body]) : head);
  }

  function attachOrigin(record, mode) {
    try {
      checkOrigin();
      if (!current(record)) return undefined;
      const socket = dial(config.socketPath);
      record.upstream = socket;
      socket.on('error', () => {
        if (mode === 'health') {
          socket.destroy();
        } else if (record.state === 'upgraded' || record.responding || record.committing) {
          closeRecord(record, 'bridge');
        } else {
          reply(record, 502, 0, SECURITY_HEADERS);
        }
      });
      socket.on('close', () => {
        record.upstreamClosed = true;
        if (record.state === 'upgraded') closeRecord(record, 'bridge');
        if (record.committing && record.state === 'reserved') closeRecord(record, 'bridge');
        settled(record);
      });
      return socket;
    } catch {
      recordEvent(record, 'origin');
      return undefined;
    }
  }

  async function serveHealth(record, method) {
    const socket = attachOrigin(record, 'health');
    const healthy = socket ? await originHealth(socket) : false;
    socket?.destroy();
    try {
      checkOrigin();
    } catch {
      reply(record, 503, 0, SECURITY_HEADERS);
      return;
    }
    if (!healthy) {
      reply(record, 503, 0, SECURITY_HEADERS);
      return;
    }
    reply(
      record,
      200,
      HEALTH_BODY.length,
      [...SECURITY_HEADERS, 'Content-Type: application/json', 'Cache-Control: no-store'],
      method === 'GET' ? HEALTH_BODY : undefined,
    );
  }

  function serveStatic(record, method, file) {
    if (!current(record)) return;
    try {
      record.file = openAsset(file);
    } catch {
      reply(record, 503, 0, SECURITY_HEADERS);
      return;
    }
    record.file.on('error', () => closeRecord(record));
    record.file.once('close', () => {
      record.fileClosed = true;
      settled(record);
    });
    if (method === 'HEAD' || file.size === 0) {
      record.file.destroy();
      reply(record, 200, file.size, file.headers);
      return;
    }
    record.responding = true;
    const head = httpReply(200, file.size, file.headers);
    record.tls.once('finish', () => record.tls.destroy());
    // Starting the bounded read only after the header flush also stops a
    // blocked downstream writer from pulling any file data in this phase.
    record.tls.write(head, (error) => {
      if (error || !current(record)) {
        closeRecord(record);
        return;
      }
      record.file.pipe(record.tls);
    });
  }

  function bridge(record, tail) {
    const { tls, upstream } = record;
    // These are already-read origin bytes following the authenticated 101.
    // Put them at the head of the native readable stream before piping.
    if (tail.length && !upstream.readableEnded) upstream.unshift(tail);
    const forward = (source, destination) => {
      const pump = () => {
        while (record.state === 'upgraded' && !destination.writableNeedDrain) {
          const size = Math.min(STREAM_WATERMARK, source.readableLength);
          if (size === 0) return;
          const chunk = source.read(size);
          if (chunk === null || !destination.write(chunk)) return;
        }
      };
      source.on('readable', pump);
      destination.on('drain', pump);
      pump();
    };
    forward(tls, upstream);
    forward(upstream, tls);
    function drain() {
      if (record.state !== 'upgraded') return;
      record.state = 'closing';
      record.closeBy = clock() + BRIDGE_DRAIN_MS;
      tls.end();
      upstream.end();
    }
    tls.once('end', drain);
    upstream.once('end', drain);
  }

  async function upgrade(record, key) {
    const encoded = upstreamRequest(config.host, config.origin, key, record.source);
    record.source = undefined;
    if (!encoded) {
      reply(record, 431, 0, SECURITY_HEADERS);
      return;
    }
    if (!owner.reserve(record)) {
      reply(record, 503, 0, SECURITY_HEADERS);
      return;
    }
    const upstream = attachOrigin(record, 'upgrade');
    if (!upstream) {
      reply(record, 503, 0, SECURITY_HEADERS);
      return;
    }
    const result = readHead(upstream);
    upstream.once('connect', () => {
      if (current(record) && record.tls.readableLength === 0) upstream.write(encoded);
      else closeRecord(record, 'request');
    });
    const { head, tail } = await result;
    if (!current(record) || record.responding) return;
    const parsed = head && responseHead(head);
    const accept = websocketAccept(key);
    if (!validUpgrade(parsed, accept)) {
      upstream.destroy();
      const status = parsed?.status;
      reply(record, ORIGIN_FAILURES.has(status) ? status : 502, 0, SECURITY_HEADERS);
      return;
    }
    // The first early origin byte must be compatible with an uncompressed
    // WebSocket frame. This rejects a second HTTP response before commitment.
    const first = tail.length > 0 ? tail[0] : undefined;
    if (first !== undefined && ((first & 0x70) !== 0 || (first & 0x0f) > 10)) {
      upstream.destroy();
      reply(record, 502, 0, SECURITY_HEADERS);
      return;
    }
    if (record.tls.readableLength > 0 || upstream.destroyed || upstream.readableEnded) {
      closeRecord(record, 'request');
      return;
    }
    record.committing = true;
    const response = downstreamUpgrade(accept);
    if (!current(record)) return;
    // The header reader leaves both streams paused. Observe EOF during the
    // response write without draining any bytes held for the bridge.
    const closed = () => closeRecord(record, 'bridge');
    const readable = function () {
      this.read(0);
    };
    for (const socket of [record.tls, upstream]) {
      socket.once('end', closed);
      socket.on('readable', readable);
    }
    record.tls.write(response, (error) => {
      for (const socket of [record.tls, upstream]) {
        socket.off('end', closed);
        socket.off('readable', readable);
      }
      if (error || record.tls.destroyed || upstream.destroyed || !owner.commit(record)) {
        closeRecord(record, 'bridge');
        return;
      }
      bridge(record, tail);
    });
  }

  async function route(record) {
    const result = await readHead(record.tls);
    if (!current(record)) return;
    if (!result.head) {
      if (result.error === 'size') reply(record, 431, 0, SECURITY_HEADERS);
      else closeRecord(record, 'header');
      return;
    }
    const request = await requestHead(result.head);
    if (!current(record)) return;
    if (
      !request ||
      result.tail.length !== 0 ||
      record.tls.readableLength !== 0 ||
      one(request.fields, 'host') !== config.host
    ) {
      reply(record, 400, 0, SECURITY_HEADERS);
      return;
    }
    const { method, target, fields } = request;
    const path = target.split('?', 1)[0];
    if (path === '/v2/signaling' || path === '/v1/signaling') {
      if (target !== path) {
        reply(record, 400, 0, SECURITY_HEADERS);
        return;
      }
      const key = websocketKey(request);
      if (!key) {
        reply(record, 400, 0, SECURITY_HEADERS);
        return;
      }
      if (path === '/v1/signaling') {
        reply(record, 426, 0, SECURITY_HEADERS);
        return;
      }
      if (one(fields, 'origin') !== config.origin) {
        reply(record, 403, 0, SECURITY_HEADERS);
        return;
      }
      await upgrade(record, key);
      return;
    }
    record.source = undefined;
    if (fields.has('upgrade')) {
      reply(record, 404, 0, SECURITY_HEADERS);
      return;
    }
    if (target === '/healthz') {
      if (owner.classify(record, 'health')) await serveHealth(record, method);
      else reply(record, 503, 0, SECURITY_HEADERS);
      return;
    }
    const asset = assets.get(target);
    if (!asset) reply(record, 404, 0, SECURITY_HEADERS);
    else if (owner.classify(record, 'static')) serveStatic(record, method, asset);
    else reply(record, 503, 0, SECURITY_HEADERS);
  }

  const listener = createServer({ pauseOnConnect: true, allowHalfOpen: true }, (raw) => {
    const acceptedAt = clock();
    const record = owner.accept(raw, acceptedAt);
    raw.on('error', () => {
      if (record) closeRecord(record, 'tls');
      else raw.destroy();
    });
    if (!record) {
      log('capacity', clock() - acceptedAt);
      raw.destroy();
      return;
    }
    raw.once('close', () => {
      if (record.tls) return;
      record.downstreamClosed = true;
      closeRecord(record);
      settled(record);
    });

    record.source = raw.remoteAddress;
    if (!ipLiteral(record.source)) {
      closeRecord(record, 'tls');
      return;
    }

    try {
      // The record captures the same raw object passed to this constructor.
      // Do not use the TLS wrapper's internal socket fields or endpoint tuple.
      const socket = new TLSSocket(raw, {
        isServer: true,
        secureContext,
        highWaterMark: STREAM_WATERMARK,
        ALPNProtocols: ['http/1.1'],
        enableTrace: false,
      });
      record.tls = socket;
      socket.on('error', () => closeRecord(record, 'tls'));
      socket.once('close', () => {
        record.downstreamClosed = true;
        if (!record.closeBy) closeRecord(record);
        settled(record);
      });
      socket.once('secure', () => {
        if (!current(record)) return;
        socket.disableRenegotiation();
        void route(record).catch(() => closeRecord(record, 'request'));
      });
    } catch {
      closeRecord(record, 'tls');
    }
  });

  return {
    bridgeBuffers() {
      return [...owner.records]
        .filter((record) => record.state === 'upgraded')
        .map(({ tls, upstream }) => ({
          downstreamReadable: tls.readableLength,
          upstreamReadable: upstream.readableLength,
          inboundWritable: upstream.writableLength,
          outboundWritable: tls.writableLength,
          inboundBlocked: upstream.writableNeedDrain,
          outboundBlocked: tls.writableNeedDrain,
        }));
    },
    snapshot() {
      return {
        ...owner.count,
        closing: [...owner.records].filter((record) => record.state === 'closing').length,
        records: owner.records.size,
        upstream: [...owner.records].filter((record) => record.upstream && !record.upstreamClosed)
          .length,
      };
    },
    async listen() {
      await new Promise((resolve, reject) => {
        listener.once('error', reject);
        listener.listen({ host: config.bind, port: config.port, backlog: BACKLOG }, resolve);
      });
      listener.removeAllListeners('error');
      listener.on('error', () => this.close());
      sweep = setInterval(() => owner.sweep(), SWEEP_MS);
      return listener.address();
    },
    close() {
      if (stop) return stop;
      owner.stop();
      clearInterval(sweep);
      stop = new Promise((resolve) => {
        resolveStop = resolve;
        shutdownTimer = setTimeout(() => resolve(false), SHUTDOWN_MS);
        listener.close(() => {
          closingListener = true;
          finishStop();
        });
      });
      return stop;
    },
  };
}
