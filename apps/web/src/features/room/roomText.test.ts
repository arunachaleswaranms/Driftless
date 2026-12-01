import { describe, expect, it } from 'vitest';
import type { PeerConnectionView, RoomNotice } from './roomController.ts';
import {
  FAILURE_TEXT,
  noticeError,
  noticeFailure,
  statusText,
  type RoomPresentation,
} from './roomText.ts';

describe('P4-UX-01 fixed room presentation', () => {
  it.each([
    ['invalid_join_details', 'ENTRY_FORMAT'],
    ['room_unavailable', 'JOIN_UNAVAILABLE'],
    ['room_full', 'JOIN_UNAVAILABLE'],
    ['rate_limited', 'SERVICE_BUSY'],
    ['insecure_origin', 'CONFIG_UNAVAILABLE'],
    ['invalid_ice_config', 'CONFIG_UNAVAILABLE'],
    ['connect_failed', 'CONNECT_FAILED'],
    ['request_rejected', 'CONNECT_FAILED'],
    ['session_unrecoverable', 'RESUME_ENDED'],
    ['signaling_lost', 'RESUME_ENDED'],
    ['host_left', 'HOST_LEFT'],
    ['host_disconnected', 'HOST_LEFT'],
    ['host_timed_out', 'HOST_TIMEOUT'],
    ['guest_left', 'GUEST_LEFT'],
    ['guest_disconnected', 'GUEST_LEFT'],
    ['guest_gone', 'GUEST_LEFT'],
    ['guest_timed_out', 'GUEST_TIMEOUT'],
    ['room_expired', 'EXPIRED'],
    ['protocol_error', 'PROTOCOL'],
    ['version', 'VERSION'],
    ['policy_end', 'POLICY_END'],
  ] as const)('maps %s to %s', (notice, token) => {
    expect(noticeFailure(notice)).toBe(token);
    if (token === 'EXPIRED' || token === 'HOST_LEFT' || token === 'HOST_TIMEOUT')
      expect(statusText({ phase: 'idle', notice })).toBe(FAILURE_TEXT[token]);
    else expect(noticeError(notice)).toBe(FAILURE_TEXT[token]);
  });

  it.each(['__proto__', 'constructor', 'synthetic raw error'] as const)(
    'rejects the malformed typed notice %s',
    (notice) => {
      expect(noticeFailure(notice as RoomNotice)).toBeNull();
      expect(noticeError(notice as RoomNotice)).toBeNull();
    },
  );

  function peer(
    connection: PeerConnectionView,
    changes: { restoration?: 'in_place' | 'fresh'; signaling?: 'reconnecting' } = {},
  ): RoomPresentation {
    const { signaling = 'connected', restoration = null } = changes;
    return {
      phase: 'in-room',
      role: 'guest',
      notice: null,
      signaling,
      peer: { connection, signaling: 'connected', failure: null, restoration },
    };
  }

  it('distinguishes peer and signaling progress and each restoration scope', () => {
    expect(statusText({ phase: 'opening', intent: 'create' })).toBe('Creating room…');
    expect(statusText({ phase: 'opening', intent: 'join' })).toBe('Joining room…');
    expect(statusText(peer('negotiating'))).toBe('Connecting to the other participant…');
    expect(statusText(peer('connecting'))).toBe('Connecting to the other participant…');
    expect(statusText(peer('connected'))).toBe('Connected to the other participant.');
    expect(statusText(peer('connected', { signaling: 'reconnecting' }))).toBe(
      'Signaling is reconnecting. The peer connection is active.',
    );
    expect(statusText(peer('interrupted', { signaling: 'reconnecting' }))).toBe(
      'Peer connection interrupted.',
    );
    expect(statusText(peer('recovering'))).toBe('Recovering the peer connection…');
    expect(statusText(peer('failed'))).toBe(
      'Could not reconnect to the other participant. Leave and join a room again.',
    );
    expect(statusText(peer('connected', { restoration: 'in_place' }))).toBe(
      'Peer connection restored.',
    );
    const fresh = peer('connected', { restoration: 'fresh' });
    expect(statusText(fresh)).toBe(
      'Peer reconnected. Both participants need to select Ready again.',
    );
    expect(statusText(fresh, true)).toBe('Connected to the other participant.');
  });
});
