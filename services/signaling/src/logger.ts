import type {
  ErrorCode,
  ParseFailureReason,
  ParticipantLeftReason,
  RoomClosedReason,
} from '@driftless/protocol';
import type { NegotiationStep } from './roomStore.js';
import { createServiceClock } from './clock.js';
import { TokenBucket } from './rateLimiter.js';

/** Why a client message was not processed. Fixed tokens only. */
export type RejectionDetail =
  | ParseFailureReason
  | 'stale_sequence'
  | 'binary_message'
  | 'rate_limited'
  | 'violation_limit'
  | 'room_request'
  | 'negotiation_request'
  | 'resume_request'
  | 'rtc_config_request'
  | 'establishment_report'
  | 'relay_too_large';

/** Transport-level failure classes. Fixed tokens only. */
export type TransportErrorDetail = 'oversized' | 'invalid_frame' | 'socket' | 'liveness_timeout';

/**
 * Every event the service may log. The union is closed and each field is a
 * number or a fixed token, so a secret, identifier, payload, URL, header, or
 * IP address cannot be logged without changing this type. Connections are
 * identified only by a process-local counter; room, session, participant,
 * and negotiation IDs are never logged, nor is any session description, ICE
 * candidate, username fragment, resume secret, challenge, proof, TURN
 * username, TURN credential, or TURN secret.
 * Individual candidates are not logged at all.
 */
export type LogEvent =
  | { readonly event: 'server_started'; readonly mode: 'direct-loopback'; readonly port: number }
  | { readonly event: 'server_started'; readonly mode: 'trusted-unix-proxy' }
  | { readonly event: 'server_stopped' }
  | {
      readonly event: 'upgrade_rejected';
      readonly reason: 'path' | 'version' | 'query' | 'origin' | 'source' | 'capacity' | 'stopping';
      readonly status: number;
    }
  | { readonly event: 'connection_opened'; readonly connection: number }
  | { readonly event: 'connection_closed'; readonly connection: number; readonly code: number }
  | { readonly event: 'room_created'; readonly connection: number }
  | { readonly event: 'participant_joined'; readonly connection: number }
  | {
      readonly event: 'participant_left';
      readonly connection: number;
      readonly reason: ParticipantLeftReason;
    }
  | { readonly event: 'room_closed'; readonly reason: RoomClosedReason }
  /** A connection was lost; its membership is held for the reconnect grace period. */
  | { readonly event: 'participant_disconnected'; readonly connection: number }
  | { readonly event: 'resume_challenge_issued'; readonly connection: number }
  | { readonly event: 'participant_resumed'; readonly connection: number }
  /** A resume proof was refused. Deliberately without a reason. */
  | { readonly event: 'resume_rejected'; readonly connection: number }
  | { readonly event: 'reconnect_timeout'; readonly role: 'host' | 'guest' }
  | {
      readonly event: 'negotiation_relayed';
      readonly connection: number;
      readonly step: Exclude<NegotiationStep, 'candidate'>;
    }
  /**
   * Both participants reported the active negotiation established, which
   * restarted the bounded run of negotiations without establishment.
   */
  | { readonly event: 'negotiation_established'; readonly connection: number }
  /**
   * An ICE configuration was issued to a room member. Whether it included a
   * TURN credential is a fixed token; the URLs, username, and credential are
   * never logged.
   */
  | {
      readonly event: 'rtc_config_issued';
      readonly connection: number;
      readonly turn: 'issued' | 'not_configured';
    }
  | {
      readonly event: 'message_rejected';
      readonly connection: number;
      readonly code: ErrorCode;
      readonly detail: RejectionDetail;
    }
  | {
      readonly event: 'transport_error';
      readonly connection: number;
      readonly detail: TransportErrorDetail;
    }
  | { readonly event: 'internal_error'; readonly context: 'dispatch' | 'sweep' };

export interface Logger {
  log(event: LogEvent): void;
}

/** Writes one JSON object per line to the given sink (stdout by default). */
export function createJsonLogger(
  sink: Pick<NodeJS.WritableStream, 'write'> & {
    readonly writableNeedDrain: boolean;
  } = process.stdout,
  clock: () => number = createServiceClock(),
): Logger {
  const limiter = new TokenBucket({ burst: 32, perSecond: 8 }, clock());
  return {
    log(event) {
      const now = clock();
      if (sink.writableNeedDrain || !limiter.tryTake(now)) return;
      const line = `${JSON.stringify({ time: new Date(now).toISOString(), ...event })}\n`;
      if (Buffer.byteLength(line) <= 512) sink.write(line);
    },
  };
}

/** Keeps events in memory; for tests. */
export function createMemoryLogger(): Logger & { readonly events: LogEvent[] } {
  const events: LogEvent[] = [];
  return {
    events,
    log(event) {
      events.push(event);
    },
  };
}

export const silentLogger: Logger = {
  log() {
    // Intentionally discards every event.
  },
};
