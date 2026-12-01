import type { PeerView, RoomNotice, RoomState } from './roomController.ts';

type InRoom = Extract<RoomState, { phase: 'in-room' }>;
type PeerPresentation = Omit<PeerView, 'participantId'>;
export type RoomPresentation =
  | Exclude<RoomState, InRoom>
  | (Pick<InRoom, 'phase' | 'role' | 'signaling' | 'notice'> & {
      readonly peer: PeerPresentation | null;
      readonly roomId?: string;
    });

/** The only identifier the room view needs is the host's shareable room ID. */
export function presentRoom(state: RoomState): RoomPresentation {
  if (state.phase !== 'in-room') return state;
  const { phase, role, signaling, notice, peer } = state;
  return {
    phase,
    role,
    signaling,
    notice,
    peer:
      peer === null
        ? null
        : {
            connection: peer.connection,
            signaling: peer.signaling,
            failure: peer.failure,
            restoration: peer.restoration ?? null,
          },
    ...(state.role === 'host' ? { roomId: state.roomId } : {}),
  };
}

export const FAILURE_TEXT = {
  ENTRY_FORMAT: 'Check the room ID and invite secret format.',
  JOIN_UNAVAILABLE: 'Could not join this room. Check the invite or ask the host for a current one.',
  SERVICE_BUSY: 'Room service is busy. Try again later.',
  CONFIG_UNAVAILABLE: 'Room connections are unavailable here.',
  CONNECT_FAILED: 'Could not connect to the room service. Try again.',
  RESUME_ENDED: 'Could not restore the room. Ask the host for a new invite or create a room.',
  EXPIRED: 'The room expired.',
  HOST_LEFT: 'The host left. This room is closed.',
  GUEST_LEFT: 'The guest left. Waiting for a guest.',
  HOST_TIMEOUT: 'The host did not reconnect. This room is closed.',
  GUEST_TIMEOUT: 'The guest did not reconnect. Waiting for a guest.',
  PEER_RECOVERING: 'Recovering the peer connection…',
  PEER_ENDED: 'Could not reconnect to the other participant. Leave and join a room again.',
  PROTOCOL: 'The room connection received invalid data.',
  VERSION: 'This version cannot connect. Reload Driftless and try again.',
  SOCIAL_INPUT: 'Enter a message using up to 320 UTF-8 bytes.',
  SOCIAL_BUSY: 'Connection busy. Try sending again.',
  SOCIAL_LIMIT: 'Give it a moment before sending again.',
  SOCIAL_OFF: 'Chat is unavailable while the peer reconnects.',
  POLICY_END: 'The room connection ended after repeated connection errors.',
  MEDIA_MISMATCH: 'These files do not match.',
  MEDIA_ERROR: 'This browser could not play the selected media.',
  PLAYBACK_ACTION: 'Playback needs your action. Check the media and choose Ready again.',
  COPY_FAILED: 'Could not copy the diagnostics.',
} as const;

export type PublicFailure = keyof typeof FAILURE_TEXT;

export const UNSUPPORTED_CHAT = 'This message contains unsupported characters.';
export const INVITE_COPY_FAILED = 'Could not copy the invite. Reveal it to copy it manually.';

const NOTICE_FAILURE: Record<RoomNotice, PublicFailure | null> = {
  left: null,
  opening_cancelled: null,
  restored: null,
  host_left: 'HOST_LEFT',
  host_disconnected: 'HOST_LEFT',
  host_timed_out: 'HOST_TIMEOUT',
  room_expired: 'EXPIRED',
  guest_left: 'GUEST_LEFT',
  guest_disconnected: 'GUEST_LEFT',
  guest_timed_out: 'GUEST_TIMEOUT',
  guest_gone: 'GUEST_LEFT',
  signaling_lost: 'RESUME_ENDED',
  session_unrecoverable: 'RESUME_ENDED',
  connect_failed: 'CONNECT_FAILED',
  protocol_error: 'PROTOCOL',
  version: 'VERSION',
  policy_end: 'POLICY_END',
  room_unavailable: 'JOIN_UNAVAILABLE',
  room_full: 'JOIN_UNAVAILABLE',
  rate_limited: 'SERVICE_BUSY',
  request_rejected: 'CONNECT_FAILED',
  invalid_join_details: 'ENTRY_FORMAT',
  insecure_origin: 'CONFIG_UNAVAILABLE',
  invalid_ice_config: 'CONFIG_UNAVAILABLE',
};

export function noticeFailure(notice: RoomNotice | null): PublicFailure | null {
  return notice !== null && Object.hasOwn(NOTICE_FAILURE, notice) ? NOTICE_FAILURE[notice] : null;
}

export function noticeError(notice: RoomNotice | null): string | null {
  const failure = noticeFailure(notice);
  if (
    failure === null ||
    failure === 'HOST_LEFT' ||
    failure === 'HOST_TIMEOUT' ||
    failure === 'EXPIRED'
  )
    return null;
  return FAILURE_TEXT[failure];
}

export function statusText(state: RoomPresentation, ready = false): string {
  switch (state.phase) {
    case 'idle': {
      const failure = noticeFailure(state.notice);
      if (failure === 'HOST_LEFT' || failure === 'HOST_TIMEOUT' || failure === 'EXPIRED')
        return FAILURE_TEXT[failure];
      if (state.notice === 'left') return 'You left the room.';
      if (state.notice === 'opening_cancelled') return 'Room request cancelled.';
      return 'Not in a room.';
    }
    case 'opening':
      return state.intent === 'create' ? 'Creating room…' : 'Joining room…';
    case 'leaving':
      return 'Leaving the room…';
    case 'in-room': {
      const { peer } = state;
      if (peer?.connection === 'failed') return FAILURE_TEXT.PEER_ENDED;
      if (peer?.connection === 'interrupted') return 'Peer connection interrupted.';
      if (peer?.connection === 'recovering') return FAILURE_TEXT.PEER_RECOVERING;
      if (state.signaling === 'reconnecting' || peer?.signaling === 'reconnecting') {
        return peer?.connection === 'connected'
          ? 'Signaling is reconnecting. The peer connection is active.'
          : 'Signaling is reconnecting.';
      }
      if (peer === null) {
        const failure = noticeFailure(state.notice);
        if (failure === 'GUEST_LEFT' || failure === 'GUEST_TIMEOUT') return FAILURE_TEXT[failure];
        return 'Waiting for a guest.';
      }
      if (peer.connection === 'connected') {
        if (peer.restoration === 'in_place') return 'Peer connection restored.';
        if (peer.restoration === 'fresh' && !ready)
          return 'Peer reconnected. Both participants need to select Ready again.';
        return 'Connected to the other participant.';
      }
      return 'Connecting to the other participant…';
    }
    default:
      return 'Not in a room.';
  }
}
