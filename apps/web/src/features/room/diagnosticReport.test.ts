import { describe, expect, it, vi } from 'vitest';
import { durationBucket, serializeDiagnosticReport } from './diagnosticReport.ts';
import { FAILURE_TEXT } from './roomText.ts';

const fields = [
  'format',
  'build',
  'membership',
  'own_signaling',
  'remote_signaling',
  'peer',
  'ice',
  'channel',
  'path',
  'path_detail',
  'turn',
  'ice_policy',
  'negotiations',
  'in_place_recoveries',
  'peer_losses',
  'last_cause',
  'recovery_exhausted',
  'invite',
  'social',
  'send_limits',
  'receive_drops',
  'aggregate_failures',
  'duration',
  'last_failure',
];

describe('P4-DIAG-01 frozen report contract', () => {
  it('serializes worst-case approved values, fixed order and LF, within the byte budget', () => {
    const report = serializeDiagnosticReport({
      build: 'a'.repeat(40),
      membership: 'waiting_host',
      ownSignaling: 'leave_only',
      remoteSignaling: 'resuming',
      peer: 'handshaking',
      ice: 'disconnected',
      channel: 'connecting',
      path: 'TURN_RELAY',
      pathDetail: 'ambiguous_selected_pair',
      turn: 'not_configured',
      icePolicy: 'relay',
      negotiations: 8500,
      inPlaceRecoveries: 1e100,
      peerLosses: 9999,
      lastCause: 'establishment_timeout',
      recoveryExhausted: 'yes',
      invite: 'suspended',
      social: 'interrupted',
      sendLimits: 10_000,
      receiveDrops: 9999,
      aggregateFailures: 9999,
      duration: '10_to_59m',
      lastFailure: 'CONFIG_UNAVAILABLE',
    });
    const lines = report.split('\n');
    expect(lines.pop()).toBe('');
    expect(lines.map((line) => line.split('=')[0])).toEqual(fields);
    expect(lines).toContain('negotiations=4');
    expect(lines).toContain('in_place_recoveries=9999');
    expect(lines).toContain('send_limits=9999');
    expect(new TextEncoder().encode(report).length).toBeLessThanOrEqual(1024);
  });

  it('drops synthetic sensitive values in every enum and defaults malformed counts', () => {
    const sentinel = 'synthetic-forbidden\r\npath=DIRECT';
    const malformed = {
      build: sentinel,
      membership: sentinel,
      ownSignaling: sentinel,
      remoteSignaling: sentinel,
      peer: sentinel,
      ice: sentinel,
      channel: sentinel,
      path: sentinel,
      pathDetail: sentinel,
      turn: sentinel,
      icePolicy: sentinel,
      negotiations: -1,
      inPlaceRecoveries: 1.25,
      peerLosses: Infinity,
      lastCause: sentinel,
      recoveryExhausted: sentinel,
      invite: sentinel,
      social: sentinel,
      sendLimits: NaN,
      receiveDrops: sentinel,
      aggregateFailures: {},
      duration: sentinel,
      lastFailure: '__proto__',
    };
    expect(serializeDiagnosticReport(malformed)).toBe(serializeDiagnosticReport({}));
    for (const build of [
      'a'.repeat(39),
      'F'.repeat(40),
      'b'.repeat(39) + '\n',
      'a'.repeat(40) + '\n',
    ]) {
      expect(serializeDiagnosticReport({ build })).toContain('build=unversioned\n');
    }
    for (const failure of Object.keys(FAILURE_TEXT)) {
      expect(serializeDiagnosticReport({ lastFailure: failure })).toContain(
        'last_failure=' + failure + '\n',
      );
    }
  });

  it.each([
    ['membership', 'membership', ['waiting_host', 'host', 'guest', 'ended', 'none']],
    [
      'ownSignaling',
      'own_signaling',
      ['idle', 'opening', 'bound', 'resuming', 'leave_only', 'ended'],
    ],
    ['remoteSignaling', 'remote_signaling', ['bound', 'resuming', 'none']],
    [
      'peer',
      'peer',
      ['none', 'negotiating', 'handshaking', 'usable', 'interrupted', 'recovering', 'exhausted'],
    ],
    [
      'ice',
      'ice',
      [
        'new',
        'checking',
        'connected',
        'completed',
        'disconnected',
        'failed',
        'closed',
        'none',
        'unknown',
      ],
    ],
    ['channel', 'channel', ['connecting', 'open', 'closing', 'closed', 'none', 'unknown']],
    ['path', 'path', ['DIRECT', 'TURN_RELAY', 'UNKNOWN', 'none', 'unknown']],
    [
      'pathDetail',
      'path_detail',
      [
        'udp',
        'tcp',
        'no_report',
        'no_selected_pair',
        'ambiguous_selected_pair',
        'missing_pair',
        'pair_not_succeeded',
        'missing_candidate',
        'unknown_candidate_type',
        'none',
        'unknown',
      ],
    ],
    [
      'turn',
      'turn',
      ['offered', 'not_configured', 'unavailable', 'not_requested', 'none', 'unknown'],
    ],
    ['icePolicy', 'ice_policy', ['all', 'relay']],
    [
      'lastCause',
      'last_cause',
      [
        'none',
        'disconnect_timeout',
        'failed',
        'closed',
        'establishment_timeout',
        'protocol',
        'policy',
        'channel',
        'negotiation',
        'other',
      ],
    ],
    ['recoveryExhausted', 'recovery_exhausted', ['yes', 'no']],
    ['invite', 'invite', ['none', 'available', 'suspended', 'occupied', 'ended']],
    ['social', 'social', ['off', 'usable', 'interrupted']],
    ['duration', 'duration', ['none', 'under_1m', '1_to_9m', '10_to_59m', '60m_plus']],
  ] as const)('preserves each approved %s field value exactly', (input, key, allowed) => {
    for (const value of allowed) {
      expect(serializeDiagnosticReport({ [input]: value })).toContain(key + '=' + value + '\n');
    }
  });

  it('returns the complete fixed fallback if the byte invariant fails', () => {
    const encode = vi.spyOn(TextEncoder.prototype, 'encode').mockReturnValue(new Uint8Array(1025));
    try {
      expect(serializeDiagnosticReport({})).toBe('report_unavailable\n');
    } finally {
      encode.mockRestore();
    }
  });

  it.each([
    [undefined, 'none'],
    [Infinity, 'none'],
    [-1, 'none'],
    [0, 'under_1m'],
    [59999, 'under_1m'],
    [60000, '1_to_9m'],
    [599999, '1_to_9m'],
    [600000, '10_to_59m'],
    [3599999, '10_to_59m'],
    [3600000, '60m_plus'],
  ] as const)('buckets %s as %s', (elapsed, expected) => {
    expect(durationBucket(elapsed)).toBe(expected);
  });
});
