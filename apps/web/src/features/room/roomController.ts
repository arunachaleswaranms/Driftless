import { LocalSyncController } from '../local-sync/localSyncController.ts';
import {
  MAX_NEGOTIATIONS_WITHOUT_ESTABLISHMENT,
  isInviteSecret,
  isRoomId,
  type ErrorCode,
  type InviteSecret,
  type NegotiationId,
  type NegotiationSnapshot,
  type ParticipantId,
  type ParticipantLeftReason,
  type ParticipantSignalingState,
  type ResumeSecret,
  type RoomClosedReason,
  type RoomId,
  type ServerMessage,
  type SessionId,
  type RtcConfigMessage,
  type SessionResumedMessage,
} from '@driftless/protocol';
import { classifySelectedPath } from './connectionStats.ts';
import {
  NO_DIAGNOSTICS,
  NO_RECOVERY,
  type ConnectionDiagnostics,
  type RecoveryDiagnostics,
  type TurnAvailability,
} from './diagnostics.ts';
import type {
  IceServersResult,
  IceTransportPolicy,
  IceTransportPolicyResult,
} from './iceServers.ts';
import {
  PeerSession,
  type ConnectionLossCause,
  type CreatePeerConnection,
  type PeerFailure,
  type PeerSessionState,
} from './peerSession.ts';
import {
  HOST_RECOVERY_DELAY_MS,
  LEAVE_RETRY_DELAYS_MS,
  RECONNECT_DELAYS_MS,
  RESUME_ATTEMPT_TIMEOUT_MS,
  browserTimers,
  type Cancel,
  type Timers,
} from './reconnectSchedule.ts';
import type { ProveResume } from './resumeProof.ts';
import { RoomDeadline, type TimeSample } from './roomDeadline.ts';
import {
  RTC_CONFIG_REFRESH_MARGIN_MS,
  RTC_CONFIG_WAIT_MS,
  acceptRtcConfig,
  type RuntimeIceConfig,
} from './rtcConfig.ts';
import {
  ABANDONED_CLOSURE_CODE,
  SignalingClient,
  type ClientBody,
  type CreateWebSocket,
  type SignalingCloseReason,
} from './signalingClient.ts';
import { SocialController, type SocialIntents } from './socialController.ts';
import type { SignalingUrlResult } from './signalingUrl.ts';
import { makeDiagnosticReport } from './diagnosticReport.ts';
import { mediaMatch } from '@driftless/sync-engine';
import {
  noticeFailure,
  presentRoom,
  type PublicFailure,
  type RoomPresentation,
} from './roomText.ts';

/** Whether a participant's signaling connection is up or being resumed. */
export type SignalingView = 'connected' | 'reconnecting';

/**
 * Peer transport progress with the one peer, independent of signaling.
 * `recovering` means an earlier peer session ended and a fresh one is being
 * set up or awaited; `failed` means recovery stopped at its bound.
 */
export type PeerConnectionView =
  'negotiating' | 'connecting' | 'connected' | 'interrupted' | 'recovering' | 'failed';

export interface PeerView {
  readonly participantId: ParticipantId;
  /** The other participant's signaling presence, as the service reports it. */
  readonly signaling: SignalingView;
  readonly connection: PeerConnectionView;
  /** Why the latest peer session ended, if one did. */
  readonly failure: PeerFailure | null;
  /** How a usable peer returned after a disruption. Presentation only. */
  readonly restoration?: 'in_place' | 'fresh' | null;
}

/**
 * Why the room view last changed without the user asking, or why a request
 * failed. Fixed tokens; the interface maps them to sanitized text.
 */
export type RoomNotice =
  | 'left'
  | 'host_left'
  | 'host_disconnected'
  | 'host_timed_out'
  | 'room_expired'
  | 'guest_left'
  | 'guest_disconnected'
  | 'guest_timed_out'
  | 'guest_gone'
  | 'restored'
  | 'signaling_lost'
  | 'session_unrecoverable'
  | 'connect_failed'
  | 'opening_cancelled'
  | 'protocol_error'
  | 'version'
  | 'policy_end'
  | 'room_unavailable'
  | 'room_full'
  | 'rate_limited'
  | 'request_rejected'
  | 'invalid_join_details'
  | 'insecure_origin'
  | 'invalid_ice_config';

/** Notices shown inside a room. `restored` follows a recovered disruption. */
export type HostRoomNotice =
  'guest_left' | 'guest_disconnected' | 'guest_timed_out' | 'guest_gone' | 'restored';

/**
 * Room membership, this participant's signaling connection, and the peer
 * transport are independent: a room may be `in-room` with signaling
 * `reconnecting` and the peer data channel still `connected`.
 */
export type RoomState =
  | { readonly phase: 'idle'; readonly notice: RoomNotice | null }
  | { readonly phase: 'opening'; readonly intent: 'create' | 'join' }
  | {
      readonly phase: 'in-room';
      readonly role: 'host';
      readonly roomId: RoomId;
      /** Held only while the room exists, for the host to share. */
      readonly inviteSecret: InviteSecret;
      readonly participantId: ParticipantId;
      readonly signaling: SignalingView;
      /** Null until a guest joins. */
      readonly peer: PeerView | null;
      readonly notice: HostRoomNotice | null;
    }
  | {
      readonly phase: 'in-room';
      readonly role: 'guest';
      readonly roomId: RoomId;
      readonly participantId: ParticipantId;
      readonly signaling: SignalingView;
      readonly peer: PeerView;
      readonly notice: 'restored' | null;
    }
  | { readonly phase: 'leaving'; readonly notice?: 'version' | 'policy_end' };

type InRoomState = Extract<RoomState, { phase: 'in-room' }>;

export interface RoomControllerOptions {
  readonly signalingUrl: SignalingUrlResult;
  /** Build-time STUN servers. */
  readonly iceServers: IceServersResult;
  /** The ICE transport policy; `all` unless a qualification build sets `relay`. */
  readonly iceTransportPolicy?: IceTransportPolicyResult;
  /**
   * `service`: after admission, and before a peer connection when needed,
   * ask the signaling service for ICE servers, including short-lived TURN
   * credentials, and use them with the build-time STUN servers. `none` (the
   * default) uses the build-time STUN servers only. The browser uses
   * `service`.
   */
  readonly rtcConfigSource?: 'service' | 'none';
  readonly createWebSocket: CreateWebSocket;
  readonly createPeerConnection: CreatePeerConnection;
  readonly createNegotiationId: () => NegotiationId;
  readonly proveResume: ProveResume;
  readonly clock: () => number;
  readonly monotonicClock?: () => number;
  /** One-shot timers for the reconnect schedule; the browser's by default. */
  readonly timers?: Timers;
}

/**
 * The membership credentials, in memory only and never in `RoomState`, so
 * the interface never sees the resume secret. Dropped when the room ends.
 */
interface Membership {
  readonly role: 'host' | 'guest';
  readonly roomId: RoomId;
  readonly sessionId: SessionId;
  readonly participantId: ParticipantId;
  readonly resumeSecret: ResumeSecret;
}

/**
 * One bounded schedule of resume attempts after signaling was lost.
 *
 * - `resume`: resume the membership and continue the room.
 * - `leave`: the user left while signaling was down; resume the membership
 *   only to end it at once with `ROOM_LEAVE`. A resume under this purpose
 *   never restores the room.
 *
 * The purpose changes once at most, from `resume` to `leave`, when the user
 * leaves; an attempt already in flight then continues under the new purpose.
 */
interface Reconnect {
  purpose: 'resume' | 'leave';
  delays: readonly number[];
  /** Index of the next attempt in `delays`. */
  next: number;
  /** The pending delay or attempt timeout. */
  cancelTimer: Cancel | undefined;
  attempt:
    | {
        readonly deadline: RoomDeadline;
        proofStarted: boolean;
        anchor: TimeSample | undefined;
      }
    | undefined;
}

const OPEN_LEAVE_MS = 5000;
const LEAVE_BUDGET_MS = 30_000;
const ROOM_MAX_LEASE_MS = 86_400_000;
const PEER_SETUP_MS = 12_000;
const GUEST_OFFER_MS = 7000;

interface PeerSetup {
  readonly deadline: RoomDeadline;
  offerUntil: RoomDeadline | undefined;
  rtcUntil: RoomDeadline | undefined;
  cancel: Cancel | undefined;
}

const IDLE: RoomState = { phase: 'idle', notice: null };

const CLOSED_NOTICES: Readonly<Record<RoomClosedReason, RoomNotice>> = {
  EXPIRED: 'room_expired',
  HOST_LEFT: 'host_left',
  HOST_DISCONNECTED: 'host_disconnected',
  HOST_RECONNECT_TIMEOUT: 'host_timed_out',
};

const LEFT_NOTICES: Readonly<Record<ParticipantLeftReason, HostRoomNotice>> = {
  LEFT: 'guest_left',
  DISCONNECTED: 'guest_disconnected',
  RECONNECT_TIMEOUT: 'guest_timed_out',
};

/**
 * Owns one room session: the signaling client, the peer session, the resume
 * schedule, and the state the interface renders. It knows nothing about
 * React; the interface subscribes to `getState()` and calls the actions.
 *
 * Nothing touches the network until the user creates or joins a room. State
 * lives in memory only: the invite and resume secrets are held while the
 * room exists and dropped with it, and nothing is persisted, so a reload
 * cannot resume a room.
 *
 * Recovery is bounded and never replays anything:
 *
 * - When signaling is lost, a working peer data channel is kept, any
 *   unfinished negotiation is abandoned, and a new connection resumes the
 *   membership by answering a challenge with the resume secret, on a fixed,
 *   finite schedule. After `SESSION_RESUMED` the controller reconciles with
 *   the service's snapshot before anything else is sent.
 * - A peer connection that is briefly `disconnected` is given a bounded grace
 *   to return, inside the peer session; if it does, nothing changes here.
 * - When the peer transport fails, the session is discarded, never repaired,
 *   and a fresh negotiation with a fresh connection and channel replaces it:
 *   the host sends a recovery offer, and the guest asks for one. Each
 *   participant reports a session that completes the authenticated handshake
 *   with `RTC_ESTABLISHED`, again after a resume until acknowledged, and once
 *   both have, the service restarts its count. At most
 *   MAX_NEGOTIATIONS_WITHOUT_ESTABLISHMENT negotiations are started in a row
 *   without one becoming established; the service enforces that bound, and
 *   this controller follows the same count so that it stops where the
 *   service would refuse.
 *
 * Messages that do not fit the current state, or that name a negotiation
 * other than the current one, are ignored, so a late event from an earlier
 * room, guest, negotiation, or connection never changes the current session.
 */
export class RoomController {
  readonly localSync = new LocalSyncController(
    undefined,
    undefined,
    () => this.#state.phase === 'in-room' && this.#checkRoomDeadlines(),
  );
  readonly #options: RoomControllerOptions;
  readonly #timers: Timers;
  readonly #social: SocialController;
  readonly social: SocialIntents;
  readonly #listeners = new Set<() => void>();
  /** Separate, so room-state subscribers are notified only of room-state changes. */
  readonly #diagnosticsListeners = new Set<() => void>();
  #state: RoomState = IDLE;
  #roomView: RoomPresentation = IDLE;
  #opening:
    | {
        readonly deadline: RoomDeadline;
        readonly target: RoomId | undefined;
        anchor: TimeSample | undefined;
      }
    | undefined;
  #leaveDeadline: RoomDeadline | undefined;
  #leaveNotice: 'left' | 'version' | 'policy_end' = 'left';
  #cancelOpeningOrLeave: Cancel | undefined;
  #lease: RoomDeadline | undefined;
  #cancelLease: Cancel | undefined;
  #setup: PeerSetup | undefined;
  #offerExhausted = false;
  #unsentHostAttempts = 0;
  #signaling: SignalingClient | undefined;
  /** Whether `#signaling` carries the membership, rather than resuming it. */
  #signalingReady = false;
  #reconnect: Reconnect | undefined;
  #membership: Membership | undefined;
  #peer: PeerSession | undefined;
  #pairPolicyFailed = false;
  #pairWasUsable = false;
  /** The latest negotiation the service holds for this guest membership, as known here. */
  #activeNegotiationId: NegotiationId | null = null;
  /**
   * Negotiations started since one was last established, the active one
   * included, as the service counts them; 1 while the active one is
   * established. Not a lifetime count: it restarts at every established
   * session.
   */
  #negotiationCount = 0;
  /**
   * The current peer session's establishment report, from the moment it
   * connected until the service acknowledges it. One at most, for the
   * current session only; never persisted.
   */
  #establishment: { readonly peer: PeerSession; acknowledged: boolean } | undefined;
  /** Recovery diagnostics for this membership. */
  #recovery: RecoveryDiagnostics = NO_RECOVERY;
  /** The negotiation this guest last asked to replace, so it asks only once. */
  #recoveryRequestedFor: NegotiationId | undefined;
  /** Whether a peer session has ended and its replacement has not yet connected. */
  #recovering = false;
  /** Whether something was disrupted since the room was last fully connected. */
  #disrupted = false;
  /** The host's pending unprompted recovery after its own session failed. */
  #cancelHostRecovery: Cancel | undefined;
  /**
   * The host's latest offering session and the negotiation that was active
   * before it, so that an offer that never left this browser does not
   * change which negotiation the service is believed to hold.
   */
  #offering: { readonly peer: PeerSession; readonly previous: NegotiationId | null } | undefined;
  /** The notice to show if the service closes the connection after an error. */
  #closingNotice: RoomNotice | undefined;

  readonly #icePolicy: IceTransportPolicy;
  readonly #rtcConfigSource: 'service' | 'none';
  /** The service's latest usable ICE configuration, in memory only. */
  #runtimeIce: RuntimeIceConfig | undefined;
  /** The connection with an unanswered RTC_CONFIG_REQUEST, if any. */
  #rtcConfigOutstanding: SignalingClient | undefined;
  /** Peer connection starts waiting for the service's ICE configuration. */
  #rtcConfigWaiter: (() => void) | undefined;
  /** What each peer session's configuration offered, for diagnostics. */
  readonly #peerTurn = new WeakMap<PeerSession, TurnAvailability>();

  #diagnostics: ConnectionDiagnostics;
  /** Advances on peer disposal/replacement, while any native read still owns its slot. */
  #diagnosticsGeneration = 0;
  #statsInFlight = false;
  #statsRefreshPending = false;
  #presentationGeneration = 0;
  #inviteGeneration = 0;
  #reportStartedAt: number | undefined;
  #lastFailure: PublicFailure | null = null;
  #lastMediaFailure: PublicFailure | null = null;
  #sendLimits = 0;
  #receiveDrops = 0;
  #aggregateFailures = 0;

  constructor(options: RoomControllerOptions) {
    this.#options = options;
    this.#timers = options.timers ?? browserTimers;
    this.#social = new SocialController(() => this.#time().monotonic, this.#timers);
    this.social = {
      sendChat: (text) =>
        this.#checkRoomDeadlines() ? this.#social.sendChat(text) : 'unavailable',
      sendReaction: (reaction) =>
        this.#checkRoomDeadlines() ? this.#social.sendReaction(reaction) : 'unavailable',
      subscribe: this.#social.subscribe,
      getSnapshot: () => {
        this.#checkRoomDeadlines();
        return this.#social.getSnapshot();
      },
    };
    const policy = options.iceTransportPolicy;
    this.#icePolicy = policy?.ok === true ? policy.policy : 'all';
    this.#rtcConfigSource = options.rtcConfigSource ?? 'none';
    this.#diagnostics = NO_DIAGNOSTICS(this.#icePolicy);
    this.localSync.subscribe(this.#observeMediaFailure);
    this.localSync.playback.subscribe(this.#observeMediaFailure);
  }

  getState = (): RoomState => this.#state;
  getRoomView = (): RoomPresentation => this.#roomView;

  getPresentationGeneration = (): number => this.#presentationGeneration;
  getInviteGeneration = (): number => this.#inviteGeneration;
  getSocialView = () => this.#social.peekSnapshot();

  /** Settles reaction expiry at publication without invoking room lifecycle actions. */
  settleSocialView = () => this.#social.getSnapshot();

  /** A read-only lease check for disclosure and observations, without lifecycle effects. */
  canPresentRoom = (): boolean =>
    this.#state.phase === 'in-room' && (this.#lease?.remaining(this.#time()) ?? 0) > 0;

  notePresentationFailure = (failure: PublicFailure): void => {
    if (this.#state.phase !== 'idle' || this.#state.notice === null) this.#lastFailure = failure;
  };

  #observeMediaFailure = (): void => {
    if (this.#state.phase !== 'in-room') return;
    const media = this.localSync.getState();
    const failure =
      this.localSync.playback.getState().error !== null
        ? 'PLAYBACK_ACTION'
        : media.local?.playback === 'error'
          ? 'MEDIA_ERROR'
          : mediaMatch(media) === 'mismatch'
            ? 'MEDIA_MISMATCH'
            : null;
    if (failure !== null && failure !== this.#lastMediaFailure) this.#lastFailure = failure;
    this.#lastMediaFailure = failure;
  };

  copyableInvite = (field: 'roomId' | 'inviteSecret'): string | undefined => {
    const state = this.#state;
    if (
      !this.canPresentRoom() ||
      state.phase !== 'in-room' ||
      state.role !== 'host' ||
      state.signaling !== 'connected' ||
      state.peer?.signaling === 'reconnecting'
    )
      return undefined;
    return state[field];
  };

  /** Revalidates leases and deadlines when execution returns from suspension. */
  resumeFromSuspension(): void {
    const now = this.#time();
    if (!this.#checkRoomDeadlines(now)) return;
    const client = this.#signaling;
    if (client !== undefined) this.#checkSignaling(client, now);
    if (this.#state.phase !== 'in-room' || !this.#checkSetup(now)) return;
    const peer = this.#peer;
    if (peer !== undefined && this.#checkPeer(peer, now)) peer.checkDisconnectDeadline(now);
    this.#social.getSnapshot();
  }

  #time(): TimeSample {
    const wall = this.#options.clock();
    return { monotonic: this.#options.monotonicClock?.() ?? wall, wall };
  }

  #checkRoomDeadlines(now = this.#time()): boolean {
    if (this.#lease !== undefined && this.#lease.remaining(now) <= 0) {
      this.#endRoom(this.#state.phase === 'leaving' ? this.#leaveNotice : 'room_expired');
      return false;
    }
    if (this.#opening !== undefined && this.#opening.deadline.remaining(now) <= 0) {
      this.#endRoom('connect_failed');
      return false;
    }
    if (this.#leaveDeadline !== undefined && this.#leaveDeadline.remaining(now) <= 0) {
      this.#endRoom(this.#leaveNotice);
      return false;
    }
    return true;
  }

  /** A retry deadline fences only the signaling client that owns the attempt. */
  #checkSignaling(client: SignalingClient, now = this.#time()): boolean {
    if (this.#signaling !== client || !this.#checkRoomDeadlines(now)) return false;
    const attempt = this.#reconnect?.attempt;
    if (attempt !== undefined && attempt.deadline.remaining(now) <= 0) {
      this.#attemptFailed();
      return false;
    }
    return this.#signaling === client;
  }

  /** Terminal peer callbacks need current membership and peer ownership. */
  #checkPeer(peer: PeerSession, now = this.#time()): boolean {
    return (
      this.#peer === peer &&
      this.#state.phase === 'in-room' &&
      this.#checkRoomDeadlines(now) &&
      this.#peer === peer
    );
  }

  #beginSetup(role: 'host' | 'guest'): void {
    if (this.#setup !== undefined) return;
    const now = this.#time();
    this.#setup = {
      deadline: new RoomDeadline(now, PEER_SETUP_MS),
      offerUntil: role === 'guest' ? new RoomDeadline(now, GUEST_OFFER_MS) : undefined,
      rtcUntil: undefined,
      cancel: undefined,
    };
    this.#armSetup();
  }

  #armSetup(): void {
    const setup = this.#setup;
    if (setup === undefined) return;
    const now = this.#time();
    const remaining = Math.min(
      setup.deadline.remaining(now),
      setup.offerUntil?.remaining(now) ?? Infinity,
      setup.rtcUntil?.remaining(now) ?? Infinity,
    );
    setup.cancel?.();
    const cancel = this.#timers.schedule(Math.max(0, remaining), () => {
      if (this.#setup !== setup || setup.cancel !== cancel) return;
      const currentTime = this.#time();
      if (
        this.#checkRoomDeadlines(currentTime) &&
        this.#checkSetup(currentTime) &&
        this.#setup === setup &&
        setup.cancel === cancel
      )
        this.#armSetup();
    });
    setup.cancel = cancel;
  }

  #clearSetup(): void {
    const setup = this.#setup;
    this.#setup = undefined;
    this.#rtcConfigWaiter = undefined;
    setup?.cancel?.();
  }

  #checkSetup(now: TimeSample): boolean {
    const setup = this.#setup;
    if (setup === undefined) return true;
    if (setup.offerUntil !== undefined && setup.offerUntil.remaining(now) <= 0) {
      this.#offerExhausted = true;
      this.#clearSetup();
      this.#setPeerExhausted();
      return false;
    }
    if (setup.deadline.remaining(now) <= 0) {
      this.#clearSetup();
      if (this.#peer !== undefined) this.#peer.setupExpired();
      else this.#renegotiate();
      return false;
    }
    if (setup.rtcUntil !== undefined && setup.rtcUntil.remaining(now) <= 0) {
      this.#flushRtcConfigWaiter();
    }
    return true;
  }

  #setPeerExhausted(): void {
    this.#clearSetup();
    const state = this.#state;
    if (state.phase !== 'in-room' || state.peer === null) return;
    this.#social.clearContent();
    this.#setRecovery({ ...this.#recovery, exhausted: true });
    this.#setInRoom({ ...state, peer: { ...state.peer, connection: 'failed' } });
  }

  #acceptOpening(
    message: Extract<ServerMessage, { type: 'ROOM_CREATED' | 'ROOM_JOINED' }>,
  ): boolean {
    const opening = this.#opening;
    if (
      opening === undefined ||
      (message.type === 'ROOM_JOINED' && opening.target !== message.payload.roomId) ||
      !this.#acceptLease(opening.anchor, message)
    ) {
      this.#endRoom('connect_failed');
      return false;
    }
    this.#clearActionDeadline();
    return true;
  }

  #acceptLease(
    anchor: TimeSample | undefined,
    message: Extract<ServerMessage, { type: 'ROOM_CREATED' | 'ROOM_JOINED' | 'SESSION_RESUMED' }>,
  ): boolean {
    const duration = message.payload.expiresAt - message.sentAt;
    if (
      anchor === undefined ||
      !Number.isSafeInteger(duration) ||
      duration <= 0 ||
      duration > ROOM_MAX_LEASE_MS
    )
      return false;
    const now = this.#time();
    const next = new RoomDeadline(anchor, duration);
    if (next.remaining(now) <= 0) return false;
    if (this.#lease === undefined) this.#lease = next;
    else this.#lease.clip(next);
    const lease = this.#lease;
    const remaining = lease.remaining(now);
    if (remaining <= 0) return false;
    this.#cancelLease?.();
    this.#cancelLease = this.#timers.schedule(Math.ceil(remaining), () => {
      if (this.#lease === lease) this.#checkRoomDeadlines();
    });
    return true;
  }

  #armLeave(): void {
    const deadline = this.#leaveDeadline;
    if (deadline === undefined || !this.#checkRoomDeadlines()) return;
    this.#cancelOpeningOrLeave = this.#timers.schedule(
      Math.ceil(deadline.remaining(this.#time())),
      () => {
        if (this.#leaveDeadline === deadline) this.#checkRoomDeadlines();
      },
    );
  }

  #clearActionDeadline(): void {
    this.#opening = undefined;
    this.#leaveDeadline = undefined;
    this.#cancelOpeningOrLeave?.();
    this.#cancelOpeningOrLeave = undefined;
  }

  /** The current peer connection's diagnostics; see `ConnectionDiagnostics`. */
  getDiagnostics = (): ConnectionDiagnostics => this.#diagnostics;

  subscribeDiagnostics = (listener: () => void): (() => void) => {
    this.#diagnosticsListeners.add(listener);
    return () => {
      this.#diagnosticsListeners.delete(listener);
    };
  };

  /**
   * Reads the current peer connection's states and statistics again. It is
   * observational only: it never restarts ICE, creates or closes a
   * connection, changes the ICE policy, or triggers recovery, and a failure
   * to read statistics only leaves the path `UNKNOWN`. Also run once each
   * time a peer connection becomes connected, including after recovery.
   */
  refreshDiagnostics(): void {
    const peer = this.#peer;
    if (peer === undefined || !this.canPresentRoom()) return;
    if (this.#statsInFlight) {
      this.#statsRefreshPending = true;
      return;
    }
    this.#statsInFlight = true;
    const generation = this.#diagnosticsGeneration;
    const previous = this.#diagnostics;
    this.#setDiagnostics({
      ...this.#observeDiagnostics(peer),
      status: 'collecting',
      // Same session, so the previous path still describes it until replaced.
      path: previous.path,
      collectedAt: previous.collectedAt,
    });
    void peer.getStats().then((report) => {
      if (
        generation === this.#diagnosticsGeneration &&
        this.#peer === peer &&
        this.canPresentRoom()
      ) {
        this.#setDiagnostics({
          ...this.#observeDiagnostics(peer),
          status: 'ready',
          path: classifySelectedPath(report),
          collectedAt: this.#options.clock(),
        });
      }
      this.#statsInFlight = false;
      if (this.#statsRefreshPending) {
        this.#statsRefreshPending = false;
        this.refreshDiagnostics();
      }
    });
  }

  diagnosticReport = (): string => {
    const active = this.canPresentRoom();
    const current = active ? this.#peer : undefined;
    const observation = this.#observeDiagnostics(current);
    const social = this.#social.peekSnapshot();
    return makeDiagnosticReport({
      state: this.#roomView,
      active,
      hasPeer: current !== undefined,
      observation,
      path:
        current === undefined || this.#diagnostics.collectedAt === null
          ? null
          : this.#diagnostics.path,
      negotiations: active ? this.#negotiationCount : 0,
      social:
        active && social.available
          ? 'usable'
          : active && social.interrupted
            ? 'interrupted'
            : 'off',
      sendLimits: active ? this.#sendLimits : 0,
      receiveDrops: active ? this.#receiveDrops : 0,
      aggregateFailures: active ? this.#aggregateFailures : 0,
      elapsed:
        active && this.#reportStartedAt !== undefined
          ? this.#time().monotonic - this.#reportStartedAt
          : undefined,
      lastFailure: this.#lastFailure,
    });
  };

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Creates a room; this participant becomes its host. */
  createRoom(): void {
    if (this.#state.phase !== 'idle' || !this.#configured()) return;
    this.#open({ type: 'ROOM_CREATE', payload: {} });
  }

  /** Joins a room as its guest. Malformed details are refused without any request. */
  joinRoom(roomId: string, inviteSecret: string): void {
    if (this.#state.phase !== 'idle' || !this.#configured()) return;
    if (roomId.length > 128 || inviteSecret.length > 128) {
      this.#setState({ phase: 'idle', notice: 'invalid_join_details' });
      return;
    }
    const id = roomId.trim();
    const secret = inviteSecret.trim();
    if (!isRoomId(id) || !isInviteSecret(secret)) {
      this.#setState({ phase: 'idle', notice: 'invalid_join_details' });
      return;
    }
    this.#open({ type: 'ROOM_JOIN', payload: { roomId: id, inviteSecret: secret } });
  }

  #open(body: Extract<ClientBody, { type: 'ROOM_CREATE' | 'ROOM_JOIN' }>): void {
    const opening = {
      deadline: new RoomDeadline(this.#time(), OPEN_LEAVE_MS),
      target: body.type === 'ROOM_JOIN' ? body.payload.roomId : undefined,
      anchor: undefined,
    };
    this.#opening = opening;
    this.#cancelOpeningOrLeave = this.#timers.schedule(OPEN_LEAVE_MS, () => {
      if (this.#opening === opening) this.#checkRoomDeadlines();
    });
    this.#setState({ phase: 'opening', intent: body.type === 'ROOM_JOIN' ? 'join' : 'create' });
    if (this.#opening === opening) void this.#request(body);
  }

  /**
   * Leaves the room, or abandons a pending create or join. While signaling
   * is reconnecting there is no connection to send the leave on, so the room
   * is left locally at once; the service ends the membership when its grace
   * period does.
   */
  leaveRoom(): void {
    if (!this.#checkRoomDeadlines()) return;
    const { phase } = this.#state;
    if (phase === 'opening') {
      // The request may already have been accepted; closing the connection
      // ends any membership it created.
      this.#endRoom('opening_cancelled');
      return;
    }
    if (phase !== 'in-room') return;
    this.#leaveMembership('left');
  }

  #leaveMembership(notice: 'left' | 'version' | 'policy_end'): void {
    this.#leaveNotice = notice;
    if (!this.#signalingReady) {
      this.#beginTerminalLeave();
      return;
    }
    this.#leaveDeadline = new RoomDeadline(this.#time(), OPEN_LEAVE_MS);
    this.#closePeer();
    this.#setLeaving();
    const sent = this.#signaling?.send({ type: 'ROOM_LEAVE', payload: {} }) === true;
    if (!sent) this.#endRoom(this.#leaveNotice);
    else this.#armLeave();
  }

  /**
   * Leave while signaling is reconnecting. The peer session closes now and
   * nothing renegotiates. The room's credentials stay in private memory
   * only while a short, finite schedule tries to reach the service, resume
   * the membership, and end it with `ROOM_LEAVE`, so the service frees the
   * slot, or closes the host's room and invalidates its invite, at once.
   * If the service cannot be reached in that time the room is left locally
   * and the credentials discarded, and the service ends the membership when
   * its reconnect grace or the room's lifetime does.
   */
  #beginTerminalLeave(): void {
    const reconnect = this.#reconnect;
    if (reconnect === undefined || this.#membership === undefined) {
      this.#endRoom(this.#leaveNotice);
      return;
    }
    this.#closePeer();
    this.#resetNegotiation();
    reconnect.purpose = 'leave';
    this.#leaveDeadline = new RoomDeadline(this.#time(), LEAVE_BUDGET_MS);
    reconnect.delays = LEAVE_RETRY_DELAYS_MS;
    this.#setLeaving();
    if (this.#signaling === undefined) {
      // Waiting between attempts: try at once instead.
      reconnect.cancelTimer?.();
      reconnect.cancelTimer = undefined;
      reconnect.next = 0;
      this.#scheduleAttempt();
    } else {
      // An attempt is in flight; it continues as the first leave attempt.
      reconnect.next = 1;
      this.#checkSignaling(this.#signaling);
    }
    this.#armLeave();
  }

  #setLeaving(): void {
    const notice = this.#leaveNotice;
    this.#setState(notice === 'left' ? { phase: 'leaving' } : { phase: 'leaving', notice });
  }

  /** Releases every resource and timer and returns to idle. The controller stays usable. */
  shutdown(): void {
    this.#clearActionDeadline();
    this.localSync.shutdown();
    this.#closePeer();
    this.#cancelReconnect();
    this.#closeSignaling();
    this.#forgetMembership();
    this.#setState(IDLE);
  }

  #configured(): boolean {
    const notice: RoomNotice | undefined = !this.#options.signalingUrl.ok
      ? 'insecure_origin'
      : !this.#options.iceServers.ok || this.#options.iceTransportPolicy?.ok === false
        ? 'invalid_ice_config'
        : undefined;
    if (notice === undefined) return true;
    this.#setState({ phase: 'idle', notice });
    return false;
  }

  /** A new signaling client whose callbacks act only while it is current. */
  #newSignalingClient(): SignalingClient | undefined {
    const { signalingUrl } = this.#options;
    if (!signalingUrl.ok) return undefined;
    const client: SignalingClient = new SignalingClient({
      url: signalingUrl.url,
      createWebSocket: this.#options.createWebSocket,
      clock: this.#options.clock,
      onMessage: (message) => {
        this.#receive(client, message);
      },
      onClose: (reason) => {
        if (this.#checkSignaling(client)) this.#signalingClosed(reason);
      },
    });
    return client;
  }

  /** Opens signaling if needed, then sends a create or join request. */
  async #request(body: ClientBody): Promise<void> {
    const opening = this.#opening;
    let client = this.#signaling;
    if (client === undefined) {
      client = this.#newSignalingClient();
      if (client === undefined) return;
      this.#signaling = client;
      this.#signalingReady = true;
      this.#closingNotice = undefined;
    }
    try {
      await client.open();
    } catch {
      if (this.#signaling === client) {
        if (this.#opening === opening) this.#endRoom('connect_failed');
      }
      return;
    }
    // The user may have abandoned the request while the connection opened.
    if (
      opening === undefined ||
      this.#opening !== opening ||
      !this.#checkSignaling(client) ||
      this.#opening !== opening
    )
      return;
    opening.anchor = this.#time();
    if (!client.send(body)) {
      this.#endRoom('connect_failed');
    }
  }

  #receive(client: SignalingClient, message: ServerMessage): void {
    const now = this.#time();
    if (!this.#checkSignaling(client, now)) return;
    const setupEligible = this.#checkSetup(now);
    if (this.#signaling !== client) return;
    if (
      !setupEligible &&
      [
        'RTC_CONFIG',
        'RTC_OFFER',
        'RTC_RECOVER',
        'RTC_RECOVERY_REQUEST',
        'RTC_ANSWER',
        'ICE_CANDIDATE',
        'ICE_COMPLETE',
      ].includes(message.type)
    )
      return;
    // A connection that is resuming the membership has not been told
    // anything about the room yet, and acts on nothing else.
    if (!this.#signalingReady) {
      this.#receiveWhileResuming(message);
      return;
    }
    const state = this.#state;
    switch (message.type) {
      case 'ROOM_CREATED':
        if (state.phase === 'opening' && state.intent === 'create') {
          if (!this.#acceptOpening(message)) return;
          const { roomId, sessionId, inviteSecret, resumeSecret, participantId } = message.payload;
          this.#beginMembership({ role: 'host', roomId, sessionId, participantId, resumeSecret });
          this.#setState({
            phase: 'in-room',
            role: 'host',
            roomId,
            inviteSecret,
            participantId,
            signaling: 'connected',
            peer: null,
            notice: null,
          });
          this.#requestRtcConfig();
        }
        return;
      case 'ROOM_JOINED':
        if (state.phase === 'opening' && state.intent === 'join') {
          if (!this.#acceptOpening(message)) return;
          const { roomId, sessionId, resumeSecret, participantId, peer } = message.payload;
          this.#beginMembership({ role: 'guest', roomId, sessionId, participantId, resumeSecret });
          // The guest waits for the host's offer; no connection exists yet.
          this.#setState({
            phase: 'in-room',
            role: 'guest',
            roomId,
            participantId,
            signaling: 'connected',
            peer: {
              participantId: peer.participantId,
              signaling: 'connected',
              connection: 'negotiating',
              failure: null,
            },
            notice: null,
          });
          this.#requestRtcConfig();
          this.#renegotiate();
        }
        return;
      case 'ROOM_PARTICIPANT_JOINED':
        if (state.phase === 'in-room' && state.role === 'host' && state.peer === null) {
          this.#resetNegotiation();
          this.#setInRoom({
            ...state,
            peer: {
              participantId: message.payload.participant.participantId,
              signaling: 'connected',
              connection: 'negotiating',
              failure: null,
            },
            notice: null,
          });
          this.#renegotiate();
        }
        return;
      case 'ROOM_PARTICIPANT_LEFT':
        if (
          state.phase === 'in-room' &&
          state.role === 'host' &&
          state.peer?.participantId === message.payload.participantId
        ) {
          this.#closePeer();
          this.#resetNegotiation();
          this.#disrupted = false;
          this.#setState({ ...state, peer: null, notice: LEFT_NOTICES[message.payload.reason] });
        }
        return;
      case 'ROOM_PARTICIPANT_CONNECTION':
        if (
          state.phase === 'in-room' &&
          state.peer?.participantId === message.payload.participantId
        ) {
          const { participantId, signaling, ...negotiation } = message.payload;
          this.#reconcile({ participantId, signaling }, negotiation);
        }
        return;
      case 'ROOM_LEFT':
        if (state.phase === 'leaving') this.#leaveConfirmed();
        return;
      case 'ROOM_CLOSED':
        // The connection stays open for a later room.
        if (state.phase === 'in-room') this.#endRoom(CLOSED_NOTICES[message.payload.reason], true);
        else if (state.phase === 'leaving') this.#leaveConfirmed();
        return;
      case 'ERROR':
        this.#error(message.payload.code, message.payload.recoverable);
        return;
      case 'RTC_CONFIG':
        // Only the answer to this membership's own request on this connection.
        if (state.phase === 'in-room' && this.#rtcConfigOutstanding === this.#signaling) {
          this.#rtcConfigReceived(message);
        }
        return;
      case 'RTC_OFFER':
        if (
          state.phase === 'in-room' &&
          state.role === 'guest' &&
          this.#peer === undefined &&
          !this.#offerExhausted &&
          this.#activeNegotiationId === null
        ) {
          this.#acceptHostOffer(message.payload.negotiationId, message.payload.sdp);
        }
        return;
      case 'RTC_RECOVER':
        // Only a recovery of the negotiation this guest knows to be active.
        if (
          state.phase === 'in-room' &&
          state.role === 'guest' &&
          !this.#offerExhausted &&
          message.payload.previousNegotiationId === this.#activeNegotiationId
        ) {
          if (this.#peer !== undefined) this.#closePeer();
          this.#recovering = true;
          this.#acceptHostOffer(message.payload.negotiationId, message.payload.sdp);
        }
        return;
      case 'RTC_RECOVERY_REQUEST':
        // The guest's transport failed: replace the negotiation it names, if current.
        if (
          state.phase === 'in-room' &&
          state.role === 'host' &&
          message.payload.negotiationId === this.#activeNegotiationId
        ) {
          this.#closePeer();
          this.#recovering = true;
          this.#renegotiate();
        }
        return;
      case 'RTC_ANSWER': {
        const peer = this.#currentPeer(message.payload.negotiationId);
        if (peer !== undefined && state.phase === 'in-room' && state.role === 'host') {
          void peer.acceptAnswer(message.payload.sdp);
        }
        return;
      }
      case 'ICE_CANDIDATE':
        this.#currentPeer(message.payload.negotiationId)?.addRemoteCandidate(
          message.payload.candidate,
        );
        return;
      case 'ICE_COMPLETE':
        this.#currentPeer(message.payload.negotiationId)?.remoteCandidatesComplete();
        return;
      case 'RTC_ESTABLISHED_ACK': {
        // Only the acknowledgement of the current session's own report; one
        // for an earlier negotiation, or a repeat, changes nothing.
        const establishment = this.#establishment;
        if (
          establishment !== undefined &&
          establishment.peer === this.#peer &&
          establishment.peer.negotiationId === message.payload.negotiationId
        ) {
          establishment.acknowledged = true;
        }
        return;
      }
      case 'SESSION_RESUME_CHALLENGE':
      case 'SESSION_RESUMED':
        // Only meaningful on a resuming connection.
        return;
    }
  }

  /**
   * The service answers a request in order, so a recoverable error while a
   * create or join is pending is that request's answer. In a room, or while
   * leaving, a recoverable error can only be the refusal of a negotiation
   * message the service considered stale, for example a candidate sent just
   * before the peer's connection was lost; it is not a failure of the current
   * session and is ignored. A non-recoverable error is followed by the
   * service closing the connection, and that ends the room.
   */
  #error(code: ErrorCode, recoverable: boolean): void {
    const notice =
      this.#state.phase === 'opening' &&
      this.#state.intent === 'join' &&
      code !== 'RATE_LIMITED' &&
      code !== 'UNSUPPORTED_PROTOCOL'
        ? 'room_unavailable'
        : errorNotice(code);
    if (!recoverable) this.#closingNotice = notice;
    else if (this.#state.phase === 'opening') {
      this.#clearActionDeadline();
      this.#setState({ phase: 'idle', notice });
    }
    // A terminal leave sent nothing but ROOM_LEAVE on this connection, so a
    // refusal means the membership is already gone.
    else if (this.#reconnect?.purpose === 'leave') this.#endRoom(this.#leaveNotice);
  }

  /** The service confirmed the leave, or closed the room first. */
  #leaveConfirmed(): void {
    this.#endRoom(
      this.#leaveNotice,
      this.#leaveNotice === 'left' && this.#reconnect?.purpose !== 'leave',
    );
  }

  #signalingClosed(reason: SignalingCloseReason): void {
    if (reason === 'unsupported_protocol') {
      this.#endRoom('version');
      return;
    }
    // An unanswered configuration request is lost with its connection.
    this.#dropRtcConfigWait();
    if (this.#reconnect?.purpose === 'leave') {
      // A terminal-leave connection ended: before or after the resume, and
      // possibly before ROOM_LEAVE took effect. Try again within the
      // schedule; a later attempt finds the membership held again, or gone.
      this.#signaling = undefined;
      this.#signalingReady = false;
      if (reason === 'closed') this.#attemptFailed();
      else this.#endRoom(this.#leaveNotice);
      return;
    }
    const state = this.#state;
    // An ordinary loss of the connection carrying a room is resumable. A
    // protocol error, or a close after a non-recoverable error (a policy
    // closure by the service), is not: the service has ended the membership.
    if (
      state.phase === 'in-room' &&
      reason === 'closed' &&
      this.#closingNotice === undefined &&
      this.#membership !== undefined
    ) {
      this.#signaling = undefined;
      if (this.#signalingReady) this.#startReconnect(state);
      else this.#attemptFailed();
      return;
    }
    const wasIdle = state.phase === 'idle';
    const notice =
      reason === 'protocol_error'
        ? 'protocol_error'
        : (this.#closingNotice ??
          (state.phase === 'opening' ? 'connect_failed' : 'signaling_lost'));
    this.#signaling = undefined;
    this.#clearActionDeadline();
    this.#cancelReconnect();
    this.#closePeer();
    this.#forgetMembership();
    // An idle connection closes quietly.
    if (!wasIdle) {
      this.#setState({
        phase: 'idle',
        notice: state.phase === 'leaving' ? this.#leaveNotice : notice,
      });
    }
  }

  /**
   * Signaling was lost while in a room. A connected peer session is kept;
   * an unfinished negotiation is abandoned, because its remaining messages
   * cannot be delivered and are never replayed. The first resume attempt is
   * immediate.
   */
  #startReconnect(state: InRoomState): void {
    this.#signalingReady = false;
    this.#abandonUnfinishedPeer();
    this.#setInRoom({ ...this.#withPeerProgress(state), signaling: 'reconnecting' });
    this.#reconnect = {
      purpose: 'resume',
      delays: RECONNECT_DELAYS_MS,
      next: 0,
      cancelTimer: undefined,
      attempt: undefined,
    };
    this.#scheduleAttempt();
  }

  /** Schedules the next attempt, or ends the room once the schedule is spent. */
  #scheduleAttempt(): void {
    const reconnect = this.#reconnect;
    if (reconnect === undefined || !this.#checkRoomDeadlines()) return;
    const delay = reconnect.delays[reconnect.next];
    if (delay === undefined) {
      // A leave that could not reach the service is still a leave.
      this.#endRoom(reconnect.purpose === 'leave' ? this.#leaveNotice : 'session_unrecoverable');
      return;
    }
    reconnect.next += 1;
    const cancel = this.#timers.schedule(delay, () => {
      if (this.#reconnect === reconnect && reconnect.cancelTimer === cancel)
        this.#runAttempt(reconnect);
    });
    reconnect.cancelTimer = cancel;
  }

  /** One attempt: a fresh connection, then BEGIN → CHALLENGE → PROVE → RESUMED. */
  #runAttempt(reconnect: Reconnect): void {
    if (!this.#checkRoomDeadlines()) return;
    const membership = this.#membership;
    const client = this.#newSignalingClient();
    if (membership === undefined || client === undefined) return;
    this.#signaling = client;
    this.#closingNotice = undefined;
    const attempt = {
      deadline: new RoomDeadline(this.#time(), RESUME_ATTEMPT_TIMEOUT_MS),
      proofStarted: false,
      anchor: undefined,
    };
    reconnect.attempt = attempt;
    reconnect.cancelTimer = this.#timers.schedule(RESUME_ATTEMPT_TIMEOUT_MS, () => {
      if (
        this.#signaling === client &&
        this.#reconnect?.attempt === attempt &&
        this.#checkRoomDeadlines()
      )
        this.#attemptFailed();
    });
    client.open().then(
      () => {
        if (!this.#checkSignaling(client) || this.#reconnect?.attempt !== attempt) return;
        const sent = client.send({
          type: 'SESSION_RESUME_BEGIN',
          payload: { sessionId: membership.sessionId, participantId: membership.participantId },
        });
        if (!sent) this.#attemptFailed();
      },
      () => {
        if (this.#checkSignaling(client) && this.#reconnect?.attempt === attempt)
          this.#attemptFailed();
      },
    );
  }

  /** Abandons the current attempt's connection and schedules the next attempt. */
  #attemptFailed(): void {
    const reconnect = this.#reconnect;
    if (reconnect === undefined) return;
    reconnect.cancelTimer?.();
    reconnect.cancelTimer = undefined;
    reconnect.attempt = undefined;
    // Not a normal close: the service may have accepted the proof just now,
    // and must hold the membership rather than end it.
    this.#closeSignaling(ABANDONED_CLOSURE_CODE);
    this.#scheduleAttempt();
  }

  #receiveWhileResuming(message: ServerMessage): void {
    const membership = this.#membership;
    const client = this.#signaling;
    const reconnect = this.#reconnect;
    const attempt = reconnect?.attempt;
    if (
      membership === undefined ||
      client === undefined ||
      reconnect === undefined ||
      attempt === undefined
    )
      return;
    switch (message.type) {
      case 'SESSION_RESUME_CHALLENGE': {
        if (attempt.proofStarted) return;
        attempt.proofStarted = true;
        const { challenge } = message.payload;
        void this.#options
          .proveResume(
            membership.resumeSecret,
            membership.sessionId,
            membership.participantId,
            challenge,
          )
          .then((proof) => {
            const now = this.#time();
            if (!this.#checkSignaling(client, now) || this.#reconnect?.attempt !== attempt) return;
            attempt.anchor = now;
            const sent =
              proof !== undefined &&
              client.send({ type: 'SESSION_RESUME_PROVE', payload: { challenge, proof } });
            if (!sent) this.#attemptFailed();
          });
        return;
      }
      case 'SESSION_RESUMED':
        if (
          message.payload.sessionId !== membership.sessionId ||
          message.payload.participantId !== membership.participantId ||
          message.payload.roomId !== membership.roomId ||
          message.payload.role !== membership.role ||
          !this.#acceptLease(attempt.anchor, message)
        ) {
          this.#endRoom(
            reconnect.purpose === 'leave' ? this.#leaveNotice : 'session_unrecoverable',
          );
          return;
        }
        if (reconnect.purpose === 'leave') this.#resumedToLeave(membership, message.payload);
        else this.#resumed(membership, message.payload);
        return;
      case 'ERROR':
        // For a leave, an unavailable membership is already what the user
        // wants. Otherwise, or for any other refusal, this attempt is over.
        if (reconnect.purpose === 'leave' && message.payload.code === 'SESSION_UNAVAILABLE') {
          this.#endRoom(this.#leaveNotice);
        } else {
          this.#attemptFailed();
        }
        return;
      default:
        // Nothing else is expected before the snapshot.
        this.#attemptFailed();
    }
  }

  /**
   * The membership is back on this connection, for the leave only: nothing
   * is reconciled or renegotiated, and the room view is not restored.
   * `ROOM_LEAVE` goes out at once. The attempt's timeout keeps running as
   * the bound on `ROOM_LEFT`; if the connection fails first, the next
   * attempt finds the membership held again or already gone.
   */
  #resumedToLeave(membership: Membership, snapshot: SessionResumedMessage['payload']): void {
    if (
      snapshot.sessionId !== membership.sessionId ||
      snapshot.participantId !== membership.participantId ||
      snapshot.roomId !== membership.roomId ||
      snapshot.role !== membership.role
    ) {
      this.#endRoom(this.#leaveNotice);
      return;
    }
    this.#signalingReady = true;
    if (this.#signaling?.send({ type: 'ROOM_LEAVE', payload: {} }) !== true) {
      this.#signalingReady = false;
      this.#attemptFailed();
    }
  }

  /**
   * The membership is back on this connection. The snapshot must describe
   * exactly this membership; then the controller reconciles with it before
   * sending anything else.
   */
  #resumed(membership: Membership, snapshot: SessionResumedMessage['payload']): void {
    const state = this.#state;
    if (
      state.phase !== 'in-room' ||
      snapshot.sessionId !== membership.sessionId ||
      snapshot.roomId !== membership.roomId ||
      snapshot.participantId !== membership.participantId ||
      snapshot.role !== membership.role
    ) {
      this.#endRoom('session_unrecoverable');
      return;
    }
    this.#cancelReconnect();
    this.#signalingReady = true;
    const { peer, activeNegotiationId, negotiationCount } = snapshot;
    this.#reconcile(
      peer === null ? null : { participantId: peer.participantId, signaling: peer.signaling },
      { activeNegotiationId, negotiationCount },
      'connected',
    );
    // A report the service may never have received, if the session it
    // describes survived the outage.
    this.#reportEstablished();
  }

  /**
   * Converges on the service's authoritative state: the peer, its signaling
   * presence, and the negotiation. A local peer session survives only if it
   * is connected and belongs to the active negotiation; anything else is
   * closed, and a fresh negotiation is started or awaited once both
   * participants' signaling is connected. Nothing queued is replayed.
   */
  #reconcile(
    peer: { participantId: ParticipantId; signaling: ParticipantSignalingState } | null,
    negotiation: NegotiationSnapshot,
    ownSignaling?: SignalingView,
  ): void {
    const previous = this.#state;
    if (previous.phase !== 'in-room') return;
    if (
      ownSignaling === undefined &&
      peer !== null &&
      previous.peer?.participantId === peer.participantId &&
      previous.peer.signaling === (peer.signaling === 'CONNECTED' ? 'connected' : 'reconnecting') &&
      (this.#activeNegotiationId === negotiation.activeNegotiationId ||
        this.#offering?.previous === negotiation.activeNegotiationId)
    )
      return;
    // Applied in the same state change as the reconciliation.
    const state: InRoomState = { ...previous, signaling: ownSignaling ?? previous.signaling };
    this.#activeNegotiationId = negotiation.activeNegotiationId;
    this.#negotiationCount = negotiation.negotiationCount;
    // A recovery request sent before this point may not have been relayed;
    // the service accepts at most one per negotiation, so asking again is bounded.
    this.#recoveryRequestedFor = undefined;

    if (peer === null) {
      // Only a host can be alone: its guest left while it was away.
      if (state.role !== 'host') {
        this.#endRoom('session_unrecoverable');
        return;
      }
      this.#closePeer();
      this.#resetNegotiation();
      this.#disrupted = false;
      this.#setState({
        ...state,
        peer: null,
        notice: state.peer === null ? state.notice : 'guest_gone',
      });
      return;
    }

    let current = state.peer;
    if (current?.participantId !== peer.participantId) {
      // A guest's host never changes. A host may find a different guest,
      // who joined while it was away; the earlier guest's session is gone.
      if (state.role !== 'host') {
        this.#endRoom('session_unrecoverable');
        return;
      }
      this.#closePeer();
      this.#unsentHostAttempts = 0;
      this.#recovering = false;
      this.#recoveryRequestedFor = undefined;
      this.#setRecovery(NO_RECOVERY);
      current = {
        participantId: peer.participantId,
        signaling: 'connected',
        connection: 'negotiating',
        failure: null,
      };
    }

    const local = this.#peer;
    const keep =
      local !== undefined &&
      local.state === 'connected' &&
      local.negotiationId === negotiation.activeNegotiationId;
    if (keep) {
      // The kept session is established; the other participant's report,
      // if still missing, follows its own resume, which restarts the count.
      this.#negotiationCount = 1;
    } else if (local !== undefined) {
      this.#closePeer();
      this.#recovering = true;
    }
    const signaling: SignalingView = peer.signaling === 'CONNECTED' ? 'connected' : 'reconnecting';
    const view: PeerView = {
      ...current,
      signaling,
      connection: keep ? 'connected' : this.#idleConnectionView(),
    };
    this.#setInRoom(state.role === 'host' ? { ...state, peer: view } : { ...state, peer: view });
    if (!keep && signaling === 'connected') this.#renegotiate();
  }

  /**
   * With no live peer session and both participants' signaling connected,
   * starts the next negotiation: the host offers, the first time, or sends a
   * recovery offer replacing the active one; the guest waits for the first
   * offer or asks once for a recovery offer. Stops at the bound.
   */
  #renegotiate(): void {
    const now = this.#time();
    if (!this.#checkRoomDeadlines(now) || !this.#checkSetup(now)) return;
    this.#cancelHostRecovery?.();
    this.#cancelHostRecovery = undefined;
    const state = this.#state;
    if (
      state.phase !== 'in-room' ||
      state.peer === null ||
      this.#peer !== undefined ||
      !this.#signalingReady ||
      state.peer.signaling !== 'connected'
    ) {
      return;
    }
    // The service would refuse another negotiation without establishment.
    if (
      this.#offerExhausted ||
      this.#unsentHostAttempts >= MAX_NEGOTIATIONS_WITHOUT_ESTABLISHMENT ||
      this.#negotiationCount >= MAX_NEGOTIATIONS_WITHOUT_ESTABLISHMENT
    ) {
      this.#setPeerExhausted();
      return;
    }
    this.#beginSetup(state.role);
    const active = this.#activeNegotiationId;
    if (state.role === 'host') {
      this.#startHostNegotiation(active ?? undefined);
      return;
    }
    if (active === null || this.#recoveryRequestedFor === active) return;
    if (
      this.#signaling?.send({
        type: 'RTC_RECOVERY_REQUEST',
        payload: { negotiationId: active },
      }) === true
    ) {
      this.#recoveryRequestedFor = active;
    }
  }

  /** Host: a fresh negotiation, replacing `previous` if given. */
  #startHostNegotiation(previous: NegotiationId | undefined): void {
    const state = this.#state;
    const membership = this.#membership;
    if (
      state.phase !== 'in-room' ||
      state.role !== 'host' ||
      state.peer === null ||
      membership === undefined
    ) {
      return;
    }
    const negotiationId = this.#options.createNegotiationId();
    const before = this.#activeNegotiationId;
    this.#activeNegotiationId = negotiationId;
    const peer = this.#createPeer('host', negotiationId, state.peer.participantId, previous);
    this.#offering = { peer, previous: before };
    this.#setInRoom({
      ...state,
      peer: { ...state.peer, connection: this.#recovering ? 'recovering' : 'negotiating' },
    });
    this.#withRtcConfig(() => {
      if (this.#peer === peer) void peer.start();
    });
  }

  /** Guest: a fresh session for the host's first or recovery offer. */
  #acceptHostOffer(negotiationId: NegotiationId, sdp: string): void {
    const state = this.#state;
    if (state.phase !== 'in-room' || state.role !== 'guest') return;
    this.#beginSetup('guest');
    if (this.#setup !== undefined) {
      this.#setup.offerUntil = undefined;
      this.#armSetup();
    }
    this.#activeNegotiationId = negotiationId;
    // The service relayed this offer, so it is within the service's bound.
    this.#negotiationCount = Math.min(
      this.#negotiationCount + 1,
      MAX_NEGOTIATIONS_WITHOUT_ESTABLISHMENT,
    );
    this.#recoveryRequestedFor = undefined;
    const peer = this.#createPeer('guest', negotiationId, state.peer.participantId, undefined);
    this.#setInRoom({
      ...state,
      peer: { ...state.peer, connection: this.#recovering ? 'recovering' : 'negotiating' },
    });
    // The session exists already, so the host's trickled candidates are held
    // in its bounded queue while the configuration is awaited.
    this.#withRtcConfig(() => {
      if (this.#peer === peer) void peer.acceptOffer(sdp);
    });
  }

  #createPeer(
    role: 'host' | 'guest',
    negotiationId: NegotiationId,
    remoteParticipantId: ParticipantId,
    previousNegotiationId: NegotiationId | undefined,
  ): PeerSession {
    const membership = this.#membership;
    if (membership === undefined) throw new Error('No membership for a peer session.');
    const peer: PeerSession = new PeerSession({
      role,
      sessionId: membership.sessionId,
      negotiationId,
      ...(previousNegotiationId === undefined ? {} : { previousNegotiationId }),
      localParticipantId: membership.participantId,
      remoteParticipantId,
      configuration: () => this.#peerConfiguration(peer),
      createPeerConnection: this.#options.createPeerConnection,
      clock: this.#options.clock,
      timers: this.#timers,
      // Signaling carries a session's messages only while it carries the
      // membership; nothing is queued for later.
      signal: (body) => {
        if (!this.#checkPeer(peer) || !this.#signalingReady || this.#signaling?.send(body) !== true)
          return false;
        if (body.type === 'RTC_OFFER' || body.type === 'RTC_RECOVER') {
          this.#offering = undefined;
          this.#unsentHostAttempts = 0;
          this.#negotiationCount += 1;
        }
        return true;
      },
      mayAct: () => {
        const now = this.#time();
        return this.#checkPeer(peer, now) && this.#checkSetup(now) && this.#peer === peer;
      },
      time: () => this.#time(),
      onApplicationMessage: (body) => {
        if (this.#checkPeer(peer)) this.localSync.receive(body);
      },
      onSocialMessage: (body) => {
        if (this.#checkPeer(peer)) this.#social.receive(body);
      },
      onSocialQuotaDrop: (type) => {
        if (!this.#checkPeer(peer)) return;
        this.#receiveDrops = Math.min(9999, this.#receiveDrops + 1);
        this.#social.quotaDropped(type);
      },
      onStateChange: (peerState, failure, cause) => {
        if (this.#checkPeer(peer)) this.#peerStateChanged(peerState, failure, cause);
      },
      onDisconnectRecovered: () => {
        if (!this.#checkPeer(peer)) return;
        this.#social.interrupt(false);
        const state = this.#state;
        if (
          state.phase === 'in-room' &&
          state.peer !== null &&
          state.peer.connection === 'interrupted'
        ) {
          this.#setInRoom({
            ...state,
            peer: { ...state.peer, connection: 'connected', restoration: 'in_place' },
          });
        }
        this.#setRecovery({
          ...this.#recovery,
          transientRecovered: Math.min(9999, this.#recovery.transientRecovered + 1),
        });
      },
      onDisconnectInterrupted: () => {
        if (!this.#checkPeer(peer)) return;
        this.#social.interrupt(true);
        const state = this.#state;
        if (state.phase === 'in-room' && state.peer?.connection === 'connected') {
          this.#setInRoom({
            ...state,
            peer: { ...state.peer, connection: 'interrupted', restoration: null },
          });
        }
      },
    });
    this.#peer = peer;
    this.#resetDiagnostics();
    return peer;
  }

  /**
   * The configuration for one peer connection, built when it is created:
   * the build-time STUN servers, plus the service's ICE servers if a usable
   * configuration is held, and the ICE transport policy if it is `relay`.
   */
  #peerConfiguration(peer: PeerSession): RTCConfiguration {
    const { iceServers } = this.#options;
    const runtime = this.#usableRuntimeIce(0);
    const turn: TurnAvailability =
      this.#rtcConfigSource === 'none'
        ? 'not_requested'
        : runtime === undefined
          ? 'unavailable'
          : runtime.turn
            ? 'offered'
            : 'not_configured';
    this.#peerTurn.set(peer, turn);
    return {
      iceServers: [...(iceServers.ok ? iceServers.iceServers : []), ...(runtime?.iceServers ?? [])],
      ...(this.#icePolicy === 'relay' ? { iceTransportPolicy: 'relay' } : {}),
    };
  }

  /** The held configuration, if it stays usable for more than `marginMs`. */
  #usableRuntimeIce(marginMs: number): RuntimeIceConfig | undefined {
    const config = this.#runtimeIce;
    return config !== undefined && config.expiresAt - this.#options.clock() > marginMs
      ? config
      : undefined;
  }

  /**
   * Runs `start` once ICE servers are settled: at once without a service
   * configuration or with a usable one; otherwise after the service answers
   * a fresh request, or after RTC_CONFIG_WAIT_MS without TURN.
   */
  #withRtcConfig(start: () => void): void {
    if (
      this.#rtcConfigSource === 'none' ||
      this.#usableRuntimeIce(RTC_CONFIG_REFRESH_MARGIN_MS) !== undefined
    ) {
      start();
      return;
    }
    const setup = this.#setup;
    if (setup === undefined) return;
    this.#rtcConfigWaiter = start;
    setup.rtcUntil = new RoomDeadline(this.#time(), RTC_CONFIG_WAIT_MS);
    this.#requestRtcConfig();
    this.#armSetup();
  }

  /** Asks for this membership's ICE configuration, once per unanswered request. */
  #requestRtcConfig(): void {
    const client = this.#signaling;
    if (
      this.#rtcConfigSource !== 'service' ||
      client === undefined ||
      !this.#signalingReady ||
      this.#rtcConfigOutstanding === client
    ) {
      return;
    }
    if (client.send({ type: 'RTC_CONFIG_REQUEST', payload: {} })) {
      this.#rtcConfigOutstanding = client;
    }
  }

  #rtcConfigReceived(message: RtcConfigMessage): void {
    this.#rtcConfigOutstanding = undefined;
    // An unusable answer does not replace a configuration that is still usable.
    const accepted = acceptRtcConfig(message, this.#options.clock());
    if (accepted !== undefined) this.#runtimeIce = accepted;
    this.#flushRtcConfigWaiter();
  }

  #flushRtcConfigWaiter(): void {
    const start = this.#rtcConfigWaiter;
    this.#rtcConfigWaiter = undefined;
    if (this.#setup !== undefined) this.#setup.rtcUntil = undefined;
    this.#armSetup();
    start?.();
  }

  /** Forgets any unanswered request and pending start; their sessions are gone. */
  #dropRtcConfigWait(): void {
    this.#rtcConfigOutstanding = undefined;
    this.#rtcConfigWaiter = undefined;
    if (this.#setup !== undefined) {
      this.#setup.rtcUntil = undefined;
      this.#armSetup();
    }
  }

  /** Browser-reported states and counts of a session, without statistics. */
  #observeDiagnostics(
    peer: PeerSession | undefined,
  ): Omit<ConnectionDiagnostics, 'status' | 'path' | 'collectedAt'> {
    const observed = peer?.observe();
    return {
      peerConnection: observed?.connectionState ?? null,
      iceConnection: observed?.iceConnectionState ?? null,
      dataChannel: observed?.channelState ?? null,
      negotiation:
        peer === undefined
          ? null
          : { count: this.#negotiationCount, max: MAX_NEGOTIATIONS_WITHOUT_ESTABLISHMENT },
      turn: peer === undefined ? null : (this.#peerTurn.get(peer) ?? null),
      icePolicy: this.#icePolicy,
      recovery: this.#recovery,
    };
  }

  /** Records recovery diagnostics and shows them at once. */
  #setRecovery(recovery: RecoveryDiagnostics): void {
    this.#recovery = recovery;
    this.#setDiagnostics({ ...this.#diagnostics, recovery });
  }

  /**
   * Reports the current peer session established, if it still is the
   * session of the active negotiation and the report is unacknowledged. It
   * goes out when the session connects and again after each resume; while
   * signaling is down it waits, and the working session is untouched. The
   * service treats a repeat as already recorded.
   */
  #reportEstablished(): void {
    const establishment = this.#establishment;
    if (establishment === undefined || establishment.acknowledged) return;
    const { peer } = establishment;
    if (
      this.#peer !== peer ||
      peer.state !== 'connected' ||
      peer.negotiationId !== this.#activeNegotiationId
    ) {
      this.#establishment = undefined;
      return;
    }
    if (!this.#signalingReady) return;
    this.#signaling?.send({
      type: 'RTC_ESTABLISHED',
      payload: { negotiationId: peer.negotiationId },
    });
  }

  /**
   * Discards the snapshot when the peer session it described is replaced or
   * closed, so diagnostics never show an earlier connection's path; any
   * statistics still being read for it are dropped when they arrive.
   */
  #resetDiagnostics(): void {
    this.#diagnosticsGeneration += 1;
    this.#statsRefreshPending = false;
    this.#presentationGeneration += 1;
    this.#inviteGeneration += 1;
    this.#setDiagnostics({
      ...this.#observeDiagnostics(this.#peer),
      status: 'none',
      path: NO_DIAGNOSTICS(this.#icePolicy).path,
      collectedAt: null,
    });
  }

  #setDiagnostics(diagnostics: ConnectionDiagnostics): void {
    // Every field is a state, token, or number, so this compares them all.
    if (JSON.stringify(diagnostics) === JSON.stringify(this.#diagnostics)) return;
    this.#diagnostics = diagnostics;
    for (const listener of [...this.#diagnosticsListeners]) listener();
  }

  #currentPeer(negotiationId: NegotiationId): PeerSession | undefined {
    const peer = this.#peer;
    return peer?.negotiationId === negotiationId ? peer : undefined;
  }

  #peerStateChanged(
    peerState: PeerSessionState,
    failure: PeerFailure | undefined,
    cause: ConnectionLossCause | undefined,
  ): void {
    const state = this.#state;
    if (state.phase !== 'in-room' || state.peer === null || peerState === 'closed') return;
    if (peerState === 'failed') {
      if (failure === 'application_rate_limit') {
        this.#aggregateFailures = Math.min(9999, this.#aggregateFailures + 1);
      }
      if (failure === 'unsupported_protocol') {
        this.#leaveMembership('version');
        return;
      }
      if (
        failure === 'peer_protocol' ||
        failure === 'application_rate_limit' ||
        failure === 'unexpected_channel'
      ) {
        if (this.#pairPolicyFailed) {
          this.#leaveMembership('policy_end');
          return;
        }
        this.#pairPolicyFailed = true;
      }
      this.#clearSetup();
      this.#social.detach();
      this.localSync.setChannel(undefined);
      this.#establishment = undefined;
      // The path last read for the failed session, before its snapshot goes.
      const path = this.#diagnostics.path.classification;
      this.#recovery = {
        ...this.#recovery,
        sessionsLost: Math.min(9999, this.#recovery.sessionsLost + 1),
        lastLoss: failure === undefined ? null : { failure, cause: cause ?? null, path },
      };
      // The failed session is discarded, never resurrected. A fresh one
      // replaces it once both sides can signal.
      this.#abandonOffer();
      this.#peer = undefined;
      this.#resetDiagnostics();
      this.#recovering = true;
      this.#setInRoom({
        ...state,
        peer: { ...state.peer, connection: 'recovering', failure: failure ?? null },
      });
      if (state.role === 'guest') {
        this.#renegotiate();
      } else {
        // The guest's request, or its departure, normally arrives first.
        this.#cancelHostRecovery?.();
        if (this.#signalingReady && state.peer.signaling === 'connected') this.#beginSetup('host');
        this.#cancelHostRecovery = this.#timers.schedule(HOST_RECOVERY_DELAY_MS, () => {
          this.#cancelHostRecovery = undefined;
          this.#renegotiate();
        });
      }
      return;
    }
    const restoration = this.#recovering && this.#pairWasUsable ? 'fresh' : null;
    if (peerState === 'connected') {
      this.#clearSetup();
      this.#recovering = false;
      const peer = this.#peer;
      if (peer) {
        this.#social.bind((body) => {
          if (!this.#checkPeer(peer)) return 'unavailable';
          const result = peer.sendSocialMessage(body);
          if (result === 'limited') this.#sendLimits = Math.min(9999, this.#sendLimits + 1);
          return result;
        }, peer.interrupted);
        this.#pairWasUsable = true;
        this.localSync.setChannel(
          (body) => this.#checkPeer(peer) && peer.sendApplicationMessage(body),
        );
        // Established: the run of negotiations without establishment restarts.
        this.#negotiationCount = 1;
        if (this.#recovery.exhausted) this.#recovery = { ...this.#recovery, exhausted: false };
        this.#establishment = { peer, acknowledged: false };
        this.#reportEstablished();
      }
    }
    const connection: PeerConnectionView =
      peerState === 'connected' && this.#peer?.interrupted === true
        ? 'interrupted'
        : peerState !== 'connected' && this.#recovering
          ? 'recovering'
          : peerState;
    this.#setInRoom({
      ...state,
      peer: {
        ...state.peer,
        connection,
        restoration: connection === 'connected' ? restoration : null,
      },
    });
    // One snapshot per connected session, including each recovered one.
    if (peerState === 'connected') this.refreshDiagnostics();
  }

  /** Closes a peer session that is not connected; its negotiation cannot finish. */
  #abandonUnfinishedPeer(): void {
    this.#clearSetup();
    const peer = this.#peer;
    if (peer !== undefined && peer.state !== 'connected') {
      this.#closePeer();
      this.#recovering = true;
    }
  }

  /** The peer view after abandoning an unfinished session. */
  #withPeerProgress(state: InRoomState): InRoomState {
    const peer = state.peer;
    if (peer === null || this.#peer?.state === 'connected') return state;
    const view = { ...peer, connection: this.#idleConnectionView() };
    return state.role === 'host' ? { ...state, peer: view } : { ...state, peer: view };
  }

  /** What to show while no peer session is live. */
  #idleConnectionView(): PeerConnectionView {
    if (!this.#recovering) return 'negotiating';
    return this.#negotiationCount >= MAX_NEGOTIATIONS_WITHOUT_ESTABLISHMENT
      ? 'failed'
      : 'recovering';
  }

  #beginMembership(membership: Membership): void {
    this.localSync.playback.setRole(membership.role);
    this.localSync.setRoom(membership.sessionId);
    this.#membership = membership;
    this.#resetNegotiation();
    this.#disrupted = false;
  }

  #resetNegotiation(): void {
    this.#clearSetup();
    this.#offerExhausted = false;
    this.#unsentHostAttempts = 0;
    this.#cancelHostRecovery?.();
    this.#cancelHostRecovery = undefined;
    this.#activeNegotiationId = null;
    this.#negotiationCount = 0;
    this.#recoveryRequestedFor = undefined;
    this.#recovering = false;
    this.#establishment = undefined;
    this.#setRecovery(NO_RECOVERY);
  }

  #forgetMembership(): void {
    this.#cancelLease?.();
    this.#cancelLease = undefined;
    this.#lease = undefined;
    this.localSync.playback.setRole(null);
    this.localSync.setRoom(null);
    this.#membership = undefined;
    this.#resetNegotiation();
    this.#disrupted = false;
    // The configuration and its TURN credential belong to this membership.
    this.#runtimeIce = undefined;
    this.#dropRtcConfigWait();
  }

  /**
   * Ends the room locally: the peer session, timers, and credentials are
   * released, and the signaling connection too unless it is kept for reuse.
   */
  #endRoom(notice: RoomNotice, keepSignaling = false): void {
    this.#clearActionDeadline();
    this.#closePeer();
    this.#cancelReconnect();
    if (!keepSignaling) this.#closeSignaling();
    this.#forgetMembership();
    this.#setState({ phase: 'idle', notice });
    this.#leaveNotice = 'left';
  }

  #cancelReconnect(): void {
    const reconnect = this.#reconnect;
    this.#reconnect = undefined;
    reconnect?.cancelTimer?.();
  }

  #closePeer(): void {
    this.#clearSetup();
    this.#abandonOffer();
    this.#social.detach();
    this.localSync.setChannel(undefined);
    this.#establishment = undefined;
    const peer = this.#peer;
    this.#peer = undefined;
    peer?.close();
    if (peer !== undefined) this.#resetDiagnostics();
  }

  #abandonOffer(): void {
    const offering = this.#offering;
    this.#offering = undefined;
    if (offering === undefined || offering.peer.descriptionSent) return;
    this.#unsentHostAttempts += 1;
    if (this.#activeNegotiationId === offering.peer.negotiationId) {
      this.#activeNegotiationId = offering.previous;
    }
  }

  #closeSignaling(code?: number): void {
    const client = this.#signaling;
    this.#signaling = undefined;
    this.#signalingReady = false;
    this.#dropRtcConfigWait();
    client?.close(code);
  }

  /**
   * Sets an in-room state, marking disruptions and announcing, once, when
   * everything is connected again.
   */
  #setInRoom(next: InRoomState): void {
    const peer = next.peer;
    const healthy =
      next.signaling === 'connected' &&
      peer?.signaling === 'connected' &&
      peer.connection === 'connected';
    let state = next;
    if (!healthy) {
      if (
        next.signaling === 'reconnecting' ||
        peer?.signaling === 'reconnecting' ||
        this.#recovering
      ) {
        this.#disrupted = true;
      }
      if (next.notice === 'restored') state = { ...next, notice: null };
    } else if (this.#disrupted) {
      this.#disrupted = false;
      state = { ...next, notice: 'restored' };
    }
    this.#setState(state);
  }

  #setState(state: RoomState): void {
    if (state === this.#state) return;
    const previous = this.#state;
    this.#state = state;
    if (previous.phase !== state.phase) {
      this.#presentationGeneration += 1;
      this.#inviteGeneration += 1;
      this.#reportStartedAt = state.phase === 'in-room' ? this.#time().monotonic : undefined;
      if (state.phase === 'opening' || state === IDLE) this.#lastFailure = null;
      if (state.phase !== 'in-room') this.#lastMediaFailure = null;
      if (state.phase === 'idle' && state.notice === 'left') this.#lastFailure = null;
    }
    if (
      previous.phase === 'in-room' &&
      state.phase === 'in-room' &&
      (previous.signaling !== state.signaling || previous.peer?.signaling !== state.peer?.signaling)
    ) {
      this.#inviteGeneration += 1;
    }
    const membership = this.#membership;
    const remote = state.phase === 'in-room' ? state.peer?.participantId : undefined;
    if (
      this.#social.setPair(
        membership === undefined || remote === undefined
          ? undefined
          : {
              sessionId: membership.sessionId,
              hostId: membership.role === 'host' ? membership.participantId : remote,
              guestId: membership.role === 'guest' ? membership.participantId : remote,
            },
      )
    ) {
      this.#pairPolicyFailed = false;
      this.#pairWasUsable = false;
      this.#sendLimits = 0;
      this.#receiveDrops = 0;
      this.#aggregateFailures = 0;
      this.#presentationGeneration += 1;
      this.#inviteGeneration += 1;
      this.#lastFailure = null;
    }
    if (
      state.phase !== 'opening' &&
      (previous.phase === 'opening' ||
        state.notice !== previous.notice ||
        previous.phase !== state.phase)
    ) {
      this.#lastFailure = noticeFailure(state.notice ?? null) ?? this.#lastFailure;
    }
    if (
      state.phase === 'in-room' &&
      state.peer?.connection !==
        (previous.phase === 'in-room' ? previous.peer?.connection : undefined)
    ) {
      if (state.peer?.connection === 'failed') this.#lastFailure = 'PEER_ENDED';
      if (state.peer?.connection === 'recovering')
        this.#lastFailure = state.peer.failure === 'peer_protocol' ? 'PROTOCOL' : 'PEER_RECOVERING';
    }
    this.#roomView = presentRoom(state);
    for (const listener of [...this.#listeners]) listener();
  }
}

function errorNotice(code: ErrorCode): RoomNotice {
  switch (code) {
    case 'ROOM_UNAVAILABLE':
      return 'room_unavailable';
    case 'ROOM_FULL':
      return 'room_full';
    case 'RATE_LIMITED':
      return 'rate_limited';
    case 'UNSUPPORTED_PROTOCOL':
    case 'INVALID_MESSAGE':
      return 'protocol_error';
    case 'SESSION_UNAVAILABLE':
      return 'session_unrecoverable';
    case 'INVALID_STATE':
    case 'SERVER_ERROR':
      return 'request_rejected';
  }
}
