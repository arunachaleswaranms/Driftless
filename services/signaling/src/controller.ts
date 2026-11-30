import {
  CLIENT_PROTOCOL_CLOSE,
  MAX_SIGNALING_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  fitsUtf8Bytes,
  parseClientMessage,
  serializeMessage,
  type ClientMessage,
  type ErrorCode,
  type NegotiationMessage,
  type NegotiationMessageType,
  type NegotiationSnapshot,
  type ParticipantId,
  type ParticipantLeftReason,
  type ParticipantSignalingState,
  type ResumeChallenge,
  type RtcEstablishedMessage,
  type ServerMessage,
  type SessionResumeBeginMessage,
  type SessionResumeProveMessage,
  type SessionId,
} from '@driftless/protocol';
import type { AdmissionLimiter } from './admission.js';
import { cryptoRandom, generateResumeChallenge, type RandomSource } from './credentials.js';
import type { Logger, RejectionDetail } from './logger.js';
import { DEFAULT_RATE_LIMIT, TokenBucket, type RateLimit } from './rateLimiter.js';
import type { RtcConfigIssuer } from './rtcConfig.js';
import type {
  ExpiryEvent,
  LeaveRoomResult,
  Member,
  MemberKey,
  NegotiationStep,
  RoomStore,
} from './roomStore.js';

/** What the controller needs from a live transport connection. */
export interface ConnectionTransport {
  /** False when the output guard refuses a write on a live transport. */
  send(text: string): boolean | undefined;
  close(code: number, reason: string): void;
  ping?(): void;
  terminate?(): void;
}

/**
 * Explicit connection states. IN_ROOM is derived from the room store, which is
 * the single source of truth for membership.
 *
 *   NOT_IN_ROOM --ROOM_CREATE / ROOM_JOIN--> IN_ROOM
 *   NOT_IN_ROOM --SESSION_RESUME_BEGIN--> RESUMING
 *   RESUMING --SESSION_RESUME_PROVE, accepted--> IN_ROOM
 *   RESUMING --SESSION_RESUME_PROVE, refused, or challenge expiry--> NOT_IN_ROOM
 *   IN_ROOM --ROOM_LEAVE / ROOM_CLOSED--> NOT_IN_ROOM
 *   any --transport closed / server close--> CLOSED (terminal)
 */
export type ConnectionState = 'NOT_IN_ROOM' | 'RESUMING' | 'IN_ROOM' | 'CLOSED';

export interface Connection {
  readonly id: number;
  readonly state: ConnectionState;
  /** A text message arrived. */
  receiveText(text: string | (() => string)): void;
  /** A binary message arrived. Signaling never accepts binary data. */
  receiveBinary(): void;
  /**
   * The transport closed, for any reason, with the close code the transport
   * reported. `policyViolation` marks a close the transport itself made
   * because the client broke the WebSocket protocol.
   */
  transportClosed(code: number, policyViolation?: boolean): void;
  pong(): void;
  transportFailed(): void;
  transportViolation(): void;
}

/** WebSocket close codes used by the service. */
export const CLOSE_CODES = {
  NORMAL: 1000,
  GOING_AWAY: 1001,
  PROTOCOL_ERROR: 1002,
  UNSUPPORTED_DATA: 1003,
  POLICY_VIOLATION: 1008,
  INTERNAL_ERROR: 1011,
} as const;

/** Invalid messages tolerated per connection before it is closed. */
export const MAX_PROTOCOL_VIOLATIONS = 5;

/** How long a resume challenge may be answered. Provisional. */
export const RESUME_CHALLENGE_TTL_MS = 10_000;
export const UNBOUND_LEASE_MS = 15_000;
export const MAX_UNBOUND_RESERVATIONS = 64;
export const MAX_UPGRADED_TRANSPORTS = 256;

/**
 * ICE configurations one connection may request. A browser asks once after
 * admission or resume, and again only before a peer connection when its
 * configuration is about to expire, so a few suffice for every negotiation
 * a membership may use. Provisional.
 */
export const MAX_RTC_CONFIG_REQUESTS_PER_CONNECTION = 8;

/**
 * Whether a closed connection's membership may be resumed. A client that
 * closes with 1000 (normal closure), 1001 (going away: the page closed or
 * navigated), or a protocol close (1002 or the browser-safe private code)
 * ended the connection on purpose; a page that goes away has lost its
 * in-memory resume secret anyway. Its membership ends at once. Every other
 * ending, above all a lost TCP connection (1006), is treated as a transport
 * loss.
 */
export function isResumableClose(code: number): boolean {
  return (
    code !== CLOSE_CODES.NORMAL &&
    code !== CLOSE_CODES.GOING_AWAY &&
    code !== CLOSE_CODES.PROTOCOL_ERROR &&
    code !== CLIENT_PROTOCOL_CLOSE
  );
}

/** Fixed client-facing text for each error code. Never derived from input. */
export const ERROR_MESSAGES: Readonly<Record<ErrorCode, string>> = {
  INVALID_MESSAGE: 'The message is not a valid Driftless signaling message.',
  UNSUPPORTED_PROTOCOL: 'This server supports only Driftless protocol version 1.',
  INVALID_STATE: 'The request is not allowed in the current room state.',
  ROOM_UNAVAILABLE: 'The room is not available.',
  ROOM_FULL: 'The room already has the maximum number of participants.',
  RATE_LIMITED: 'Too many messages were sent.',
  SERVER_ERROR: 'The server could not process the request.',
  SESSION_UNAVAILABLE: 'The room session is not available.',
};

export interface SignalingControllerOptions {
  readonly store: RoomStore;
  readonly logger: Logger;
  /** Monotonic service time, expressed in milliseconds since the Unix epoch. */
  readonly clock: () => number;
  readonly rateLimit?: RateLimit;
  readonly maxViolations?: number;
  /** Source of resume challenges; Node's secure generator by default. */
  readonly random?: RandomSource;
  readonly challengeTtlMs?: number;
  readonly maxConnections?: number;
  readonly admission?: AdmissionLimiter;
  /** Issues ICE configurations to room members; none, if absent. */
  readonly rtcConfig?: RtcConfigIssuer;
}

const NEGOTIATION_STEPS: Readonly<Record<NegotiationMessageType, NegotiationStep>> = {
  RTC_OFFER: 'offer',
  RTC_ANSWER: 'answer',
  ICE_CANDIDATE: 'candidate',
  ICE_COMPLETE: 'complete',
  RTC_RECOVER: 'recover',
  RTC_RECOVERY_REQUEST: 'recovery_request',
};

/** A server message without the envelope fields the controller fills in. */
type ServerBody = ServerMessage extends infer Message
  ? Message extends ServerMessage
    ? Pick<Message, 'type' | 'payload'>
    : never
  : never;

/** A challenge issued to one connection, answerable once, until it expires. */
interface PendingChallenge {
  readonly challenge: ResumeChallenge;
  readonly sessionId: SessionId;
  readonly participantId: ParticipantId;
  readonly expiresAt: number;
}

interface ConnectionRecord {
  readonly id: number;
  readonly transport: ConnectionTransport;
  readonly sourceTag: string | undefined;
  readonly bucket: TokenBucket;
  /** Highest accepted client sequence; -1 before the first message. */
  lastSequence: number;
  nextServerSequence: number;
  violations: number;
  state: 'unbound' | 'bound' | 'closing-reserved' | 'closing-terminal' | 'released';
  unboundUntil: number;
  closeAtTick: number;
  alive: boolean;
  challenge: PendingChallenge | undefined;
  rtcConfigRequests: number;
}

/**
 * Per-connection signaling session logic: rate limiting, parsing, sequence
 * checks, state rules, room operations, session resume, and notifications.
 * It knows nothing about WebSockets; the server adapts sockets to
 * `ConnectionTransport`.
 *
 * Sequences belong to one connection. A resumed participant's new connection
 * starts its own sequence space from its first message, but the reset grants
 * nothing: only an accepted resume proof binds the connection to the
 * membership, and nothing sent on or queued for the old connection is
 * replayed.
 */
export class SignalingController {
  readonly #store: RoomStore;
  readonly #logger: Logger;
  readonly #clock: () => number;
  readonly #rateLimit: RateLimit;
  readonly #maxViolations: number;
  readonly #random: RandomSource;
  readonly #challengeTtlMs: number;
  readonly #rtcConfig: RtcConfigIssuer | undefined;
  readonly #maxConnections: number;
  readonly #admission: AdmissionLimiter | undefined;
  readonly #connections = new Map<number, ConnectionRecord>();
  #unboundReservations = 0;
  #sweepTick = 0;
  #nextId = 1;
  #shutDown = false;

  constructor(options: SignalingControllerOptions) {
    this.#store = options.store;
    this.#logger = options.logger;
    this.#clock = options.clock;
    this.#rateLimit = options.rateLimit ?? DEFAULT_RATE_LIMIT;
    this.#maxViolations = options.maxViolations ?? MAX_PROTOCOL_VIOLATIONS;
    this.#random = options.random ?? cryptoRandom;
    this.#challengeTtlMs = options.challengeTtlMs ?? RESUME_CHALLENGE_TTL_MS;
    this.#rtcConfig = options.rtcConfig;
    this.#admission = options.admission;
    this.#maxConnections = Math.min(
      options.maxConnections ?? MAX_UPGRADED_TRANSPORTS,
      MAX_UPGRADED_TRANSPORTS,
    );
  }

  get connectionCount(): number {
    return this.#connections.size;
  }

  get transportCounts() {
    const counts = { unbound: 0, bound: 0, 'closing-reserved': 0, 'closing-terminal': 0 };
    for (const record of this.#connections.values()) {
      if (record.state !== 'released') counts[record.state] += 1;
    }
    return counts;
  }

  get hasUpgradeCapacity(): boolean {
    return (
      !this.#shutDown &&
      this.#connections.size < this.#maxConnections &&
      this.#unboundReservations < MAX_UNBOUND_RESERVATIONS
    );
  }

  /** Resume challenges awaiting an answer, for tests. */
  get pendingChallengeCount(): number {
    let count = 0;
    for (const record of this.#connections.values()) if (record.challenge !== undefined) count += 1;
    return count;
  }

  connect(transport: ConnectionTransport): Connection {
    const connection = this.reserveUpgrade(transport, this.#clock());
    if (connection === undefined) throw new Error('No signaling transport capacity.');
    return connection;
  }

  /** Reserves both charges before an upgrade can attach any inbound callbacks. */
  reserveUpgrade(
    transport: ConnectionTransport,
    now: number,
    sourceTag?: string,
  ): Connection | undefined {
    if (!this.hasUpgradeCapacity) return undefined;
    const record: ConnectionRecord = {
      id: this.#nextId++,
      transport,
      sourceTag,
      bucket: new TokenBucket(this.#rateLimit, now),
      lastSequence: -1,
      nextServerSequence: 0,
      violations: 0,
      state: 'unbound',
      unboundUntil: now + UNBOUND_LEASE_MS,
      closeAtTick: 0,
      alive: true,
      challenge: undefined,
      rtcConfigRequests: 0,
    };
    this.#connections.set(record.id, record);
    this.#unboundReservations += 1;
    this.#logger.log({ event: 'connection_opened', connection: record.id });

    const state = (): ConnectionState => {
      if (record.state === 'bound') return 'IN_ROOM';
      if (record.state !== 'unbound') return 'CLOSED';
      return record.challenge === undefined ? 'NOT_IN_ROOM' : 'RESUMING';
    };
    return {
      id: record.id,
      get state() {
        return state();
      },
      receiveText: (text) => {
        this.#receiveText(record, text);
      },
      receiveBinary: () => {
        this.#receiveBinary(record);
      },
      transportClosed: (code, policyViolation = false) => {
        if (record.state === 'released') return;
        const now = this.#clock();
        this.#finalize(record, !policyViolation && isResumableClose(code), now);
        this.#logger.log({ event: 'connection_closed', connection: record.id, code });
      },
      pong: () => {
        if (this.#eligible(record, this.#clock())) record.alive = true;
      },
      transportFailed: () => {
        this.#loseTransport(record, this.#clock());
      },
      transportViolation: () => {
        const now = this.#clock();
        if (!this.#eligible(record, now)) return;
        const bound = record.state === 'bound';
        this.#markClosing(record);
        if (bound) this.#depart(record, false, now);
      },
    };
  }

  /**
   * Applies every deadline due now: room expiry, the end of reconnect grace
   * periods, and resume challenge expiry. Called by one periodic sweep.
   */
  sweep(now = this.#clock()): void {
    this.#sweepTick += 1;
    const expired = this.#store.expireDue(now);
    for (const event of expired) this.#commitExpiry(event, now);
    for (const event of expired) this.#notifyExpiry(event, now);
    for (const record of this.#connections.values()) {
      this.#expireUnbound(record, now);
      if (record.challenge !== undefined && now >= record.challenge.expiresAt) {
        record.challenge = undefined;
      }
      if (record.closeAtTick === this.#sweepTick) {
        record.transport.close(CLOSE_CODES.GOING_AWAY, 'signaling transport ended');
      } else if (record.closeAtTick !== 0 && this.#sweepTick >= record.closeAtTick + 2) {
        record.transport.terminate?.();
      }
    }
  }

  heartbeat(): void {
    const now = this.#clock();
    for (const record of this.#connections.values()) {
      if (!this.#eligible(record, now)) continue;
      if (!record.alive) {
        this.#logger.log({
          event: 'transport_error',
          connection: record.id,
          detail: 'liveness_timeout',
        });
        this.#loseTransport(record, now);
      } else {
        record.alive = false;
        record.transport.ping?.();
      }
    }
  }

  #eligible(record: ConnectionRecord, now: number): boolean {
    this.#expireUnbound(record, now);
    return (
      record.state === 'unbound' ||
      (record.state === 'bound' &&
        this.#expireBinding(record, now) &&
        this.#store.membershipOf(record.id) !== undefined)
    );
  }

  #expireUnbound(record: ConnectionRecord, now: number): void {
    if (record.state === 'unbound' && now >= record.unboundUntil) this.#markClosing(record);
  }

  /** Returns false when the operation arrived on a binding that just ended. */
  #expireBinding(record: ConnectionRecord, now: number): boolean {
    const expiry = this.#store.expireBinding(record.id, now);
    if (expiry === undefined) return true;
    this.#publishExpiry(expiry, now);
    return expiry.kind !== 'room_closed';
  }

  #publishExpiry(event: ExpiryEvent, now: number): void {
    this.#commitExpiry(event, now);
    this.#notifyExpiry(event, now);
  }

  #commitExpiry(event: ExpiryEvent, now: number): void {
    if (event.kind === 'room_closed') {
      for (const member of event.connected) this.#releaseBinding(member.key, now, true);
    }
  }

  #notifyExpiry(event: ExpiryEvent, now: number): void {
    if (event.kind === 'room_closed') {
      if (event.reason === 'HOST_RECONNECT_TIMEOUT') {
        this.#logger.log({ event: 'reconnect_timeout', role: 'host' });
      }
      this.#logger.log({ event: 'room_closed', reason: event.reason });
      for (const member of event.connected) {
        const record = this.#connections.get(member.key);
        if (record !== undefined) {
          this.#send(record, { type: 'ROOM_CLOSED', payload: { reason: event.reason } }, now);
        }
      }
      return;
    }
    this.#logger.log({ event: 'reconnect_timeout', role: 'guest' });
    this.#sendTo(
      event.host.key,
      {
        type: 'ROOM_PARTICIPANT_LEFT',
        payload: { participantId: event.guest.participantId, reason: 'RECONNECT_TIMEOUT' },
      },
      now,
    );
  }

  /** Closes every connection, drops all room state, and refuses new connections. */
  shutdown(): void {
    this.#shutDown = true;
    this.#store.clear();
    for (const record of this.#connections.values()) this.#markClosing(record);
    for (const record of this.#connections.values()) {
      record.transport.close(CLOSE_CODES.GOING_AWAY, 'server shutting down');
    }
  }

  #receiveText(record: ConnectionRecord, text: string | (() => string)): void {
    const now = this.#clock();
    if (!this.#eligible(record, now) || !this.#withinRateLimit(record, now)) return;

    const parsed = parseClientMessage(typeof text === 'string' ? text : text());
    if (!parsed.ok) {
      if (parsed.code === 'UNSUPPORTED_PROTOCOL') {
        this.#reject(record, 'UNSUPPORTED_PROTOCOL', parsed.reason, false, now);
        this.#terminate(record, CLOSE_CODES.PROTOCOL_ERROR, 'unsupported protocol version', now);
      } else {
        this.#violation(record, parsed.reason, now);
      }
      return;
    }

    const { message } = parsed;
    // Sequence orders messages within this connection. It authorizes nothing.
    if (message.sequence <= record.lastSequence) {
      this.#violation(record, 'stale_sequence', now);
      return;
    }
    record.lastSequence = message.sequence;

    try {
      this.#dispatch(record, message, now);
    } catch {
      // The exception is not logged or echoed: it could carry request data.
      this.#logger.log({ event: 'internal_error', context: 'dispatch' });
      this.#reject(record, 'SERVER_ERROR', 'room_request', false, now);
      this.#terminate(record, CLOSE_CODES.INTERNAL_ERROR, 'internal error', now);
    }
  }

  #receiveBinary(record: ConnectionRecord): void {
    const now = this.#clock();
    if (!this.#eligible(record, now) || !this.#withinRateLimit(record, now)) return;
    this.#reject(record, 'INVALID_MESSAGE', 'binary_message', false, now);
    this.#terminate(record, CLOSE_CODES.UNSUPPORTED_DATA, 'binary messages are not accepted', now);
  }

  #withinRateLimit(record: ConnectionRecord, now: number): boolean {
    if (record.bucket.tryTake(now)) return true;
    this.#reject(record, 'RATE_LIMITED', 'rate_limited', false, now);
    this.#terminate(record, CLOSE_CODES.POLICY_VIOLATION, 'rate limit exceeded', now);
    return false;
  }

  #violation(record: ConnectionRecord, detail: RejectionDetail, now: number): void {
    record.violations += 1;
    if (record.violations < this.#maxViolations) {
      this.#reject(record, 'INVALID_MESSAGE', detail, true, now);
      return;
    }
    this.#reject(record, 'INVALID_MESSAGE', detail, false, now);
    this.#logger.log({
      event: 'message_rejected',
      connection: record.id,
      code: 'INVALID_MESSAGE',
      detail: 'violation_limit',
    });
    this.#terminate(record, CLOSE_CODES.POLICY_VIOLATION, 'too many invalid messages', now);
  }

  #dispatch(record: ConnectionRecord, message: ClientMessage, now: number): void {
    if (record.challenge !== undefined && now >= record.challenge.expiresAt) {
      record.challenge = undefined;
    }
    // A connection that has asked to resume may only answer its challenge.
    if (record.challenge !== undefined && message.type !== 'SESSION_RESUME_PROVE') {
      this.#reject(record, 'INVALID_STATE', 'resume_request', true, now);
      return;
    }
    switch (message.type) {
      case 'ROOM_CREATE': {
        if (!this.#permit(record, 'create', now)) return;
        const result = this.#store.createRoom(record.id, now);
        if (!result.ok) {
          this.#reject(record, result.code, 'room_request', true, now);
          return;
        }
        this.#bind(record);
        this.#send(
          record,
          {
            type: 'ROOM_CREATED',
            payload: {
              roomId: result.roomId,
              sessionId: result.sessionId,
              inviteSecret: result.inviteSecret,
              resumeSecret: result.resumeSecret,
              participantId: result.host.participantId,
              role: 'host',
              expiresAt: result.expiresAt,
            },
          },
          now,
        );
        this.#logger.log({ event: 'room_created', connection: record.id });
        return;
      }
      case 'ROOM_JOIN': {
        const { roomId, inviteSecret } = message.payload;
        if (!this.#permit(record, 'join', now)) return;
        if (this.#admission?.permitJoinTarget(roomId, now) === false) {
          this.#reject(record, 'ROOM_UNAVAILABLE', 'room_request', true, now);
          return;
        }
        let expiry: ExpiryEvent | undefined;
        const result = this.#store.joinRoom(record.id, roomId, inviteSecret, now, (event) => {
          expiry = event;
        });
        if (!result.ok) {
          if (expiry !== undefined) this.#publishExpiry(expiry, now);
          this.#reject(record, result.code, 'room_request', true, now);
          return;
        }
        this.#bind(record);
        this.#send(
          record,
          {
            type: 'ROOM_JOINED',
            payload: {
              roomId: result.roomId,
              sessionId: result.sessionId,
              resumeSecret: result.resumeSecret,
              participantId: result.guest.participantId,
              role: 'guest',
              peer: { participantId: result.host.participantId, role: 'host' },
              expiresAt: result.expiresAt,
            },
          },
          now,
        );
        if (expiry !== undefined) this.#publishExpiry(expiry, now);
        if (record.state === 'bound') {
          this.#sendTo(
            result.host.key,
            {
              type: 'ROOM_PARTICIPANT_JOINED',
              payload: {
                participant: { participantId: result.guest.participantId, role: 'guest' },
              },
            },
            now,
          );
        }
        this.#logger.log({ event: 'participant_joined', connection: record.id });
        return;
      }
      case 'ROOM_LEAVE': {
        const result = this.#store.leaveRoom(record.id);
        if (!result.ok) {
          this.#reject(record, result.code, 'room_request', true, now);
          return;
        }
        this.#releaseBinding(record.id, now, true);
        if (result.kind === 'room_closed') this.#releaseBinding(result.guest?.key, now, true);
        this.#send(record, { type: 'ROOM_LEFT', payload: {} }, now);
        this.#announceDeparture(record.id, result, 'LEFT', now);
        return;
      }
      case 'SESSION_RESUME_BEGIN':
        if (this.#permit(record, 'resume', now)) this.#beginResume(record, message, now);
        return;
      case 'SESSION_RESUME_PROVE':
        this.#proveResume(record, message, now);
        return;
      case 'RTC_CONFIG_REQUEST':
        this.#issueRtcConfig(record, now);
        return;
      case 'RTC_ESTABLISHED':
        this.#recordEstablished(record, message, now);
        return;
      case 'RTC_OFFER':
      case 'RTC_ANSWER':
      case 'ICE_CANDIDATE':
      case 'ICE_COMPLETE':
      case 'RTC_RECOVER':
      case 'RTC_RECOVERY_REQUEST':
        this.#relayNegotiation(record, message, now);
        return;
    }
  }

  #permit(record: ConnectionRecord, operation: 'create' | 'join' | 'resume', now: number): boolean {
    if (record.state !== 'unbound') {
      this.#reject(
        record,
        'INVALID_STATE',
        operation === 'resume' ? 'resume_request' : 'room_request',
        true,
        now,
      );
      return false;
    }
    if (
      record.sourceTag === undefined ||
      this.#admission?.permit(operation, record.sourceTag, now) !== false
    )
      return true;
    this.#reject(record, 'RATE_LIMITED', 'rate_limited', true, now);
    return false;
  }

  /**
   * Issues a one-time challenge bound to this connection. The answer is the
   * same whether or not the session and participant exist, so it reveals
   * nothing about either.
   */
  #beginResume(record: ConnectionRecord, message: SessionResumeBeginMessage, now: number): void {
    if (this.#store.membershipOf(record.id) !== undefined) {
      this.#reject(record, 'INVALID_STATE', 'resume_request', true, now);
      return;
    }
    const challenge = generateResumeChallenge(this.#random);
    record.challenge = {
      challenge,
      sessionId: message.payload.sessionId,
      participantId: message.payload.participantId,
      expiresAt: Math.min(now + this.#challengeTtlMs, record.unboundUntil),
    };
    this.#send(record, { type: 'SESSION_RESUME_CHALLENGE', payload: { challenge } }, now);
    this.#logger.log({ event: 'resume_challenge_issued', connection: record.id });
  }

  /**
   * Checks the proof against this connection's pending challenge, which is
   * consumed whatever the outcome. On success the connection carries the
   * participant's membership and receives the authoritative snapshot; the
   * peer, if connected, learns that the participant's signaling is back.
   */
  #proveResume(record: ConnectionRecord, message: SessionResumeProveMessage, now: number): void {
    const pending = record.challenge;
    record.challenge = undefined;
    if (this.#store.membershipOf(record.id) !== undefined) {
      this.#reject(record, 'INVALID_STATE', 'resume_request', true, now);
      return;
    }
    let expiry: ExpiryEvent | undefined;
    const result =
      pending !== undefined &&
      message.payload.challenge === pending.challenge &&
      now < pending.expiresAt
        ? this.#store.resume(
            record.id,
            pending.sessionId,
            pending.participantId,
            pending.challenge,
            message.payload.proof,
            now,
            (event) => {
              expiry = event;
            },
          )
        : undefined;
    if (result?.ok === true) this.#bind(record);
    if (expiry !== undefined) this.#publishExpiry(expiry, now);
    if (result?.ok !== true) {
      // One answer for every refusal: an unknown session or participant, a
      // wrong or stale proof, a participant that is still connected, an
      // ended grace period, and an expired room.
      this.#logger.log({ event: 'resume_rejected', connection: record.id });
      this.#send(
        record,
        {
          type: 'ERROR',
          payload: {
            code: 'SESSION_UNAVAILABLE',
            message: ERROR_MESSAGES.SESSION_UNAVAILABLE,
            recoverable: true,
          },
        },
        now,
      );
      return;
    }
    const { member, peer, negotiation } = result;
    const common = {
      sessionId: result.sessionId,
      roomId: result.roomId,
      participantId: member.participantId,
      expiresAt: result.expiresAt,
      ...negotiation,
    };
    if (member.role === 'host') {
      this.#send(
        record,
        {
          type: 'SESSION_RESUMED',
          payload: {
            ...common,
            role: 'host',
            peer: peer === undefined ? null : peerPresence(peer, 'guest'),
          },
        },
        now,
      );
    } else {
      if (peer === undefined) throw new Error('A guest membership without a host.');
      this.#send(
        record,
        {
          type: 'SESSION_RESUMED',
          payload: { ...common, role: 'guest', peer: peerPresence(peer, 'host') },
        },
        now,
      );
    }
    this.#logger.log({ event: 'participant_resumed', connection: record.id });
    if (record.state === 'bound' && peer?.key !== undefined) {
      this.#sendTo(peer.key, presence(member.participantId, 'CONNECTED', negotiation), now);
    }
  }

  /**
   * Answers a room member, and only a room member, with its ICE
   * configuration. A connection outside a room, or one still resuming, has
   * no authenticated membership and receives no credential. The answer goes
   * to this connection alone, and its TURN credential is derived for this
   * participant and expires no later than the room.
   */
  #issueRtcConfig(record: ConnectionRecord, now: number): void {
    const member = this.#store.membershipOf(record.id);
    const roomExpiresAt = this.#store.roomExpiryOf(record.id);
    if (
      member === undefined ||
      roomExpiresAt === undefined ||
      record.rtcConfigRequests >= MAX_RTC_CONFIG_REQUESTS_PER_CONNECTION
    ) {
      this.#reject(record, 'INVALID_STATE', 'rtc_config_request', true, now);
      return;
    }
    record.rtcConfigRequests += 1;
    const issued = this.#rtcConfig?.issue(member.participantId, now, roomExpiresAt) ?? {
      expiresAt: roomExpiresAt,
      iceServers: [],
      turn: false,
    };
    this.#send(
      record,
      {
        type: 'RTC_CONFIG',
        payload: { expiresAt: issued.expiresAt, iceServers: issued.iceServers },
      },
      now,
    );
    this.#logger.log({
      event: 'rtc_config_issued',
      connection: record.id,
      turn: issued.turn ? 'issued' : 'not_configured',
    });
  }

  /**
   * Records a member's report that its peer session for the active
   * negotiation is established, and acknowledges it to this connection only,
   * so that a client whose earlier report may have been lost with its
   * connection can tell it was recorded. A repeated report is acknowledged
   * again and changes nothing. Nothing is relayed to the peer.
   */
  #recordEstablished(record: ConnectionRecord, message: RtcEstablishedMessage, now: number): void {
    const { negotiationId } = message.payload;
    const result = this.#store.establish(record.id, negotiationId);
    if (!result.ok) {
      this.#reject(record, result.code, 'establishment_report', true, now);
      return;
    }
    this.#send(record, { type: 'RTC_ESTABLISHED_ACK', payload: { negotiationId } }, now);
    if (result.reset) {
      this.#logger.log({ event: 'negotiation_established', connection: record.id });
    }
  }

  /**
   * Relays one negotiation message to the sender's peer. The room store
   * decides legality and the recipient from the sender's membership alone,
   * and refuses it while the recipient is reconnecting: nothing is queued.
   * The relayed message is rebuilt from the validated payload, and neither
   * the session description nor the candidate is retained or logged.
   */
  #relayNegotiation(record: ConnectionRecord, message: NegotiationMessage, now: number): void {
    const body = { type: message.type, payload: message.payload } as ServerBody;
    // The relay carries the service's own envelope, which may be longer than
    // the sender's. Refuse a message whose relay could exceed the bound
    // before any state changes, so the recipient never receives one its
    // parser must reject.
    if (
      !fitsUtf8Bytes(
        serializeMessage(withEnvelope(body, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)),
        MAX_SIGNALING_MESSAGE_BYTES,
      )
    ) {
      this.#violation(record, 'relay_too_large', now);
      return;
    }
    const step = NEGOTIATION_STEPS[message.type];
    const previous =
      message.type === 'RTC_RECOVER' ? message.payload.previousNegotiationId : undefined;
    const result = this.#store.negotiate(record.id, step, message.payload.negotiationId, previous);
    if (!result.ok) {
      this.#reject(record, result.code, 'negotiation_request', true, now);
      return;
    }
    this.#sendTo(result.recipient.key, body, now);
    if (step !== 'candidate') {
      this.#logger.log({ event: 'negotiation_relayed', connection: record.id, step });
    }
  }

  /** Tells the remaining member, if connected, that `key`'s membership ended. */
  #announceDeparture(
    key: MemberKey,
    result: Extract<LeaveRoomResult, { ok: true }>,
    reason: ParticipantLeftReason,
    now: number,
  ): void {
    this.#logger.log({ event: 'participant_left', connection: key, reason });
    if (result.kind === 'guest_left') {
      this.#sendTo(
        result.host.key,
        {
          type: 'ROOM_PARTICIPANT_LEFT',
          payload: { participantId: result.guest.participantId, reason },
        },
        now,
      );
      return;
    }
    // The host is gone: the room closes. The guest is not promoted.
    const closedReason = reason === 'LEFT' ? 'HOST_LEFT' : 'HOST_DISCONNECTED';
    this.#logger.log({ event: 'room_closed', reason: closedReason });
    const guest =
      result.guest?.key === undefined ? undefined : this.#connections.get(result.guest.key);
    if (guest !== undefined) {
      this.#send(guest, { type: 'ROOM_CLOSED', payload: { reason: closedReason } }, now);
    }
  }

  #bind(record: ConnectionRecord): void {
    record.state = 'bound';
    this.#unboundReservations -= 1;
    record.unboundUntil = 0;
    record.challenge = undefined;
  }

  #releaseBinding(key: MemberKey | undefined, now: number, reusable: boolean): void {
    const record = key === undefined ? undefined : this.#connections.get(key);
    if (record?.state !== 'bound') return;
    if (reusable && this.#unboundReservations < MAX_UNBOUND_RESERVATIONS) {
      this.#unboundReservations += 1;
      record.state = 'unbound';
      record.unboundUntil = now + UNBOUND_LEASE_MS;
      record.challenge = undefined;
    } else {
      this.#markClosing(record);
    }
  }

  #markClosing(record: ConnectionRecord): void {
    if (record.state !== 'bound' && record.state !== 'unbound') return;
    record.state = record.state === 'bound' ? 'closing-terminal' : 'closing-reserved';
    record.unboundUntil = 0;
    record.challenge = undefined;
    record.closeAtTick = this.#sweepTick + 1;
  }

  #finalize(record: ConnectionRecord, resumable: boolean, now: number): void {
    const bound = record.state === 'bound';
    if (record.state === 'unbound' || record.state === 'closing-reserved') {
      this.#unboundReservations -= 1;
    }
    this.#connections.delete(record.id);
    record.state = 'released';
    record.challenge = undefined;
    if (bound) this.#depart(record, resumable, now);
  }

  #depart(record: ConnectionRecord, resumable: boolean, now: number): void {
    if (!this.#expireBinding(record, now)) return;
    if (resumable) {
      const lost = this.#store.connectionLost(record.id, now);
      if (!lost.ok) return;
      this.#logger.log({ event: 'participant_disconnected', connection: record.id });
      this.#sendTo(
        lost.peer?.key,
        presence(lost.member.participantId, 'RECONNECTING', lost.negotiation),
        now,
      );
      return;
    }
    const result = this.#store.leaveRoom(record.id);
    if (!result.ok) return;
    if (result.kind === 'room_closed') this.#releaseBinding(result.guest?.key, now, true);
    this.#announceDeparture(record.id, result, 'DISCONNECTED', now);
  }

  #loseTransport(record: ConnectionRecord, now: number): void {
    if (!this.#eligible(record, now)) return;
    const bound = record.state === 'bound';
    this.#markClosing(record);
    if (bound) this.#depart(record, true, now);
    record.transport.terminate?.();
  }

  /**
   * Closes the connection for a policy or protocol violation. Its
   * membership ends at once: such a close is never resumable, so the same
   * participant cannot return through a resume to bypass the enforcement.
   */
  #terminate(record: ConnectionRecord, code: number, reason: string, now: number): void {
    const bound = record.state === 'bound';
    this.#markClosing(record);
    if (bound) this.#depart(record, false, now);
    record.transport.close(code, reason);
  }

  #reject(
    record: ConnectionRecord,
    code: ErrorCode,
    detail: RejectionDetail,
    recoverable: boolean,
    now: number,
  ): void {
    this.#logger.log({ event: 'message_rejected', connection: record.id, code, detail });
    this.#send(
      record,
      {
        type: 'ERROR',
        payload: { code, message: ERROR_MESSAGES[code], recoverable },
      },
      now,
      recoverable,
    );
  }

  #sendTo(key: MemberKey | undefined, body: ServerBody, now: number): void {
    const record = key === undefined ? undefined : this.#connections.get(key);
    if (record?.state === 'bound') this.#send(record, body, now);
  }

  #send(record: ConnectionRecord, body: ServerBody, now: number, allowTransportLoss = true): void {
    if (record.state === 'released') return;
    if (
      (record.state === 'closing-terminal' || record.state === 'closing-reserved') &&
      body.type !== 'ROOM_CLOSED' &&
      body.type !== 'ROOM_LEFT'
    )
      return;
    const message = withEnvelope(body, record.nextServerSequence++, now);
    if (record.transport.send(serializeMessage(message)) === false && allowTransportLoss) {
      this.#loseTransport(record, now);
    }
  }
}

function presence(
  participantId: ParticipantId,
  signaling: ParticipantSignalingState,
  negotiation: NegotiationSnapshot,
): ServerBody {
  return {
    type: 'ROOM_PARTICIPANT_CONNECTION',
    payload: { participantId, signaling, ...negotiation },
  };
}

function peerPresence<Role extends 'host' | 'guest'>(peer: Member, role: Role) {
  return {
    participantId: peer.participantId,
    role,
    signaling: peer.key === undefined ? 'RECONNECTING' : 'CONNECTED',
  } as const;
}

function withEnvelope(body: ServerBody, sequence: number, sentAt: number): ServerMessage {
  return { protocolVersion: PROTOCOL_VERSION, sequence, sentAt, ...body };
}
