import { request } from 'node:http';
import { createConnection } from 'node:net';
import type { Duplex } from 'node:stream';
import {
  MAX_ICE_CANDIDATE_BYTES,
  MAX_ICE_CANDIDATES_PER_NEGOTIATION,
  MAX_SDP_BYTES,
  MAX_SIGNALING_MESSAGE_BYTES,
  type ParticipantId,
  type ResumeSecret,
  type ServerMessage,
  type ServerMessageType,
  type SessionId,
} from '@driftless/protocol';
import { WebSocket } from 'ws';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMemoryLogger, type LogEvent } from '../src/logger.js';
import { RtcConfigIssuer } from '../src/rtcConfig.js';
import {
  createSignalingServer,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  MAX_OUTPUT_BUFFER_BYTES,
  SIGNALING_PATH,
  type SignalingServer,
  type SignalingServerOptions,
} from '../src/server.js';
import {
  FakeClock,
  ManualScheduler,
  clientMessage,
  expectType,
  flipped,
  parseStrict,
  proofFor,
} from './support.js';

const HOST = '127.0.0.1';
const ORIGIN = 'http://localhost:5173';
const TTL = 60_000;
const GRACE = 30_000;
const SWEEP_MS = 1000;
const HEARTBEAT_MS = DEFAULT_HEARTBEAT_INTERVAL_MS;
const WAIT_MS = 3000;

interface Running {
  readonly server: SignalingServer;
  readonly port: number;
  readonly logs: LogEvent[];
  readonly clock: FakeClock;
  readonly scheduler: ManualScheduler;
}

const running: Running[] = [];
const clients: TestClient[] = [];

async function startServer(
  overrides: Partial<Omit<SignalingServerOptions, 'unix'>> = {},
): Promise<Running> {
  const logger = createMemoryLogger();
  const clock = new FakeClock(Date.now());
  const scheduler = new ManualScheduler();
  const server = createSignalingServer({
    host: HOST,
    port: 0,
    allowedOrigins: [ORIGIN],
    roomTtlMs: TTL,
    reconnectGraceMs: GRACE,
    sweepIntervalMs: SWEEP_MS,
    // Every test runs the service's default liveness interval.
    logger,
    clock: clock.read,
    scheduler,
    ...overrides,
  });
  const address = await server.start();
  if (!('port' in address)) throw new Error('Expected the test TCP listener.');
  const { port } = address;
  const instance = { server, port, logs: logger.events, clock, scheduler };
  running.push(instance);
  return instance;
}

/** Resolves when `predicate` holds, polling briefly; fails after WAIT_MS. */
async function until(predicate: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

class TestClient {
  readonly messages: ServerMessage[] = [];
  readonly raw: string[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;
  #read = 0;
  #sequence = 0;
  #waiters: (() => void)[] = [];

  readonly socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on('message', (data: Buffer, isBinary: boolean) => {
      expect(isBinary).toBe(false);
      const text = data.toString('utf8');
      this.raw.push(text);
      this.messages.push(parseStrict(text));
      for (const wake of this.#waiters.splice(0)) wake();
    });
    this.closed = new Promise((resolve) => {
      socket.on('close', (code: number, reason: Buffer) => {
        resolve({ code, reason: reason.toString('utf8') });
        for (const wake of this.#waiters.splice(0)) wake();
      });
    });
  }

  static async open(port: number, origin = ORIGIN, autoPong = true): Promise<TestClient> {
    const socket = new WebSocket(`ws://${HOST}:${String(port)}${SIGNALING_PATH}`, {
      origin,
      autoPong,
    });
    const client = new TestClient(socket);
    clients.push(client);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => {
        resolve();
      });
      socket.once('error', reject);
    });
    return client;
  }

  send(type: string, payload: unknown = {}, extra: object = {}): void {
    this.socket.send(clientMessage(type, payload, this.#sequence++, extra));
  }

  sendRaw(data: string | Buffer): void {
    this.socket.send(data);
  }

  /** The next unread message, waiting for it if necessary. */
  async next(): Promise<ServerMessage> {
    const deadline = Date.now() + WAIT_MS;
    while (this.#read >= this.messages.length) {
      if (this.socket.readyState === WebSocket.CLOSED) throw new Error('Socket closed');
      if (Date.now() > deadline) throw new Error('Timed out waiting for a message');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, WAIT_MS);
        this.#waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    const message = this.messages[this.#read];
    this.#read += 1;
    if (message === undefined) throw new Error('unreachable');
    return message;
  }

  async expect<Type extends ServerMessageType>(
    type: Type,
  ): Promise<Extract<ServerMessage, { type: Type }>> {
    return expectType(await this.next(), type);
  }

  async expectError(code: string, recoverable: boolean): Promise<void> {
    const error = await this.expect('ERROR');
    expect(error.payload.code).toBe(code);
    expect(error.payload.recoverable).toBe(recoverable);
  }
}

/** Attempts a WebSocket upgrade that should be refused; returns the status. */
function refusedUpgrade(port: number, path: string, origin?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(
      `ws://${HOST}:${String(port)}${path}`,
      origin === undefined ? {} : { origin },
    );
    socket.on('unexpected-response', (req, res) => {
      resolve(res.statusCode ?? 0);
      req.destroy();
    });
    socket.on('open', () => {
      socket.terminate();
      reject(new Error('upgrade was accepted'));
    });
    socket.on('error', () => {
      // Expected after the request is destroyed.
    });
  });
}

/** Sends a private upgrade request and returns the response status. */
function rawUpgradeStatus(
  port: number,
  path: string,
  origin: string,
  extra: readonly string[] = [],
): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: HOST,
      port,
      path,
      agent: false,
      headers: [
        'Host',
        'localhost',
        'Connection',
        'Upgrade',
        'Upgrade',
        'websocket',
        'Origin',
        origin,
        'Sec-WebSocket-Version',
        '13',
        'Sec-WebSocket-Key',
        Buffer.from('0123456789abcdef').toString('base64'),
        ...extra,
      ],
    });
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Completes a WebSocket handshake by hand and returns the raw socket. It never
 * answers the server's close frame, so it holds shutdown in its grace period.
 */
function silentWebSocket(port: number): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: HOST,
      port,
      path: SIGNALING_PATH,
      agent: false,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        Origin: ORIGIN,
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': Buffer.from('fedcba9876543210').toString('base64'),
      },
    });
    req.on('upgrade', (_res, socket) => {
      socket.on('error', () => {
        // The server terminates this socket at the end of shutdown.
      });
      resolve(socket);
    });
    req.on('response', () => {
      reject(new Error('upgrade refused'));
    });
    req.on('error', reject);
    req.end();
  });
}

function httpRequest(
  port: number,
  path: string,
  method = 'GET',
): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: HOST, port, path, method, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function roomPair(instance: Running) {
  const host = await TestClient.open(instance.port);
  host.send('ROOM_CREATE');
  const created = await host.expect('ROOM_CREATED');
  const guest = await TestClient.open(instance.port);
  guest.send('ROOM_JOIN', {
    roomId: created.payload.roomId,
    inviteSecret: created.payload.inviteSecret,
  });
  const joined = await guest.expect('ROOM_JOINED');
  const notice = await host.expect('ROOM_PARTICIPANT_JOINED');
  return { host, guest, created, joined, notice };
}

const NETWORK_RESOURCES = new Set(['TCPServerWrap', 'TCPSocketWrap', 'TCPWrap']);
function networkResources(): number {
  return process.getActiveResourcesInfo().filter((type) => NETWORK_RESOURCES.has(type)).length;
}
let baselineNetwork = 0;
let baselineTimers = 0;

beforeAll(() => {
  baselineNetwork = networkResources();
  baselineTimers = process.getActiveResourcesInfo().filter((type) => type === 'Timeout').length;
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.socket.terminate();
  for (const instance of running.splice(0)) {
    await instance.server.stop();
    expect(instance.scheduler.tasks.size).toBe(0);
    expect(instance.server.connectionCount).toBe(0);
    expect(instance.server.roomCount).toBe(0);
  }
});

afterAll(async () => {
  // No server, socket, or timer may outlive the suite.
  await until(() => networkResources() <= baselineNetwork, 'sockets to close');
  const timers = process.getActiveResourcesInfo().filter((type) => type === 'Timeout').length;
  expect(timers).toBeLessThanOrEqual(baselineTimers);
});

describe('HTTP endpoints', () => {
  it('serves a minimal health response', async () => {
    const { port } = await startServer();
    const response = await httpRequest(port, '/healthz');
    expect(response.status).toBe(200);
    expect(response.body).toBe('{"status":"ok"}');
    expect(response.headers['content-type']).toBe('application/json');
    expect(response.headers['cache-control']).toBe('no-store');
    expect((await httpRequest(port, '/healthz', 'HEAD')).status).toBe(200);
    expect((await httpRequest(port, '/healthz', 'POST')).status).toBe(405);
    expect((await httpRequest(port, '/')).status).toBe(404);
    expect((await httpRequest(port, SIGNALING_PATH)).status).toBe(404);
  });

  it('reveals nothing about rooms in the health response', async () => {
    const instance = await startServer();
    const { created, joined } = await roomPair(instance);
    const { body } = await httpRequest(instance.port, '/healthz');
    expect(body).toBe('{"status":"ok"}');
    for (const value of [
      created.payload.inviteSecret,
      created.payload.roomId,
      created.payload.participantId,
      joined.payload.participantId,
    ]) {
      expect(body).not.toContain(value);
    }
  });
});

describe('WebSocket upgrade policy', () => {
  it('AC-4A-001 ignores forwarding fields and keeps one direct source budget', async () => {
    const { port, server, logs, clock } = await startServer();
    const fields = [
      [],
      ['Driftless-Client-Address', '192.0.2.1'],
      ['Driftless-Client-Address', '2001:db8::1'],
      ['Driftless-Client-Address', 'INVALID-IP-PRIVATE-SENTINEL'],
      ['Driftless-Client-Address', ''],
      ['Driftless-Client-Address', '192.0.2.5', 'Driftless-Client-Address', '192.0.2.6'],
      ['Driftless-Client-Address', '192.0.2.7', 'dRiFtLeSs-ClIeNt-AdDrEsS', '192.0.2.8'],
      ['Driftless-Client-Address', '192.0.2.10, 192.0.2.11'],
      ['X-Forwarded-For', '192.0.2.12', 'Forwarded', 'for=192.0.2.13', 'X-Real-IP', '192.0.2.14'],
    ];
    for (const headers of fields) {
      expect(await rawUpgradeStatus(port, SIGNALING_PATH, ORIGIN, headers)).toBe(101);
    }
    for (let index = fields.length; index < 16; index += 1) {
      expect(
        await rawUpgradeStatus(port, SIGNALING_PATH, ORIGIN, [
          'Driftless-Client-Address',
          `198.51.100.${String(index)}`,
        ]),
      ).toBe(101);
    }
    expect(
      await rawUpgradeStatus(port, SIGNALING_PATH, ORIGIN, [
        'Driftless-Client-Address',
        '203.0.113.101',
      ]),
    ).toBe(503);
    expect(
      await rawUpgradeStatus(port, SIGNALING_PATH, 'http://untrusted.example', fields[1]),
    ).toBe(403);
    clock.advance(249);
    expect(await rawUpgradeStatus(port, SIGNALING_PATH, ORIGIN)).toBe(503);
    clock.advance(1);
    expect(await rawUpgradeStatus(port, SIGNALING_PATH, ORIGIN, fields[3])).toBe(101);
    expect(server.sourceKeyCount).toBe(1);
    expect(JSON.stringify(logs)).not.toMatch(
      /192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|PRIVATE-SENTINEL/i,
    );
  });

  it('keeps refusal for oversized headers and malformed framing before source allocation', async () => {
    const { port, server } = await startServer();
    await expect(
      rawUpgradeStatus(port, SIGNALING_PATH, ORIGIN, [
        'Driftless-Client-Address',
        'z'.repeat(8192),
      ]),
    ).rejects.toMatchObject({ code: 'ECONNRESET' });
    const malformed = createConnection({ host: HOST, port });
    malformed.on('error', () => undefined);
    await new Promise<void>((resolve) => {
      malformed.once('close', () => {
        resolve();
      });
      malformed.once('connect', () => {
        malformed.write('GET /v2/signaling HTTP/1.1\r\nBad Header\r\n\r\n');
      });
    });
    expect(server.connectionCount).toBe(0);
    expect(server.sourceKeyCount).toBe(0);
  });

  it('accepts an allowed origin', async () => {
    const { port } = await startServer();
    const client = await TestClient.open(port, ORIGIN);
    expect(client.socket.readyState).toBe(WebSocket.OPEN);
  });

  it('refuses disallowed, look-alike, null, and missing origins', async () => {
    const instance = await startServer();
    for (const origin of [
      'http://evil.example',
      'http://localhost:5174',
      'https://localhost:5173',
      'http://localhost:5173.evil.example',
      'null',
    ]) {
      expect(await refusedUpgrade(instance.port, SIGNALING_PATH, origin)).toBe(403);
    }
    expect(await refusedUpgrade(instance.port, SIGNALING_PATH)).toBe(403);
    expect(instance.logs.filter((e) => e.event === 'upgrade_rejected')).toHaveLength(6);
    expect(instance.server.connectionCount).toBe(0);
  });

  it('refuses other paths and any query string', async () => {
    const instance = await startServer();
    expect(await refusedUpgrade(instance.port, '/', ORIGIN)).toBe(404);
    expect(await refusedUpgrade(instance.port, '/v2/signaling/extra', ORIGIN)).toBe(404);
    expect(await refusedUpgrade(instance.port, '/v3/signaling', ORIGIN)).toBe(404);
    expect(await refusedUpgrade(instance.port, `${SIGNALING_PATH}?roomId=x`, ORIGIN)).toBe(400);
    // WebSocket clients drop a bare '?', so send that upgrade request by hand.
    expect(await rawUpgradeStatus(instance.port, `${SIGNALING_PATH}?`, ORIGIN)).toBe(400);
    expect(await rawUpgradeStatus(instance.port, SIGNALING_PATH, ORIGIN)).toBe(101);
  });

  it('refuses the exact retired v1 route with HTTP 426 and allocates no membership or source key', async () => {
    const { port, server } = await startServer();
    expect(await rawUpgradeStatus(port, '/v1/signaling', ORIGIN)).toBe(426);
    expect(server.connectionCount).toBe(0);
    expect(server.roomCount).toBe(0);
    expect(server.sourceKeyCount).toBe(0);
  });

  it('refuses connections beyond the connection bound', async () => {
    const { port } = await startServer({ maxConnections: 1 });
    await TestClient.open(port);
    expect(await refusedUpgrade(port, SIGNALING_PATH, ORIGIN)).toBe(503);
  });

  it('rejects a wildcard origin configuration', () => {
    expect(() =>
      createSignalingServer({ host: HOST, port: 0, allowedOrigins: ['*'], roomTtlMs: TTL }),
    ).toThrow();
  });
});

describe('private transport budgets', () => {
  it('limits the native output backlog of a paused WebSocket and preserves an unrelated room', async () => {
    const instance = await startServer({ roomTtlMs: 3_600_000 });
    const { host, guest } = await roomPair(instance);
    const unrelated = await roomPair(instance);
    const descriptor = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'bufferedAmount');
    const actualBuffer =
      descriptor === undefined
        ? undefined
        : (Reflect.get(descriptor, 'get') as ((this: WebSocket) => number) | undefined);
    if (actualBuffer === undefined) throw new Error('Expected native WebSocket buffering.');
    let largest = 0;
    const spy = vi.spyOn(WebSocket.prototype, 'bufferedAmount', 'get').mockImplementation(function (
      this: WebSocket,
    ) {
      const amount = actualBuffer.call(this);
      largest = Math.max(largest, amount);
      return amount;
    });
    const lost = () =>
      host.messages.some(
        (message) =>
          message.type === 'ROOM_PARTICIPANT_CONNECTION' &&
          message.payload.signaling === 'RECONNECTING',
      );
    const sdp = 'V'.repeat(MAX_SDP_BYTES);
    const candidate = {
      candidate: 'c'.repeat(MAX_ICE_CANDIDATE_BYTES),
      sdpMid: '0',
      sdpMLineIndex: 0,
      usernameFragment: null,
    };
    let previous: string | undefined;
    guest.socket.pause();
    try {
      for (let i = 0; i < 128 && !lost(); i += 1) {
        const id = String(i).padStart(24, 'N');
        host.send(previous === undefined ? 'RTC_OFFER' : 'RTC_RECOVER', {
          negotiationId: id,
          sdp,
          ...(previous === undefined ? {} : { previousNegotiationId: previous }),
        });
        for (let j = 0; j < MAX_ICE_CANDIDATES_PER_NEGOTIATION; j += 1) {
          host.send('ICE_CANDIDATE', { negotiationId: id, candidate });
        }
        host.send('ICE_COMPLETE', { negotiationId: id });
        await until(
          () =>
            lost() ||
            instance.logs.filter(
              (event) =>
                event.event === 'negotiation_relayed' &&
                (event.step === 'offer' || event.step === 'recover'),
            ).length ===
              i + 1,
          'paused receiver negotiation was handled',
        );
        if (lost()) break;
        guest.send('RTC_ANSWER', { negotiationId: id, sdp: 'v=0' });
        guest.send('RTC_ESTABLISHED', { negotiationId: id });
        const answer = await host.next();
        if (lost()) break;
        expectType(answer, 'RTC_ANSWER');
        host.send('RTC_ESTABLISHED', { negotiationId: id });
        await host.expect('RTC_ESTABLISHED_ACK');
        previous = id;
        instance.clock.advance(5000);
      }
      expect(lost()).toBe(true);
      expect(largest).toBeGreaterThan(0);
      expect(largest).toBeLessThanOrEqual(MAX_OUTPUT_BUFFER_BYTES);
      expect(instance.server.roomCount).toBe(2);
      unrelated.host.send('RTC_CONFIG_REQUEST');
      await unrelated.host.expect('RTC_CONFIG');
      expect(unrelated.guest.socket.readyState).toBe(WebSocket.OPEN);
      process.stdout.write(`Private slow consumer native buffered bytes: ${String(largest)}\n`);
    } finally {
      spy.mockRestore();
      guest.socket.resume();
    }
  });

  it('holds total charges through both terminal closures at 256 upgraded transports', async () => {
    const instance = await startServer({ roomTtlMs: 3_600_000 });
    const { clock, port, server, scheduler } = instance;
    const start = process.memoryUsage();
    const rooms = [];
    for (let index = 0; index < 96; index += 1) {
      rooms.push(await roomPair(instance));
      clock.advance(10_000);
    }
    for (let index = 0; index < 64; index += 1) {
      if (index >= 16) clock.advance(250);
      await TestClient.open(port);
    }
    expect(server.connectionCount).toBe(256);
    expect(server.roomCount).toBe(96);
    expect(server.transportCounts).toStrictEqual({
      unbound: 64,
      bound: 192,
      'closing-reserved': 0,
      'closing-terminal': 0,
    });
    const first = rooms[0];
    if (first === undefined) throw new Error('Expected a room.');
    first.host.send('ROOM_LEAVE');
    await first.host.expect('ROOM_LEFT');
    await first.guest.expect('ROOM_CLOSED');
    expect(server.connectionCount).toBe(256);
    expect(server.transportCounts).toStrictEqual({
      unbound: 64,
      bound: 190,
      'closing-reserved': 0,
      'closing-terminal': 2,
    });
    const atCapacity = process.memoryUsage();
    expect(await refusedUpgrade(port, SIGNALING_PATH, ORIGIN)).toBe(503);
    first.host.send('ROOM_CREATE');
    first.guest.send('ROOM_CREATE');
    scheduler.tick(SWEEP_MS);
    await Promise.all([first.host.closed, first.guest.closed]);
    await until(() => server.connectionCount === 254, 'completed terminal closures');
    expect(server.roomCount).toBe(95);
    expect(server.sourceKeyCount).toBe(1);
    expect(first.host.messages.filter((message) => message.type === 'ROOM_CREATED')).toHaveLength(
      1,
    );
    expect(first.guest.messages.some((message) => message.type === 'ROOM_CREATED')).toBe(false);
    await server.stop();
    expect(server.connectionCount).toBe(0);
    expect(server.roomCount).toBe(0);
    expect(server.pendingConnectionCount).toBe(0);
    expect(server.sourceKeyCount).toBe(0);
    const end = process.memoryUsage();
    process.stdout.write(
      `Private 256-transport snapshot ${JSON.stringify({
        start: { heap: start.heapUsed, rss: start.rss },
        atCapacity: { heap: atCapacity.heapUsed, rss: atCapacity.rss },
        end: { heap: end.heapUsed, rss: end.rss },
        pending: server.pendingConnectionCount,
        timers: scheduler.tasks.size,
      })}\n`,
    );
  });

  it('caps incomplete HTTP sockets and expires them at five seconds of acceptance age', async () => {
    const { server, port, scheduler, clock } = await startServer();
    const held = Array.from({ length: 129 }, () => {
      const socket = createConnection({ host: HOST, port });
      socket.on('error', () => undefined);
      socket.on('connect', () => socket.write('GET /healthz HTTP/1.1\r\nHost:'));
      return socket;
    });
    try {
      await until(() => server.pendingConnectionCount === 128, 'pending cap');
      clock.advance(4999);
      scheduler.tick(SWEEP_MS);
      expect(server.pendingConnectionCount).toBe(128);
      clock.advance(1);
      scheduler.tick(SWEEP_MS);
      await until(() => server.pendingConnectionCount === 0, 'pending expiry');
      expect(server.connectionCount).toBe(0);
      expect(server.sourceKeyCount).toBe(0);
    } finally {
      for (const socket of held) socket.destroy();
    }
  });

  it('retains an expired native reservation until the closing peer is actually terminated', async () => {
    const { server, port, scheduler, clock } = await startServer();
    const peer = await silentWebSocket(port);
    try {
      await until(() => server.transportCounts.unbound === 1, 'quiet upgraded client');
      clock.advance(15_000);
      scheduler.tick(SWEEP_MS);
      expect(server.transportCounts['closing-reserved']).toBe(1);
      clock.advance(1000);
      scheduler.tick(SWEEP_MS);
      expect(server.connectionCount).toBe(1);
      clock.advance(1000);
      scheduler.tick(SWEEP_MS);
      expect(server.connectionCount).toBe(1);
      clock.advance(1000);
      scheduler.tick(SWEEP_MS);
      await until(() => server.connectionCount === 0, 'observed force termination');
      expect(server.transportCounts['closing-reserved']).toBe(0);
    } finally {
      peer.destroy();
    }
  });
});

describe('room flows', () => {
  it('serializes two valid contenders for the last slot and hides occupancy from a wrong bearer', async () => {
    const { port, server } = await startServer();
    const host = await TestClient.open(port);
    host.send('ROOM_CREATE');
    const { roomId, inviteSecret } = (await host.expect('ROOM_CREATED')).payload;
    const [first, second, outsider] = await Promise.all(
      Array.from({ length: 3 }, () => TestClient.open(port)),
    );
    if (first === undefined || second === undefined || outsider === undefined)
      throw new Error('Expected three private contenders.');
    first.send('ROOM_JOIN', { roomId, inviteSecret });
    second.send('ROOM_JOIN', { roomId, inviteSecret });
    const replies = await Promise.all([first.next(), second.next()]);
    expect(replies.filter((reply) => reply.type === 'ROOM_JOINED')).toHaveLength(1);
    expect(
      replies.filter((reply) => reply.type === 'ERROR').map((reply) => reply.payload.code),
    ).toStrictEqual(['ROOM_FULL']);
    await host.expect('ROOM_PARTICIPANT_JOINED');
    outsider.send('ROOM_JOIN', { roomId, inviteSecret: flipped(inviteSecret) });
    await outsider.expectError('ROOM_UNAVAILABLE', true);
    expect(server.roomCount).toBe(1);
    expect(host.messages.map((message) => message.type)).toStrictEqual([
      'ROOM_CREATED',
      'ROOM_PARTICIPANT_JOINED',
    ]);
  });

  it('creates a room and joins a guest with sanitized events on both sides', async () => {
    const instance = await startServer();
    const { created, joined, notice } = await roomPair(instance);
    expect(created.payload.role).toBe('host');
    expect(created.payload.expiresAt).toBe(instance.clock.now + TTL);
    expect(joined.payload.role).toBe('guest');
    expect(joined.payload.peer).toStrictEqual({
      participantId: created.payload.participantId,
      role: 'host',
    });
    expect(notice.payload.participant).toStrictEqual({
      participantId: joined.payload.participantId,
      role: 'guest',
    });
    expect(instance.server.roomCount).toBe(1);
  });

  it('refuses a third participant', async () => {
    const instance = await startServer();
    const { created } = await roomPair(instance);
    const third = await TestClient.open(instance.port);
    third.send('ROOM_JOIN', {
      roomId: created.payload.roomId,
      inviteSecret: created.payload.inviteSecret,
    });
    await third.expectError('ROOM_FULL', true);
  });

  it('refuses a bad secret without revealing whether the room exists', async () => {
    const instance = await startServer();
    const host = await TestClient.open(instance.port);
    host.send('ROOM_CREATE');
    const created = await host.expect('ROOM_CREATED');
    const probe = await TestClient.open(instance.port);
    const secret = created.payload.inviteSecret;
    const wrong = `${secret.startsWith('A') ? 'B' : 'A'}${secret.slice(1)}`;
    probe.send('ROOM_JOIN', { roomId: created.payload.roomId, inviteSecret: wrong });
    probe.send('ROOM_JOIN', { roomId: 'AAAAAAAAAAAAAAAAAAAAAA', inviteSecret: wrong });
    const first = await probe.next();
    const second = await probe.next();
    expect(first.payload).toStrictEqual(second.payload);
    expect(expectType(first, 'ERROR').payload.code).toBe('ROOM_UNAVAILABLE');
    expect(probe.raw.join('')).not.toContain(created.payload.roomId);
    expect(host.messages).toHaveLength(1);
  });

  it('prevents a connection from creating or joining a second room', async () => {
    const instance = await startServer();
    const { host, guest, created } = await roomPair(instance);
    host.send('ROOM_CREATE');
    await host.expectError('INVALID_STATE', true);
    guest.send('ROOM_JOIN', {
      roomId: created.payload.roomId,
      inviteSecret: created.payload.inviteSecret,
    });
    await guest.expectError('INVALID_STATE', true);
    expect(instance.server.roomCount).toBe(1);
  });

  it('notifies the host when the guest leaves', async () => {
    const instance = await startServer();
    const { host, guest, joined } = await roomPair(instance);
    guest.send('ROOM_LEAVE');
    await guest.expect('ROOM_LEFT');
    const left = await host.expect('ROOM_PARTICIPANT_LEFT');
    expect(left.payload).toStrictEqual({
      participantId: joined.payload.participantId,
      reason: 'LEFT',
    });
  });

  it('closes the room for the guest when the host leaves', async () => {
    const instance = await startServer();
    const { host, guest } = await roomPair(instance);
    host.send('ROOM_LEAVE');
    await host.expect('ROOM_LEFT');
    expect((await guest.expect('ROOM_CLOSED')).payload.reason).toBe('HOST_LEFT');
    expect(instance.server.roomCount).toBe(0);
  });

  it('ends membership at once when a client closes normally', async () => {
    const instance = await startServer();
    const first = await roomPair(instance);
    first.guest.socket.close(1000);
    expect((await first.host.expect('ROOM_PARTICIPANT_LEFT')).payload.reason).toBe('DISCONNECTED');
    await until(() => instance.server.connectionCount === 1, 'guest release');

    const second = await roomPair(instance);
    second.host.socket.close(1001);
    expect((await second.guest.expect('ROOM_CLOSED')).payload.reason).toBe('HOST_DISCONNECTED');
    await until(() => instance.server.roomCount === 1, 'room removal');
  });

  it('holds abruptly lost members for the grace period, then cleans up', async () => {
    const instance = await startServer();
    const first = await roomPair(instance);
    first.guest.socket.terminate();
    expect((await first.host.expect('ROOM_PARTICIPANT_CONNECTION')).payload.signaling).toBe(
      'RECONNECTING',
    );
    await until(() => instance.server.connectionCount === 1, 'guest release');
    instance.clock.advance(GRACE);
    instance.scheduler.tick(SWEEP_MS);
    expect((await first.host.expect('ROOM_PARTICIPANT_LEFT')).payload.reason).toBe(
      'RECONNECT_TIMEOUT',
    );

    first.host.socket.terminate();
    await until(() => instance.server.connectionCount === 0, 'host release');
    expect(instance.server.roomCount).toBe(1);
    instance.clock.advance(GRACE);
    instance.scheduler.tick(SWEEP_MS);
    expect(instance.server.roomCount).toBe(0);
  });

  it('expires rooms through the periodic sweep', async () => {
    const instance = await startServer();
    const { host, guest, created } = await roomPair(instance);
    instance.clock.advance(TTL - 1);
    instance.scheduler.tick(SWEEP_MS);
    expect(instance.server.roomCount).toBe(1);
    instance.clock.advance(1);
    instance.scheduler.tick(SWEEP_MS);
    expect((await host.expect('ROOM_CLOSED')).payload.reason).toBe('EXPIRED');
    expect((await guest.expect('ROOM_CLOSED')).payload.reason).toBe('EXPIRED');
    expect(instance.server.roomCount).toBe(0);

    const late = await TestClient.open(instance.port);
    late.send('ROOM_JOIN', {
      roomId: created.payload.roomId,
      inviteSecret: created.payload.inviteSecret,
    });
    await late.expectError('ROOM_UNAVAILABLE', true);
  });

  it('refuses new connections while shutting down', async () => {
    const instance = await startServer({ shutdownGraceMs: 1000 });
    running.splice(running.indexOf(instance), 1);
    const silent = await silentWebSocket(instance.port);
    await until(() => instance.server.connectionCount === 1, 'silent connection');
    const stopped = instance.server.stop();
    // The silent client holds shutdown in its grace period; the listener is still open.
    expect(await refusedUpgrade(instance.port, SIGNALING_PATH, ORIGIN)).toBe(503);
    await stopped;
    silent.destroy();
    expect(instance.logs).toContainEqual({
      event: 'upgrade_rejected',
      reason: 'stopping',
      status: 503,
    });
    expect(instance.logs.filter((event) => event.event === 'room_created')).toHaveLength(0);
  });

  it('shares one stop between callers and waits for a pending start', async () => {
    const logger = createMemoryLogger();
    const scheduler = new ManualScheduler();
    const server = createSignalingServer({
      host: HOST,
      port: 0,
      allowedOrigins: [ORIGIN],
      roomTtlMs: TTL,
      logger,
      scheduler,
    });
    const starting = server.start();
    const first = server.stop();
    expect(server.stop()).toBe(first);
    await expect(starting).rejects.toThrow('stopped during start');
    await first;
    expect(scheduler.tasks.size).toBe(0);
    expect(logger.events.filter((event) => event.event === 'server_stopped')).toHaveLength(1);
    expect(logger.events.filter((event) => event.event === 'server_started')).toHaveLength(0);
    await expect(server.start()).rejects.toThrow('only once');
  });

  it('closes open connections on shutdown', async () => {
    const instance = await startServer();
    const { host, guest } = await roomPair(instance);
    running.splice(running.indexOf(instance), 1);
    await instance.server.stop();
    expect((await host.closed).code).toBe(1001);
    expect((await guest.closed).code).toBe(1001);
    expect(instance.scheduler.tasks.size).toBe(0);
  });
});

describe('malformed and abusive input', () => {
  it('rejects invalid JSON safely', async () => {
    const { port } = await startServer();
    const client = await TestClient.open(port);
    client.sendRaw('{"protocolVersion":2,');
    await client.expectError('INVALID_MESSAGE', true);
    expect(client.raw.join('')).not.toMatch(/Unexpected|JSON|position/);
  });

  it('rejects unknown versions and closes the connection', async () => {
    const { port } = await startServer();
    const client = await TestClient.open(port);
    client.send('ROOM_CREATE', {}, { protocolVersion: 1 });
    await client.expectError('UNSUPPORTED_PROTOCOL', false);
    expect((await client.closed).code).toBe(1002);
  });

  it('rejects unknown and out-of-scope message types', async () => {
    const { port } = await startServer();
    const client = await TestClient.open(port);
    for (const type of ['ROOM_DELETE', 'OFFER', 'ICE_CANDIDATE']) {
      client.send(type, {});
      await client.expectError('INVALID_MESSAGE', true);
    }
  });

  it('rejects extra fields', async () => {
    const { port } = await startServer();
    const client = await TestClient.open(port);
    client.send('ROOM_CREATE', {}, { extra: true });
    await client.expectError('INVALID_MESSAGE', true);
    client.send('ROOM_CREATE', { role: 'host' });
    await client.expectError('INVALID_MESSAGE', true);
  });

  it('rejects duplicate and stale sequence numbers', async () => {
    const { port } = await startServer();
    const client = await TestClient.open(port);
    client.sendRaw(clientMessage('ROOM_LEAVE', {}, 10));
    await client.expectError('INVALID_STATE', true);
    client.sendRaw(clientMessage('ROOM_CREATE', {}, 10));
    await client.expectError('INVALID_MESSAGE', true);
    client.sendRaw(clientMessage('ROOM_CREATE', {}, 3));
    await client.expectError('INVALID_MESSAGE', true);
    client.sendRaw(clientMessage('ROOM_CREATE', {}, 11));
    await client.expect('ROOM_CREATED');
  });

  it('accepts a message at the size bound and closes on one above it', async () => {
    const { port } = await startServer();
    const client = await TestClient.open(port);
    const message = clientMessage('ROOM_CREATE', {}, 0);
    client.sendRaw(message.padEnd(MAX_SIGNALING_MESSAGE_BYTES, ' '));
    await client.expect('ROOM_CREATED');
    client.sendRaw('x'.repeat(MAX_SIGNALING_MESSAGE_BYTES + 1));
    expect((await client.closed).code).toBe(1009);
  });

  it('refuses binary messages and closes the connection', async () => {
    const instance = await startServer();
    const { host, guest } = await roomPair(instance);
    guest.sendRaw(Buffer.from([0, 1, 2, 3]));
    await guest.expectError('INVALID_MESSAGE', false);
    expect((await guest.closed).code).toBe(1003);
    expect((await host.expect('ROOM_PARTICIPANT_LEFT')).payload.reason).toBe('DISCONNECTED');
  });

  it('bounds a flooding sender', async () => {
    const { port } = await startServer({ rateLimit: { burst: 5, perSecond: 1 } });
    const client = await TestClient.open(port);
    for (let index = 0; index < 100; index += 1) client.send('ROOM_LEAVE');
    const { code } = await client.closed;
    expect(code).toBe(1008);
    expect(client.messages.length).toBeLessThanOrEqual(6);
    const last = client.messages.at(-1);
    expect(expectType(last, 'ERROR').payload.code).toBe('RATE_LIMITED');
  });

  it('closes a connection that keeps sending invalid messages', async () => {
    const { port } = await startServer();
    const client = await TestClient.open(port);
    for (let index = 0; index < 10; index += 1) client.sendRaw('nope');
    expect((await client.closed).code).toBe(1008);
    expect(client.messages).toHaveLength(5);
  });
});

describe('WebRTC negotiation relay', () => {
  const NEGOTIATION = 'N'.repeat(24);
  const SDP = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\na=ice-pwd:INTEGRATIONPWDMARK\r\n';
  const CANDIDATE = {
    candidate: 'candidate:1 1 udp 2122260223 192.0.2.44 50000 typ host INTEGRATIONMARK',
    sdpMid: '0',
    sdpMLineIndex: 0,
    usernameFragment: 'INTEGRATIONUFRAG',
  };

  it('relays offer, answer, and trickled ICE in both directions over real sockets', async () => {
    const instance = await startServer();
    const { host, guest } = await roomPair(instance);
    host.send('RTC_OFFER', { negotiationId: NEGOTIATION, sdp: SDP });
    expect((await guest.expect('RTC_OFFER')).payload).toStrictEqual({
      negotiationId: NEGOTIATION,
      sdp: SDP,
    });
    host.send('ICE_CANDIDATE', { negotiationId: NEGOTIATION, candidate: CANDIDATE });
    expect((await guest.expect('ICE_CANDIDATE')).payload.candidate).toStrictEqual(CANDIDATE);
    guest.send('RTC_ANSWER', { negotiationId: NEGOTIATION, sdp: SDP });
    expect((await host.expect('RTC_ANSWER')).payload.sdp).toBe(SDP);
    guest.send('ICE_CANDIDATE', { negotiationId: NEGOTIATION, candidate: CANDIDATE });
    expect((await host.expect('ICE_CANDIDATE')).payload.candidate).toStrictEqual(CANDIDATE);
    host.send('ICE_COMPLETE', { negotiationId: NEGOTIATION });
    await guest.expect('ICE_COMPLETE');
    guest.send('ICE_COMPLETE', { negotiationId: NEGOTIATION });
    await host.expect('ICE_COMPLETE');

    // Leaving drops the negotiation: the host's late candidate is refused.
    guest.send('ROOM_LEAVE');
    await guest.expect('ROOM_LEFT');
    await host.expect('ROOM_PARTICIPANT_LEFT');
    host.send('ICE_CANDIDATE', { negotiationId: NEGOTIATION, candidate: CANDIDATE });
    await host.expectError('INVALID_STATE', true);

    const logged = JSON.stringify(instance.logs);
    for (const marker of [
      'INTEGRATIONPWDMARK',
      'INTEGRATIONMARK',
      'INTEGRATIONUFRAG',
      '192.0.2.44',
      NEGOTIATION,
    ]) {
      expect(logged).not.toContain(marker);
    }
  });

  it('relays an SDP at its bound and agrees with the parser on multi-byte size', async () => {
    const instance = await startServer();
    const { host, guest } = await roomPair(instance);
    const sdp = 'é'.repeat(MAX_SDP_BYTES / 2);
    host.send('RTC_OFFER', { negotiationId: NEGOTIATION, sdp });
    expect((await guest.expect('RTC_OFFER')).payload.sdp).toBe(sdp);

    // A text frame whose string length fits but whose UTF-8 bytes do not is
    // refused by the transport bound, which counts the same bytes.
    const over = '€'.repeat(Math.floor(MAX_SIGNALING_MESSAGE_BYTES / 3) + 1);
    expect(over.length).toBeLessThan(MAX_SIGNALING_MESSAGE_BYTES);
    guest.sendRaw(over);
    expect((await guest.closed).code).toBe(1009);
    expect((await host.expect('ROOM_PARTICIPANT_LEFT')).payload.reason).toBe('DISCONNECTED');
  });

  it('refuses a third participant and keeps its traffic out of the room', async () => {
    const instance = await startServer();
    const { host, guest, created } = await roomPair(instance);
    const third = await TestClient.open(instance.port);
    third.send('ROOM_JOIN', {
      roomId: created.payload.roomId,
      inviteSecret: created.payload.inviteSecret,
    });
    await third.expectError('ROOM_FULL', true);
    third.send('RTC_OFFER', { negotiationId: NEGOTIATION, sdp: SDP });
    await third.expectError('INVALID_STATE', true);
    third.send('ICE_CANDIDATE', { negotiationId: NEGOTIATION, candidate: CANDIDATE });
    await third.expectError('INVALID_STATE', true);
    host.send('RTC_OFFER', { negotiationId: NEGOTIATION, sdp: SDP });
    await guest.expect('RTC_OFFER');
    expect(third.messages.map((message) => message.type)).toStrictEqual([
      'ERROR',
      'ERROR',
      'ERROR',
    ]);
  });

  it('admits an ordinary candidate burst under the default rate limit', async () => {
    // The default limit; the test clock does not advance, so no tokens refill.
    const instance = await startServer();
    const { host, guest } = await roomPair(instance);
    host.send('RTC_OFFER', { negotiationId: NEGOTIATION, sdp: SDP });
    for (let index = 0; index < MAX_ICE_CANDIDATES_PER_NEGOTIATION; index += 1) {
      host.send('ICE_CANDIDATE', { negotiationId: NEGOTIATION, candidate: CANDIDATE });
    }
    host.send('ICE_COMPLETE', { negotiationId: NEGOTIATION });
    await guest.expect('RTC_OFFER');
    for (let index = 0; index < MAX_ICE_CANDIDATES_PER_NEGOTIATION; index += 1) {
      await guest.expect('ICE_CANDIDATE');
    }
    await guest.expect('ICE_COMPLETE');
    expect(host.socket.readyState).toBe(WebSocket.OPEN);
  });
});

describe('logging', () => {
  it('logs bounded events without secrets, identifiers, or payloads', async () => {
    const instance = await startServer();
    const { host, guest, created, joined } = await roomPair(instance);
    guest.send('ROOM_JOIN', {
      roomId: created.payload.roomId,
      inviteSecret: created.payload.inviteSecret,
    });
    await guest.expectError('INVALID_STATE', true);
    guest.sendRaw(`{"leak":"${created.payload.inviteSecret}"}`);
    await guest.expectError('INVALID_MESSAGE', true);
    host.send('ROOM_LEAVE');
    await guest.expect('ROOM_CLOSED');
    await refusedUpgrade(
      instance.port,
      `${SIGNALING_PATH}?secret=${created.payload.inviteSecret}`,
      ORIGIN,
    );

    const logged = JSON.stringify(instance.logs);
    for (const value of [
      created.payload.inviteSecret,
      created.payload.roomId,
      created.payload.participantId,
      joined.payload.participantId,
      ORIGIN,
      '"leak"',
    ]) {
      expect(logged).not.toContain(value);
    }
    const kinds = instance.logs.map((event) => event.event);
    expect(kinds).toContain('server_started');
    expect(kinds).toContain('room_created');
    expect(kinds).toContain('participant_joined');
    expect(kinds).toContain('message_rejected');
    expect(kinds).toContain('room_closed');
    expect(kinds).toContain('upgrade_rejected');
  });
});

describe('session resume over real sockets', () => {
  const NEGOTIATION = 'N'.repeat(24);

  /** Opens a new socket and authenticates it as `participantId` with `secret`. */
  async function resume(
    instance: Running,
    sessionId: SessionId,
    participantId: ParticipantId,
    secret: ResumeSecret,
  ) {
    const client = await TestClient.open(instance.port);
    client.send('SESSION_RESUME_BEGIN', { sessionId, participantId });
    const { challenge } = (await client.expect('SESSION_RESUME_CHALLENGE')).payload;
    const proof = proofFor(secret, sessionId, participantId, challenge);
    client.send('SESSION_RESUME_PROVE', { challenge, proof });
    return { client, challenge, proof, reply: await client.next() };
  }

  it('admits the approved quiet shared-source trace without live takeover', async () => {
    const instance = await startServer();
    const { host, guest, created, joined } = await roomPair(instance);
    const other = await TestClient.open(instance.port);
    other.send('ROOM_CREATE');
    await other.expect('ROOM_CREATED');
    const times = [0, 250, 750, 1750, 3750];
    let previous = 0;
    for (const time of times) {
      instance.clock.advance(time - previous);
      previous = time;
      if (time === 3750) {
        host.socket.terminate();
        guest.socket.terminate();
        await until(() => instance.server.transportCounts.bound === 1, 'authoritative old unbind');
      }
      const attempts = await Promise.all([
        resume(
          instance,
          created.payload.sessionId,
          created.payload.participantId,
          created.payload.resumeSecret,
        ),
        resume(
          instance,
          joined.payload.sessionId,
          joined.payload.participantId,
          joined.payload.resumeSecret,
        ),
      ]);
      for (const attempt of attempts) {
        if (time < 3750) {
          expect(expectType(attempt.reply, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
          attempt.client.socket.close(1000);
        } else {
          expectType(attempt.reply, 'SESSION_RESUMED');
        }
      }
      expect(instance.server.sourceKeyCount).toBe(1);
      expect(other.socket.readyState).toBe(WebSocket.OPEN);
    }
    expect(instance.server.transportCounts.bound).toBe(3);
    expect(instance.server.roomCount).toBe(2);
  });

  it('refuses old invite and proof material across a fresh service start', async () => {
    const oldService = await startServer();
    const { created } = await roomPair(oldService);
    await oldService.server.stop();
    const restarted = await startServer();
    const { reply } = await resume(
      restarted,
      created.payload.sessionId,
      created.payload.participantId,
      created.payload.resumeSecret,
    );
    expect(expectType(reply, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
    const guest = await TestClient.open(restarted.port);
    guest.send('ROOM_JOIN', {
      roomId: created.payload.roomId,
      inviteSecret: created.payload.inviteSecret,
    });
    await guest.expectError('ROOM_UNAVAILABLE', true);
    expect(restarted.server.roomCount).toBe(0);
  });

  it('resumes an unexpectedly disconnected guest as the same participant', async () => {
    const instance = await startServer();
    const { host, guest, created, joined } = await roomPair(instance);
    guest.socket.terminate();
    const lost = await host.expect('ROOM_PARTICIPANT_CONNECTION');
    expect(lost.payload).toStrictEqual({
      participantId: joined.payload.participantId,
      signaling: 'RECONNECTING',
      activeNegotiationId: null,
      negotiationCount: 0,
    });
    await until(() => instance.server.connectionCount === 1, 'guest release');
    expect(instance.server.roomCount).toBe(1);

    const { client, reply } = await resume(
      instance,
      created.payload.sessionId,
      joined.payload.participantId,
      joined.payload.resumeSecret,
    );
    const resumed = expectType(reply, 'SESSION_RESUMED');
    expect(resumed.payload).toMatchObject({
      sessionId: created.payload.sessionId,
      roomId: created.payload.roomId,
      participantId: joined.payload.participantId,
      role: 'guest',
    });
    expect((await host.expect('ROOM_PARTICIPANT_CONNECTION')).payload.signaling).toBe('CONNECTED');
    // The resumed socket carries the membership: negotiation flows to it.
    host.send('RTC_OFFER', { negotiationId: NEGOTIATION, sdp: 'v=0\r\n' });
    expect((await client.expect('RTC_OFFER')).payload.negotiationId).toBe(NEGOTIATION);
  });

  it('resumes an unexpectedly disconnected host without closing the room', async () => {
    const instance = await startServer();
    const { host, guest, created } = await roomPair(instance);
    host.socket.terminate();
    expect((await guest.expect('ROOM_PARTICIPANT_CONNECTION')).payload.signaling).toBe(
      'RECONNECTING',
    );
    const { reply } = await resume(
      instance,
      created.payload.sessionId,
      created.payload.participantId,
      created.payload.resumeSecret,
    );
    const resumed = expectType(reply, 'SESSION_RESUMED');
    expect(resumed.payload.role).toBe('host');
    expect(resumed.payload.participantId).toBe(created.payload.participantId);
    expect((await guest.expect('ROOM_PARTICIPANT_CONNECTION')).payload.signaling).toBe('CONNECTED');
  });

  it('refuses wrong proofs, fake sessions, and replayed proofs alike', async () => {
    const instance = await startServer();
    const { guest, created, joined } = await roomPair(instance);
    const { sessionId } = created.payload;
    const { participantId, resumeSecret } = joined.payload;
    guest.socket.terminate();
    await until(() => instance.server.connectionCount === 1, 'guest release');

    const wrong = await resume(instance, sessionId, participantId, flipped(resumeSecret));
    const fake = await resume(instance, flipped(sessionId), participantId, resumeSecret);
    for (const attempt of [wrong, fake]) {
      expect(expectType(attempt.reply, 'ERROR').payload).toStrictEqual({
        code: 'SESSION_UNAVAILABLE',
        message: 'The room session is not available.',
        recoverable: true,
      });
    }
    expect(JSON.stringify(wrong.reply.payload)).toBe(JSON.stringify(fake.reply.payload));

    // Replay: a fresh challenge with a proof captured for another one.
    const replay = await TestClient.open(instance.port);
    replay.send('SESSION_RESUME_BEGIN', { sessionId, participantId });
    await replay.expect('SESSION_RESUME_CHALLENGE');
    replay.send('SESSION_RESUME_PROVE', {
      challenge: wrong.challenge,
      proof: proofFor(resumeSecret, sessionId, participantId, wrong.challenge),
    });
    await replay.expectError('SESSION_UNAVAILABLE', true);

    const real = await resume(instance, sessionId, participantId, resumeSecret);
    expectType(real.reply, 'SESSION_RESUMED');
  });

  it('binds one socket only and never takes over a live one', async () => {
    const instance = await startServer();
    const { guest, created, joined } = await roomPair(instance);
    const { sessionId } = created.payload;
    const { participantId, resumeSecret } = joined.payload;

    // While the guest's socket is live, a second resume socket is refused.
    const early = await resume(instance, sessionId, participantId, resumeSecret);
    expect(expectType(early.reply, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
    expect(guest.socket.readyState).toBe(WebSocket.OPEN);

    guest.socket.terminate();
    await until(() => instance.server.connectionCount === 2, 'guest release');
    const first = await resume(instance, sessionId, participantId, resumeSecret);
    const second = await resume(instance, sessionId, participantId, resumeSecret);
    expectType(first.reply, 'SESSION_RESUMED');
    expect(expectType(second.reply, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
  });

  it('times out a guest and closes a room for a host through the periodic sweep', async () => {
    const instance = await startServer();
    const first = await roomPair(instance);
    first.guest.socket.terminate();
    await first.host.expect('ROOM_PARTICIPANT_CONNECTION');
    instance.clock.advance(GRACE - 1);
    instance.scheduler.tick(SWEEP_MS);
    instance.clock.advance(1);
    instance.scheduler.tick(SWEEP_MS);
    expect((await first.host.expect('ROOM_PARTICIPANT_LEFT')).payload.reason).toBe(
      'RECONNECT_TIMEOUT',
    );
    const late = await resume(
      instance,
      first.created.payload.sessionId,
      first.joined.payload.participantId,
      first.joined.payload.resumeSecret,
    );
    expect(expectType(late.reply, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');

    const second = await roomPair(instance);
    second.host.socket.terminate();
    await second.guest.expect('ROOM_PARTICIPANT_CONNECTION');
    instance.clock.advance(GRACE);
    instance.scheduler.tick(SWEEP_MS);
    expect((await second.guest.expect('ROOM_CLOSED')).payload.reason).toBe(
      'HOST_RECONNECT_TIMEOUT',
    );
  });

  it('lets room expiry override the grace period', async () => {
    const instance = await startServer();
    const { host, guest, created, joined } = await roomPair(instance);
    instance.clock.advance(TTL - 100);
    guest.socket.terminate();
    await host.expect('ROOM_PARTICIPANT_CONNECTION');
    instance.clock.advance(100);
    instance.scheduler.tick(SWEEP_MS);
    expect((await host.expect('ROOM_CLOSED')).payload.reason).toBe('EXPIRED');
    const late = await resume(
      instance,
      created.payload.sessionId,
      joined.payload.participantId,
      joined.payload.resumeSecret,
    );
    expect(expectType(late.reply, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
  });

  it('does not let a connection closed for a policy violation resume', async () => {
    const instance = await startServer();
    const { host, guest, created, joined } = await roomPair(instance);
    guest.sendRaw(Buffer.from([1, 2, 3]));
    expect((await guest.closed).code).toBe(1003);
    expect((await host.expect('ROOM_PARTICIPANT_LEFT')).payload.reason).toBe('DISCONNECTED');
    const late = await resume(
      instance,
      created.payload.sessionId,
      joined.payload.participantId,
      joined.payload.resumeSecret,
    );
    expect(expectType(late.reply, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
  });

  it('treats an unanswered protocol ping as a lost connection', async () => {
    const instance = await startServer();
    const host = await TestClient.open(instance.port);
    host.send('ROOM_CREATE');
    const created = await host.expect('ROOM_CREATED');
    // This guest never answers pings, like a dead network path.
    const guest = await TestClient.open(instance.port, ORIGIN, false);
    guest.send('ROOM_JOIN', {
      roomId: created.payload.roomId,
      inviteSecret: created.payload.inviteSecret,
    });
    const joined = await guest.expect('ROOM_JOINED');
    await host.expect('ROOM_PARTICIPANT_JOINED');
    // The first pass pings; the host answers in time, the guest does not.
    instance.scheduler.tick(HEARTBEAT_MS);
    await new Promise((resolve) => setTimeout(resolve, 100));
    instance.scheduler.tick(HEARTBEAT_MS);
    expect((await guest.closed).code).toBe(1006);
    expect((await host.expect('ROOM_PARTICIPANT_CONNECTION')).payload.signaling).toBe(
      'RECONNECTING',
    );
    expect(host.socket.readyState).toBe(WebSocket.OPEN);
    expect(instance.logs).toContainEqual({
      event: 'transport_error',
      connection: expect.any(Number) as unknown,
      detail: 'liveness_timeout',
    });
    const { reply } = await resume(
      instance,
      created.payload.sessionId,
      joined.payload.participantId,
      joined.payload.resumeSecret,
    );
    expectType(reply, 'SESSION_RESUMED');
  });

  it('ends a resumed guest at once on ROOM_LEAVE, freeing its slot', async () => {
    const instance = await startServer();
    const { host, guest, created, joined } = await roomPair(instance);
    guest.socket.terminate();
    expect((await host.expect('ROOM_PARTICIPANT_CONNECTION')).payload.signaling).toBe(
      'RECONNECTING',
    );
    const { client, reply } = await resume(
      instance,
      created.payload.sessionId,
      joined.payload.participantId,
      joined.payload.resumeSecret,
    );
    expectType(reply, 'SESSION_RESUMED');
    client.send('ROOM_LEAVE');
    await client.expect('ROOM_LEFT');
    expect((await host.expect('ROOM_PARTICIPANT_CONNECTION')).payload.signaling).toBe('CONNECTED');
    expect((await host.expect('ROOM_PARTICIPANT_LEFT')).payload).toStrictEqual({
      participantId: joined.payload.participantId,
      reason: 'LEFT',
    });
    // The old resume secret is useless, and the slot is free for a new guest.
    const replay = await resume(
      instance,
      created.payload.sessionId,
      joined.payload.participantId,
      joined.payload.resumeSecret,
    );
    expect(expectType(replay.reply, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
    const next = await TestClient.open(instance.port);
    next.send('ROOM_JOIN', {
      roomId: created.payload.roomId,
      inviteSecret: created.payload.inviteSecret,
    });
    expect((await next.expect('ROOM_JOINED')).payload.participantId).not.toBe(
      joined.payload.participantId,
    );
  });

  it('closes a resumed host room at once on ROOM_LEAVE, with or without a guest', async () => {
    const instance = await startServer();
    const { host, guest, created } = await roomPair(instance);
    host.socket.terminate();
    await guest.expect('ROOM_PARTICIPANT_CONNECTION');
    const withGuest = await resume(
      instance,
      created.payload.sessionId,
      created.payload.participantId,
      created.payload.resumeSecret,
    );
    expectType(withGuest.reply, 'SESSION_RESUMED');
    withGuest.client.send('ROOM_LEAVE');
    await withGuest.client.expect('ROOM_LEFT');
    await guest.expect('ROOM_PARTICIPANT_CONNECTION');
    expect((await guest.expect('ROOM_CLOSED')).payload.reason).toBe('HOST_LEFT');

    // A host alone: the room is deleted as soon as the leave is processed.
    const lone = await TestClient.open(instance.port);
    lone.send('ROOM_CREATE');
    const alone = await lone.expect('ROOM_CREATED');
    lone.socket.terminate();
    await until(() => instance.server.connectionCount === 2, 'host release');
    expect(instance.server.roomCount).toBe(1);
    const resumedAlone = await resume(
      instance,
      alone.payload.sessionId,
      alone.payload.participantId,
      alone.payload.resumeSecret,
    );
    expectType(resumedAlone.reply, 'SESSION_RESUMED');
    resumedAlone.client.send('ROOM_LEAVE');
    await resumedAlone.client.expect('ROOM_LEFT');
    expect(instance.server.roomCount).toBe(0);

    // In both cases the invite no longer admits anyone and the host cannot resume.
    for (const room of [created, alone]) {
      const late = await TestClient.open(instance.port);
      late.send('ROOM_JOIN', {
        roomId: room.payload.roomId,
        inviteSecret: room.payload.inviteSecret,
      });
      await late.expectError('ROOM_UNAVAILABLE', true);
      const replay = await resume(
        instance,
        room.payload.sessionId,
        room.payload.participantId,
        room.payload.resumeSecret,
      );
      expect(expectType(replay.reply, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
    }
  });

  it('logs no secret, proof, challenge, or identifier', async () => {
    const instance = await startServer();
    const { guest, created, joined } = await roomPair(instance);
    guest.socket.terminate();
    await until(() => instance.server.connectionCount === 1, 'guest release');
    const failed = await resume(
      instance,
      created.payload.sessionId,
      joined.payload.participantId,
      flipped(joined.payload.resumeSecret),
    );
    const ok = await resume(
      instance,
      created.payload.sessionId,
      joined.payload.participantId,
      joined.payload.resumeSecret,
    );
    const logged = JSON.stringify(instance.logs);
    for (const value of [
      created.payload.resumeSecret,
      joined.payload.resumeSecret,
      created.payload.inviteSecret,
      created.payload.sessionId,
      created.payload.roomId,
      joined.payload.participantId,
      failed.challenge,
      failed.proof,
      ok.challenge,
      ok.proof,
    ]) {
      expect(logged).not.toContain(value);
    }
  });
});

describe('ICE configuration over real sockets', () => {
  const SECRET = 'integration-test-turn-shared-secret-value-0001';
  const issuer = () =>
    new RtcConfigIssuer({
      stunUrls: ['stun:stun.example.org:3478'],
      turn: { urls: ['turn:turn.example.org:3478?transport=udp'], secret: SECRET },
      ttlMs: 600_000,
    });

  it('issues a short-lived TURN credential to each admitted member only', async () => {
    const instance = await startServer({ rtcConfig: issuer() });
    const stranger = await TestClient.open(instance.port);
    stranger.send('RTC_CONFIG_REQUEST');
    await stranger.expectError('INVALID_STATE', true);

    const { host, guest } = await roomPair(instance);
    guest.send('RTC_CONFIG_REQUEST');
    const guestConfig = await guest.expect('RTC_CONFIG');
    host.send('RTC_CONFIG_REQUEST');
    const hostConfig = await host.expect('RTC_CONFIG');
    for (const config of [guestConfig, hostConfig]) {
      expect(config.payload.expiresAt - config.sentAt).toBeGreaterThan(0);
      expect(config.payload.expiresAt - config.sentAt).toBeLessThanOrEqual(600_000);
      expect(config.payload.iceServers.map((server) => server.urls)).toStrictEqual([
        ['stun:stun.example.org:3478'],
        ['turn:turn.example.org:3478?transport=udp'],
      ]);
    }
    const [guestTurn, hostTurn] = [guestConfig, hostConfig].map(
      (config) => config.payload.iceServers[1],
    );
    expect(guestTurn?.username).not.toBe(hostTurn?.username);
    expect(guestTurn?.credential).not.toBe(hostTurn?.credential);
    // Neither member's credential went to the other, or to the stranger.
    for (const [client, other] of [
      [host, guestTurn],
      [guest, hostTurn],
      [stranger, guestTurn],
      [stranger, hostTurn],
    ] as const) {
      expect(client.raw.join('')).not.toContain(other?.credential ?? 'unreachable');
    }

    const logged = JSON.stringify(instance.logs);
    for (const value of [
      SECRET,
      guestTurn?.username,
      guestTurn?.credential,
      hostTurn?.username,
      hostTurn?.credential,
    ]) {
      expect(logged).not.toContain(value);
    }
    expect(instance.logs.filter((event) => event.event === 'rtc_config_issued')).toHaveLength(2);
  });
});

describe('mobile stale-socket recovery over real sockets', () => {
  const NEGOTIATION = 'M'.repeat(24);
  const RECOVERY = 'R'.repeat(24);
  const SDP = 'v=0\r\n';

  /** Opens a new socket and answers its challenge with `secret`. */
  async function resumeWith(
    instance: Running,
    sessionId: SessionId,
    participantId: ParticipantId,
    secret: ResumeSecret,
  ): Promise<ServerMessage> {
    const client = await TestClient.open(instance.port);
    client.send('SESSION_RESUME_BEGIN', { sessionId, participantId });
    const { challenge } = (await client.expect('SESSION_RESUME_CHALLENGE')).payload;
    client.send('SESSION_RESUME_PROVE', {
      challenge,
      proof: proofFor(secret, sessionId, participantId, challenge),
    });
    const reply = await client.next();
    if (reply.type !== 'SESSION_RESUMED') client.socket.terminate();
    return reply;
  }

  /** One liveness pass, after the fake clock moves by one interval; lets pongs arrive. */
  async function heartbeat(instance: Running): Promise<void> {
    instance.clock.advance(HEARTBEAT_MS);
    instance.scheduler.tick(HEARTBEAT_MS);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  /** A room whose first negotiation both participants reported established. */
  async function establishedPair(instance: Running) {
    const pair = await roomPair(instance);
    pair.host.send('RTC_OFFER', { negotiationId: NEGOTIATION, sdp: SDP });
    await pair.guest.expect('RTC_OFFER');
    pair.guest.send('RTC_ANSWER', { negotiationId: NEGOTIATION, sdp: SDP });
    await pair.host.expect('RTC_ANSWER');
    for (const client of [pair.host, pair.guest]) {
      client.send('RTC_ESTABLISHED', { negotiationId: NEGOTIATION });
      expect((await client.expect('RTC_ESTABLISHED_ACK')).payload.negotiationId).toBe(NEGOTIATION);
    }
    return pair;
  }

  it('uses a 5-second default heartbeat that removes a silent socket within 10 seconds', async () => {
    expect(DEFAULT_HEARTBEAT_INTERVAL_MS).toBe(5000);
    const instance = await startServer();
    const { host, guest } = await roomPair(instance);
    // Worst phase: the guest answers a ping, then its network goes silent at once.
    await heartbeat(instance);
    guest.socket.pause();
    const silentAt = instance.clock.now;
    await heartbeat(instance);
    // One pass after the loss the socket is still bound: its last ping was answered.
    expect(instance.logs.some((event) => event.event === 'participant_disconnected')).toBe(false);
    await heartbeat(instance);
    expect((await host.expect('ROOM_PARTICIPANT_CONNECTION')).payload.signaling).toBe(
      'RECONNECTING',
    );
    expect(instance.clock.now - silentAt).toBe(2 * DEFAULT_HEARTBEAT_INTERVAL_MS);
    expect(instance.clock.now - silentAt).toBeLessThanOrEqual(10_000);
    // The responsive host was never removed, however many passes ran.
    for (let pass = 0; pass < 12; pass += 1) await heartbeat(instance);
    expect(host.socket.readyState).toBe(WebSocket.OPEN);
    expect(
      instance.logs.filter(
        (event) => event.event === 'transport_error' && event.detail === 'liveness_timeout',
      ),
    ).toHaveLength(1);
  });

  it('refuses early authenticated resumes until liveness removes the stale socket, then resumes the same membership', async () => {
    const instance = await startServer();
    const { host, guest, created, joined } = await establishedPair(instance);
    const { sessionId } = created.payload;
    const { participantId, resumeSecret } = joined.payload;

    // Worst heartbeat phase: the phone's last pong arrived just before its network vanished.
    await heartbeat(instance);
    guest.socket.pause();
    // Network restored at once: the client's first attempts find the old socket still bound.
    const restoredAt = instance.clock.now;
    const early = await resumeWith(instance, sessionId, participantId, resumeSecret);
    expect(expectType(early, 'ERROR').payload).toStrictEqual({
      code: 'SESSION_UNAVAILABLE',
      message: 'The room session is not available.',
      recoverable: true,
    });
    await heartbeat(instance);
    const second = await resumeWith(instance, sessionId, participantId, resumeSecret);
    expect(expectType(second, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
    expect(JSON.stringify(second.payload)).toBe(JSON.stringify(early.payload));

    await heartbeat(instance);
    expect((await host.expect('ROOM_PARTICIPANT_CONNECTION')).payload).toStrictEqual({
      participantId,
      signaling: 'RECONNECTING',
      activeNegotiationId: NEGOTIATION,
      negotiationCount: 1,
    });

    // Unbound now, yet every wrong credential is still refused alike.
    const refusals = [
      await resumeWith(instance, sessionId, participantId, flipped(resumeSecret)),
      await resumeWith(instance, sessionId, created.payload.participantId, resumeSecret),
      await resumeWith(instance, sessionId, flipped(participantId), resumeSecret),
      await resumeWith(instance, flipped(sessionId), participantId, resumeSecret),
    ];
    // An expired challenge is refused alike too.
    const slow = await TestClient.open(instance.port);
    slow.send('SESSION_RESUME_BEGIN', { sessionId, participantId });
    const { challenge } = (await slow.expect('SESSION_RESUME_CHALLENGE')).payload;
    instance.clock.advance(10_000);
    slow.send('SESSION_RESUME_PROVE', {
      challenge,
      proof: proofFor(resumeSecret, sessionId, participantId, challenge),
    });
    refusals.push(await slow.next());
    slow.socket.terminate();
    for (const refusal of refusals) {
      expect(JSON.stringify(refusal)).toContain('"code":"SESSION_UNAVAILABLE"');
      expect(refusal.payload).toStrictEqual(early.payload);
    }
    instance.clock.advance(-10_000);

    // The next authenticated attempt resumes the same membership.
    const client = await TestClient.open(instance.port);
    client.send('SESSION_RESUME_BEGIN', { sessionId, participantId });
    const fresh = (await client.expect('SESSION_RESUME_CHALLENGE')).payload.challenge;
    client.send('SESSION_RESUME_PROVE', {
      challenge: fresh,
      proof: proofFor(resumeSecret, sessionId, participantId, fresh),
    });
    const resumed = await client.expect('SESSION_RESUMED');
    // Restored within two heartbeat intervals of connectivity returning.
    expect(instance.clock.now - restoredAt).toBeLessThanOrEqual(2 * HEARTBEAT_MS);
    expect(resumed.payload).toMatchObject({
      sessionId,
      roomId: created.payload.roomId,
      participantId,
      role: 'guest',
      activeNegotiationId: NEGOTIATION,
      negotiationCount: 1,
    });
    expect((await host.expect('ROOM_PARTICIPANT_CONNECTION')).payload.signaling).toBe('CONNECTED');
    // A fresh peer recovery can begin at once, with the whole budget.
    client.send('RTC_RECOVERY_REQUEST', { negotiationId: NEGOTIATION });
    await host.expect('RTC_RECOVERY_REQUEST');
    host.send('RTC_RECOVER', {
      previousNegotiationId: NEGOTIATION,
      negotiationId: RECOVERY,
      sdp: SDP,
    });
    expect((await client.expect('RTC_RECOVER')).payload.negotiationId).toBe(RECOVERY);
    // One live signaling connection per participant: every refused attempt is gone.
    await until(() => instance.server.connectionCount === 2, 'refused attempts to close');
  });

  it('never lets any connection take over a live, responsive socket', async () => {
    const instance = await startServer();
    const { host, guest, created, joined } = await establishedPair(instance);
    const { sessionId } = created.payload;
    const { participantId, resumeSecret } = joined.payload;
    for (let pass = 0; pass < 8; pass += 1) {
      await heartbeat(instance);
      // Even a correct proof is refused while the old binding answers pings.
      const attempt = await resumeWith(instance, sessionId, participantId, resumeSecret);
      expect(expectType(attempt, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
    }
    expect(guest.socket.readyState).toBe(WebSocket.OPEN);
    // The old binding is still the membership: traffic reaches it.
    host.send('RTC_RECOVER', {
      previousNegotiationId: NEGOTIATION,
      negotiationId: RECOVERY,
      sdp: SDP,
    });
    expect((await guest.expect('RTC_RECOVER')).payload.negotiationId).toBe(RECOVERY);
    expect(instance.logs.some((event) => event.event === 'participant_resumed')).toBe(false);
  });

  it('refuses a resume once the reconnect grace has ended', async () => {
    const instance = await startServer();
    const { host, guest, created, joined } = await roomPair(instance);
    await heartbeat(instance);
    guest.socket.pause();
    await heartbeat(instance);
    await heartbeat(instance);
    await host.expect('ROOM_PARTICIPANT_CONNECTION');
    instance.clock.advance(GRACE);
    const late = await resumeWith(
      instance,
      created.payload.sessionId,
      joined.payload.participantId,
      joined.payload.resumeSecret,
    );
    expect(expectType(late, 'ERROR').payload.code).toBe('SESSION_UNAVAILABLE');
  });
});
