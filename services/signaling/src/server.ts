import { lstatSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import {
  MAX_SIGNALING_MESSAGE_BYTES,
  RETIRED_SIGNALING_PATH,
  SIGNALING_PATH,
} from '@driftless/protocol';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { AdmissionLimiter } from './admission.js';
import { createServiceClock } from './clock.js';
import type { SignalingListener } from './config.js';
import { MAX_UPGRADED_TRANSPORTS, SignalingController, type Connection } from './controller.js';
import type { RandomSource } from './credentials.js';
import {
  directSource,
  isLoopbackBind,
  MAX_HEADER_BYTES,
  MAX_PENDING_CONNECTIONS,
  PENDING_LEASE_MS,
  trustedSource,
  verifyUnixDirectory,
  verifyUnixSocket,
} from './ingress.js';
import { silentLogger, type Logger } from './logger.js';
import type { RateLimit } from './rateLimiter.js';
import { RoomStore } from './roomStore.js';
import type { RtcConfigIssuer } from './rtcConfig.js';
import { timerScheduler, type ScheduledTask, type Scheduler } from './scheduler.js';

export { SIGNALING_PATH };
export const HEALTH_PATH = '/healthz';

/** Interval of the single expiry sweep shared by all rooms. */
export const DEFAULT_SWEEP_INTERVAL_MS = 1000;

/** Implementation bound on concurrent WebSocket connections. */
export const DEFAULT_MAX_CONNECTIONS = MAX_UPGRADED_TRANSPORTS;
export const MAX_OUTPUT_BUFFER_BYTES = 128 * 1024;

/** How long shutdown waits for clients to finish the close handshake. */
export const DEFAULT_SHUTDOWN_GRACE_MS = 2000;

/**
 * Provisional default reconnect grace period: how long a participant whose
 * connection was lost keeps its membership. An implementation bound, not a
 * user-experience guarantee.
 */
export const DEFAULT_RECONNECT_GRACE_MS = 30_000;

/**
 * Provisional default interval of WebSocket protocol pings. A connection that
 * has not answered the previous ping when the next one is due is treated as
 * lost, so a dead path is detected within two intervals: at most 10 seconds
 * after it died. Only then is the participant unbound and its reconnect
 * grace started, and only then can its own authenticated resume succeed; a
 * client that comes back sooner is refused with SESSION_UNAVAILABLE and
 * retries on its bounded schedule. 5 seconds keeps that stale-socket window
 * well inside a 30-second recovery target on a mobile network that drops a
 * socket silently. This is signaling transport liveness only: it is not an
 * application message, is not rate limited, carries nothing, and is
 * unrelated to the Local Sync SYNC heartbeat on the peer data channel.
 */
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 5000;

export type SignalingServerOptions = SignalingListener & {
  /** Exact origins allowed to open a WebSocket. Never a wildcard. */
  readonly allowedOrigins: readonly string[];
  readonly roomTtlMs: number;
  readonly reconnectGraceMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly maxRooms?: number;
  readonly logger?: Logger;
  readonly clock?: () => number;
  readonly random?: RandomSource;
  readonly scheduler?: Scheduler;
  readonly sweepIntervalMs?: number;
  readonly maxConnections?: number;
  readonly rateLimit?: RateLimit;
  readonly shutdownGraceMs?: number;
  /** Issues ICE configurations, including TURN credentials, to room members. */
  readonly rtcConfig?: RtcConfigIssuer;
};

export interface SignalingServer {
  /** Starts listening. Resolves with the bound address. Rejects if stopped meanwhile. */
  start(): Promise<{ host: string; port: number } | { path: string }>;
  /**
   * Refuses new connections, closes every connection, stops the sweep, and
   * stops listening. Waits for a pending start. Repeated calls share one stop.
   */
  stop(): Promise<void>;
  /** Live connection count, for tests. */
  readonly connectionCount: number;
  /** Active room count, for tests. */
  readonly roomCount: number;
  readonly pendingConnectionCount: number;
  readonly sourceKeyCount: number;
  readonly transportCounts: SignalingController['transportCounts'];
}

type UpgradeRejection =
  'path' | 'version' | 'query' | 'origin' | 'source' | 'capacity' | 'stopping';

const UPGRADE_STATUS: Readonly<Record<UpgradeRejection, [number, string]>> = {
  path: [404, 'Not Found'],
  version: [426, 'Upgrade Required'],
  query: [400, 'Bad Request'],
  origin: [403, 'Forbidden'],
  source: [403, 'Forbidden'],
  capacity: [503, 'Service Unavailable'],
  stopping: [503, 'Service Unavailable'],
};

export function createSignalingServer(options: SignalingServerOptions): SignalingServer {
  const logger = options.logger ?? silentLogger;
  const clock = options.clock ?? createServiceClock();
  const admission = new AdmissionLimiter(clock());
  const scheduler = options.scheduler ?? timerScheduler;
  const allowedOrigins = new Set(options.allowedOrigins);
  if (allowedOrigins.has('*') || allowedOrigins.has('null')) {
    throw new Error('Allowed origins must be exact origins.');
  }
  if (options.unix === undefined) {
    if (!isLoopbackBind(options.host) || process.env.NODE_ENV === 'production') {
      throw new Error('Direct signaling is available only on a development loopback listener.');
    }
  } else if (
    allowedOrigins.size === 0 ||
    [...allowedOrigins].some((origin) => {
      const parsed = new URL(origin);
      return parsed.protocol !== 'https:' || parsed.origin !== origin || origin.includes('*');
    })
  ) {
    throw new Error('Trusted signaling requires exact HTTPS origins.');
  }
  const maxConnections = options.maxConnections ?? DEFAULT_MAX_CONNECTIONS;

  const store = new RoomStore({
    roomTtlMs: options.roomTtlMs,
    reconnectGraceMs: options.reconnectGraceMs ?? DEFAULT_RECONNECT_GRACE_MS,
    ...(options.maxRooms === undefined ? {} : { maxRooms: Math.min(options.maxRooms, 256) }),
    ...(options.random === undefined ? {} : { random: options.random }),
  });
  const controller = new SignalingController({
    store,
    logger,
    clock,
    maxConnections,
    admission,
    ...(options.random === undefined ? {} : { random: options.random }),
    ...(options.rateLimit === undefined ? {} : { rateLimit: options.rateLimit }),
    ...(options.rtcConfig === undefined ? {} : { rtcConfig: options.rtcConfig }),
  });

  const pending = new Map<Duplex, number>();
  const health = new Map<Duplex, number>();
  const httpServer = createServer(
    {
      maxHeaderSize: MAX_HEADER_BYTES,
      headersTimeout: 0,
      requestTimeout: 0,
    },
    handleRequest,
  );
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_SIGNALING_MESSAGE_BYTES,
    perMessageDeflate: false,
    clientTracking: false,
  });
  /** Native transports used to wait for observed closure during shutdown. */
  const sockets = new Set<WebSocket>();
  let sweep: ScheduledTask | undefined;
  let heartbeat: ScheduledTask | undefined;
  let starting: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  let accepting = false;
  // Read through a function: stop() can begin while start() awaits, which
  // control-flow narrowing does not model.
  const isStopping = (): boolean => stopping !== undefined;

  httpServer.on('connection', (socket) => {
    if (!accepting || pending.size >= MAX_PENDING_CONNECTIONS) {
      socket.destroy();
      return;
    }
    pending.set(socket, clock() + PENDING_LEASE_MS);
    socket.once('close', () => {
      pending.delete(socket);
      health.delete(socket);
    });
    socket.on('error', () => {
      if (pending.has(socket) || health.has(socket)) socket.destroy();
    });
  });

  httpServer.on('clientError', (_error, socket) => {
    socket.destroy();
  });

  function pendingEligible(socket: Duplex, now: number): boolean {
    const deadline = pending.get(socket);
    if (deadline !== undefined && now < deadline) return true;
    socket.destroy();
    return false;
  }

  httpServer.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const now = clock();
    if (!pendingEligible(socket, now)) return;
    const rejection = checkUpgrade(request);
    if (rejection !== undefined) {
      rejectUpgrade(socket, rejection);
      return;
    }
    const address =
      options.unix === undefined
        ? directSource(request.socket.remoteAddress)
        : trustedSource(request.rawHeaders);
    if (address === undefined) {
      rejectUpgrade(socket, 'source');
      return;
    }
    const sourceTag = admission.sourceTag(address);
    if (!admission.permit('upgrade', sourceTag, now)) {
      rejectUpgrade(socket, 'capacity');
      return;
    }
    let ws: WebSocket | undefined;
    const connection: Connection | undefined = controller.reserveUpgrade(
      {
        send(text) {
          if (ws?.readyState !== WebSocket.OPEN) return;
          if (ws.bufferedAmount + Buffer.byteLength(text) > MAX_OUTPUT_BUFFER_BYTES) {
            return false;
          }
          ws.send(text);
          return true;
        },
        close(code, reason) {
          ws?.close(code, reason);
        },
        ping() {
          if (ws?.readyState === WebSocket.OPEN) ws.ping();
        },
        terminate() {
          ws?.terminate();
        },
      },
      now,
      sourceTag,
    );
    if (connection === undefined) {
      rejectUpgrade(socket, 'capacity');
      return;
    }
    try {
      wss.handleUpgrade(request, socket, head, (upgraded) => {
        ws = upgraded;
        pending.delete(socket);
        acceptConnection(upgraded, connection);
      });
    } catch {
      socket.destroy();
    } finally {
      // With no asynchronous verifyClient hook, a rejected upgrade has
      // returned without installing a live WebSocket.
      if (ws === undefined) connection.transportClosed(1006);
    }
  });

  function checkUpgrade(request: IncomingMessage): UpgradeRejection | undefined {
    if (isStopping()) return 'stopping';
    const url = request.url ?? '';
    const queryStart = url.indexOf('?');
    const path = queryStart === -1 ? url : url.slice(0, queryStart);
    if (path !== SIGNALING_PATH && path !== RETIRED_SIGNALING_PATH) return 'path';
    // Refusing any query keeps credentials out of URLs, and so out of proxy
    // and access logs.
    if (queryStart !== -1) return 'query';
    if (path === RETIRED_SIGNALING_PATH) return 'version';
    // Origin is a browser-enforced policy layer, not authentication: a
    // non-browser client can send any value. A missing Origin is refused.
    const origin = request.headers.origin;
    if (origin === undefined || !allowedOrigins.has(origin)) return 'origin';
    if (!controller.hasUpgradeCapacity) return 'capacity';
    return undefined;
  }

  function rejectUpgrade(socket: Duplex, reason: UpgradeRejection): void {
    const [status, text] = UPGRADE_STATUS[reason];
    logger.log({ event: 'upgrade_rejected', reason, status });
    // Destroy only after the response has been flushed, so the client
    // receives the status instead of a reset.
    socket.once('finish', () => {
      socket.destroy();
    });
    socket.end(
      `HTTP/1.1 ${String(status)} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
  }

  function acceptConnection(ws: WebSocket, connection: Connection): void {
    sockets.add(ws);
    // Browsers answer protocol pings themselves; no application message is involved.
    ws.on('pong', () => {
      connection.pong();
    });
    // Set when ws itself closes the connection because the client broke the
    // WebSocket protocol; such a close is a policy violation, not a loss.
    let policyViolation = false;
    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) connection.receiveBinary();
      else connection.receiveText(() => rawDataToText(data));
    });
    ws.on('error', (error: Error & { code?: string }) => {
      // ws closes the connection itself after these errors. Only a fixed
      // classification is logged, never the error text.
      const detail =
        error.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH'
          ? 'oversized'
          : typeof error.code === 'string' && error.code.startsWith('WS_ERR_')
            ? 'invalid_frame'
            : 'socket';
      if (detail !== 'socket') policyViolation = true;
      if (policyViolation) connection.transportViolation();
      else connection.transportFailed();
      logger.log({ event: 'transport_error', connection: connection.id, detail });
    });
    ws.on('close', (code: number) => {
      sockets.delete(ws);
      connection.transportClosed(code, policyViolation);
    });
  }

  function handleRequest(request: IncomingMessage, response: ServerResponse): void {
    if (!pendingEligible(request.socket, clock())) return;
    const url = request.url ?? '';
    const path = url.split('?', 1)[0];
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Connection', 'close');
    if (isStopping()) {
      response.writeHead(503).end();
      return;
    }
    if (path === HEALTH_PATH) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      const deadline = pending.get(request.socket);
      if (health.size >= 1 || deadline === undefined) {
        response.writeHead(503).end();
        return;
      }
      pending.delete(request.socket);
      health.set(request.socket, deadline);
      // Deliberately minimal: no counts, identifiers, versions, or environment.
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(request.method === 'HEAD' ? undefined : '{"status":"ok"}');
      return;
    }
    response.writeHead(404).end();
  }

  return {
    get connectionCount() {
      return controller.connectionCount;
    },
    get roomCount() {
      return store.roomCount;
    },
    get pendingConnectionCount() {
      return pending.size;
    },
    get sourceKeyCount() {
      return admission.keyCounts.source;
    },
    get transportCounts() {
      return controller.transportCounts;
    },

    async start() {
      if (stopping !== undefined || starting !== undefined) {
        throw new Error('The server can be started only once.');
      }
      if (options.unix !== undefined) {
        verifyUnixDirectory(options.unix);
        if (lstatSync(options.unix.path, { throwIfNoEntry: false }) !== undefined) {
          throw new Error('Trusted signaling socket path already exists.');
        }
      }
      starting = new Promise<void>((resolve, reject) => {
        httpServer.once('error', reject);
        const listening = () => {
          httpServer.off('error', reject);
          resolve();
        };
        if (options.unix === undefined) httpServer.listen(options.port, options.host, listening);
        else httpServer.listen(options.unix.path, listening);
      });
      await starting;
      // stop() was called while listening began; it now closes the server.
      if (isStopping()) throw new Error('The server was stopped during start.');
      try {
        if (options.unix !== undefined) verifyUnixSocket(options.unix);
      } catch (error) {
        stopping ??= shutdown();
        await stopping;
        throw error;
      }
      accepting = true;
      sweep = scheduler.every(options.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS, () => {
        try {
          const now = clock();
          for (const [socket, deadline] of pending) if (now >= deadline) socket.destroy();
          for (const [socket, deadline] of health) if (now >= deadline) socket.destroy();
          admission.sweep(now);
          controller.sweep(now);
        } catch {
          logger.log({ event: 'internal_error', context: 'sweep' });
        }
      });
      heartbeat = scheduler.every(
        options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS,
        () => {
          controller.heartbeat();
        },
      );
      if (options.unix !== undefined) {
        logger.log({ event: 'server_started', mode: 'trusted-unix-proxy' });
        return { path: options.unix.path };
      }
      const address = httpServer.address() as AddressInfo;
      logger.log({ event: 'server_started', mode: 'direct-loopback', port: address.port });
      return { host: options.host, port: address.port };
    },

    stop() {
      stopping ??= shutdown();
      return stopping;
    },
  };

  async function shutdown(): Promise<void> {
    // Let a pending listen settle first, so the server cannot start listening
    // after this shutdown has finished.
    await starting?.catch(() => undefined);
    sweep?.cancel();
    sweep = undefined;
    heartbeat?.cancel();
    heartbeat = undefined;
    admission.clear();
    for (const socket of pending.keys()) socket.destroy();
    for (const socket of health.keys()) socket.destroy();
    const closing = [...sockets.keys()].map(
      (ws) =>
        new Promise<void>((resolve) => {
          ws.once('close', () => {
            resolve();
          });
        }),
    );
    controller.shutdown();
    let grace: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(closing),
      new Promise<void>((resolve) => {
        grace = setTimeout(resolve, options.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS);
      }),
    ]);
    clearTimeout(grace);
    for (const ws of sockets.keys()) ws.terminate();
    await new Promise<void>((resolve) => {
      wss.close(() => {
        resolve();
      });
    });
    if (httpServer.listening) {
      await new Promise<void>((resolve, reject) => {
        httpServer.close((error) => {
          if (error === undefined) resolve();
          else reject(error);
        });
        httpServer.closeAllConnections();
      });
    }
    logger.log({ event: 'server_stopped' });
  }
}

function rawDataToText(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}
