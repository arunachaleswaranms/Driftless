import type { SelectedPath, SelectedPathClass } from './connectionStats.ts';
import type { IceTransportPolicy } from './iceServers.ts';
import type { ConnectionLossCause, PeerFailure } from './peerSession.ts';

/**
 * Whether the current peer connection's configuration offered a TURN server.
 *
 * - `offered`: the service's configuration included TURN.
 * - `not_configured`: the service answered, with no TURN server.
 * - `unavailable`: no usable answer arrived in time, or it was invalid.
 * - `not_requested`: this controller does not ask the service.
 */
export type TurnAvailability = 'offered' | 'not_configured' | 'unavailable' | 'not_requested';

/** How the latest failed peer session of this membership ended. Fixed tokens only. */
export interface PeerLoss {
  readonly failure: PeerFailure;
  /** What the browser reported, when the connection itself was lost. */
  readonly cause: ConnectionLossCause | null;
  /** The selected path last read for that session; never an address. */
  readonly path: SelectedPathClass;
}

/**
 * Peer recovery as this browser saw it during the current membership: fixed
 * tokens and counts only, so a later physical qualification run can tell
 * which kind of disruption happened.
 */
export interface RecoveryDiagnostics {
  /** `disconnected` periods that returned to `connected` within the grace, in place. */
  readonly transientRecovered: number;
  /** Peer sessions that failed and needed a fresh negotiation. */
  readonly sessionsLost: number;
  readonly lastLoss: PeerLoss | null;
  /** Recovery stopped: the bound on negotiations without establishment was reached. */
  readonly exhausted: boolean;
}

export const NO_RECOVERY: RecoveryDiagnostics = {
  transientRecovered: 0,
  sessionsLost: 0,
  lastLoss: null,
  exhausted: false,
};

/**
 * A browser-local, observational snapshot of the current peer connection.
 * It holds only states, candidate types, protocols, and counts: never an
 * address, port, candidate string, session description, ICE credential,
 * certificate fingerprint, TURN credential, or any room, session, or
 * participant identifier. It is never sent anywhere.
 *
 * `status` is `none` when no peer connection exists, `collecting` while
 * statistics are being read, and `ready` once they were. A snapshot always
 * describes the current peer connection: it is discarded when that
 * connection is replaced or closed.
 */
export interface ConnectionDiagnostics {
  readonly status: 'none' | 'collecting' | 'ready';
  readonly peerConnection: RTCPeerConnectionState | null;
  readonly iceConnection: RTCIceConnectionState | null;
  readonly dataChannel: RTCDataChannelState | null;
  readonly path: SelectedPath;
  /**
   * Negotiations started since one was last established, the current one
   * included, of the most that may be started without establishment.
   */
  readonly negotiation: { readonly count: number; readonly max: number } | null;
  readonly turn: TurnAvailability | null;
  readonly icePolicy: IceTransportPolicy;
  /** Local clock when the statistics were read. */
  readonly collectedAt: number | null;
  /** Kept across peer sessions for the membership; reset with it. */
  readonly recovery: RecoveryDiagnostics;
}

export const NO_DIAGNOSTICS = (icePolicy: IceTransportPolicy): ConnectionDiagnostics => ({
  status: 'none',
  peerConnection: null,
  iceConnection: null,
  dataChannel: null,
  path: { classification: 'UNKNOWN', reason: 'no_report' },
  negotiation: null,
  turn: null,
  icePolicy,
  collectedAt: null,
  recovery: NO_RECOVERY,
});

export const PATH_TEXT: Readonly<Record<SelectedPath['classification'], string>> = {
  DIRECT: 'Direct (not relayed)',
  TURN_RELAY: 'TURN relay',
  UNKNOWN: 'Unknown',
};

export const TURN_TEXT: Readonly<Record<TurnAvailability, string>> = {
  offered: 'Available',
  not_configured: 'Not configured',
  unavailable: 'Unavailable',
  not_requested: 'Not requested',
};
