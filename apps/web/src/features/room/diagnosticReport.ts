import type { UnknownPathReason, SelectedPath } from './connectionStats.ts';
import type { ConnectionDiagnostics } from './diagnostics.ts';
import {
  FAILURE_TEXT,
  noticeFailure,
  type PublicFailure,
  type RoomPresentation,
} from './roomText.ts';

export const DIAGNOSTIC_BUILD = validBuild(__DRIFTLESS_BUILD__);

function validBuild(value: unknown): string {
  return typeof value === 'string' && value.length === 40 && /^[0-9a-f]+$/.test(value)
    ? value
    : 'unversioned';
}

const PATH_REASONS = [
  'no_report',
  'no_selected_pair',
  'ambiguous_selected_pair',
  'missing_pair',
  'pair_not_succeeded',
  'missing_candidate',
  'unknown_candidate_type',
] as const satisfies readonly UnknownPathReason[];

type DiagnosticReportFields = {
  readonly build?: unknown;
  readonly membership?: unknown;
  readonly ownSignaling?: unknown;
  readonly remoteSignaling?: unknown;
  readonly peer?: unknown;
  readonly ice?: unknown;
  readonly channel?: unknown;
  readonly path?: unknown;
  readonly pathDetail?: unknown;
  readonly turn?: unknown;
  readonly icePolicy?: unknown;
  readonly negotiations?: unknown;
  readonly inPlaceRecoveries?: unknown;
  readonly peerLosses?: unknown;
  readonly lastCause?: unknown;
  readonly recoveryExhausted?: unknown;
  readonly invite?: unknown;
  readonly social?: unknown;
  readonly sendLimits?: unknown;
  readonly receiveDrops?: unknown;
  readonly aggregateFailures?: unknown;
  readonly duration?: unknown;
  readonly lastFailure?: unknown;
};

function token(value: unknown, allowed: readonly string[], fallback = 'none'): string {
  return typeof value === 'string' && allowed.includes(value) ? value : fallback;
}

function count(value: unknown, max = 9999): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? Math.min(value, max)
    : 0;
}

/** The only export representation. Every value is independently allowlisted. */
export function serializeDiagnosticReport(fields: DiagnosticReportFields): string {
  const unknownOrNone = ['unknown', 'none'];
  const lastFailure = fields.lastFailure;
  const report = [
    'format=1',
    'build=' + validBuild(fields.build),
    'membership=' + token(fields.membership, ['waiting_host', 'host', 'guest', 'ended']),
    'own_signaling=' +
      token(
        fields.ownSignaling,
        ['idle', 'opening', 'bound', 'resuming', 'leave_only', 'ended'],
        'idle',
      ),
    'remote_signaling=' + token(fields.remoteSignaling, ['bound', 'resuming']),
    'peer=' +
      token(fields.peer, [
        'negotiating',
        'handshaking',
        'usable',
        'interrupted',
        'recovering',
        'exhausted',
      ]),
    'ice=' +
      token(fields.ice, [
        'new',
        'checking',
        'connected',
        'completed',
        'disconnected',
        'failed',
        'closed',
        ...unknownOrNone,
      ]),
    'channel=' +
      token(fields.channel, ['connecting', 'open', 'closing', 'closed', ...unknownOrNone]),
    'path=' + token(fields.path, ['DIRECT', 'TURN_RELAY', 'UNKNOWN', ...unknownOrNone]),
    'path_detail=' + token(fields.pathDetail, ['udp', 'tcp', ...PATH_REASONS, ...unknownOrNone]),
    'turn=' +
      token(fields.turn, [
        'offered',
        'not_configured',
        'unavailable',
        'not_requested',
        ...unknownOrNone,
      ]),
    'ice_policy=' + token(fields.icePolicy, ['all', 'relay'], 'all'),
    'negotiations=' + String(count(fields.negotiations, 4)),
    'in_place_recoveries=' + String(count(fields.inPlaceRecoveries)),
    'peer_losses=' + String(count(fields.peerLosses)),
    'last_cause=' +
      token(fields.lastCause, [
        'disconnect_timeout',
        'failed',
        'closed',
        'establishment_timeout',
        'protocol',
        'policy',
        'channel',
        'negotiation',
        'other',
      ]),
    'recovery_exhausted=' + token(fields.recoveryExhausted, ['yes'], 'no'),
    'invite=' + token(fields.invite, ['available', 'suspended', 'occupied', 'ended']),
    'social=' + token(fields.social, ['usable', 'interrupted'], 'off'),
    'send_limits=' + String(count(fields.sendLimits)),
    'receive_drops=' + String(count(fields.receiveDrops)),
    'aggregate_failures=' + String(count(fields.aggregateFailures)),
    'duration=' + token(fields.duration, ['under_1m', '1_to_9m', '10_to_59m', '60m_plus']),
    'last_failure=' +
      (typeof lastFailure === 'string' && Object.hasOwn(FAILURE_TEXT, lastFailure)
        ? lastFailure
        : 'none'),
    '',
  ].join('\n');
  return new TextEncoder().encode(report).length <= 1024 ? report : 'report_unavailable\n';
}

interface DiagnosticObservation {
  readonly state: RoomPresentation;
  readonly active: boolean;
  readonly hasPeer: boolean;
  readonly observation: Pick<
    ConnectionDiagnostics,
    'iceConnection' | 'dataChannel' | 'turn' | 'icePolicy' | 'recovery'
  >;
  readonly path: SelectedPath | null;
  readonly negotiations: number;
  readonly social: 'usable' | 'interrupted' | 'off';
  readonly sendLimits: number;
  readonly receiveDrops: number;
  readonly aggregateFailures: number;
  readonly elapsed: number | undefined;
  readonly lastFailure: PublicFailure | null;
}

const PEER_STATUS = {
  negotiating: 'negotiating',
  connecting: 'handshaking',
  connected: 'usable',
  interrupted: 'interrupted',
  recovering: 'recovering',
  failed: 'exhausted',
} as const;

const TERMINAL_FAILURES = [
  'EXPIRED',
  'HOST_LEFT',
  'HOST_TIMEOUT',
  'RESUME_ENDED',
  'VERSION',
  'POLICY_END',
];

export function durationBucket(elapsed: number | undefined): string {
  if (elapsed === undefined || !Number.isFinite(elapsed) || elapsed < 0) return 'none';
  if (elapsed < 60_000) return 'under_1m';
  if (elapsed < 600_000) return '1_to_9m';
  if (elapsed < 3_600_000) return '10_to_59m';
  return '60m_plus';
}

function lastCause(loss: ConnectionDiagnostics['recovery']['lastLoss']): string {
  if (loss === null) return 'none';
  if (loss.cause !== null) return loss.cause;
  switch (loss.failure) {
    case 'application_rate_limit':
    case 'unexpected_channel':
      return 'policy';
    case 'peer_protocol':
    case 'unsupported_protocol':
      return 'protocol';
    case 'channel_closed':
      return 'channel';
    case 'negotiation_failed':
    case 'candidate_limit':
      return 'negotiation';
    default:
      return 'other';
  }
}

export function makeDiagnosticReport(input: DiagnosticObservation): string {
  const { state, observation, path } = input;
  const room = input.active && state.phase === 'in-room' ? state : null;
  const peer = room?.peer;
  const leaseElapsed = !input.active && state.phase === 'in-room';
  const lastFailure = leaseElapsed ? 'EXPIRED' : input.lastFailure;
  const terminalNotice = state.phase === 'idle' ? noticeFailure(state.notice) : null;
  const ended =
    leaseElapsed ||
    state.phase === 'leaving' ||
    (state.phase === 'idle' && state.notice === 'left') ||
    (terminalNotice !== null && TERMINAL_FAILURES.includes(terminalNotice));
  const missing = input.hasPeer ? 'unknown' : 'none';
  const recovery = room === null ? null : observation.recovery;
  return serializeDiagnosticReport({
    build: DIAGNOSTIC_BUILD,
    membership:
      room === null ? (ended ? 'ended' : 'none') : peer === null ? 'waiting_host' : room.role,
    ownSignaling:
      room !== null
        ? room.signaling === 'connected'
          ? 'bound'
          : 'resuming'
        : state.phase === 'leaving'
          ? 'leave_only'
          : state.phase === 'opening'
            ? 'opening'
            : ended
              ? 'ended'
              : 'idle',
    remoteSignaling: peer == null ? 'none' : peer.signaling === 'connected' ? 'bound' : 'resuming',
    peer: peer == null ? 'none' : PEER_STATUS[peer.connection],
    ice: observation.iceConnection ?? missing,
    channel: observation.dataChannel ?? missing,
    path: path?.classification ?? missing,
    pathDetail:
      path === null
        ? missing
        : path.classification === 'UNKNOWN'
          ? path.reason
          : (path.protocol ?? 'unknown'),
    turn: observation.turn ?? missing,
    icePolicy: observation.icePolicy,
    negotiations: input.negotiations,
    inPlaceRecoveries: recovery?.transientRecovered,
    peerLosses: recovery?.sessionsLost,
    lastCause: lastCause(recovery?.lastLoss ?? null),
    recoveryExhausted: recovery?.exhausted === true ? 'yes' : 'no',
    invite:
      room?.role === 'host'
        ? room.signaling === 'reconnecting' || peer?.signaling === 'reconnecting'
          ? 'suspended'
          : peer === null
            ? 'available'
            : 'occupied'
        : leaseElapsed ||
            terminalNotice === 'EXPIRED' ||
            terminalNotice === 'HOST_LEFT' ||
            terminalNotice === 'HOST_TIMEOUT'
          ? 'ended'
          : 'none',
    social: input.social,
    sendLimits: input.sendLimits,
    receiveDrops: input.receiveDrops,
    aggregateFailures: input.aggregateFailures,
    duration: durationBucket(input.elapsed),
    lastFailure,
  });
}
