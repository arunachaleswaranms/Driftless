import type { PeerFailure } from './peerSession.ts';
import type { PeerConnectionView, RoomNotice, RoomState } from './roomController.ts';

/** Information about how the room view last changed. */
const INFO_NOTICES: Partial<Record<RoomNotice, string>> = {
  left: 'You left the room.',
  opening_cancelled: 'Room request cancelled.',
  host_left: 'The host left. This room is closed.',
  host_disconnected: 'The host disconnected, so the room is closed.',
  host_timed_out: 'The host did not reconnect. This room is closed.',
  room_expired: 'The room expired.',
  guest_left: 'The guest left.',
  guest_disconnected: 'The guest disconnected.',
  guest_timed_out: 'The guest did not reconnect in time.',
  guest_gone: 'The guest is no longer in the room.',
  restored: 'Connection restored.',
};

/**
 * Problems the user should act on. The text is fixed per notice: it never
 * contains anything received from the service or the peer.
 */
const ERROR_NOTICES: Partial<Record<RoomNotice, string>> = {
  signaling_lost:
    'The connection to the signaling service was lost, and the peer connection was closed. Create or join a room to start again.',
  session_unrecoverable:
    'Could not restore the room. Ask the host for a new invite or create a room.',
  connect_failed: 'Could not connect to the room service. Try again.',
  protocol_error: 'The room connection received invalid data.',
  version: 'This version cannot connect. Reload Driftless and try again.',
  policy_end: 'The room connection ended after repeated connection errors.',
  room_unavailable: 'Could not join this room. Check the invite or ask the host for a current one.',
  room_full: 'Could not join this room. Check the invite or ask the host for a current one.',
  rate_limited: 'Room service is busy. Try again later.',
  request_rejected: 'The signaling service could not complete the request. Try again.',
  invalid_join_details: 'Check the room ID and invite secret format.',
  insecure_origin:
    'Rooms need a secure connection. Open Driftless over HTTPS to create or join a room.',
  invalid_ice_config: 'This build has an invalid STUN server setting, so rooms are unavailable.',
};

export function noticeError(notice: RoomNotice | null): string | null {
  return notice === null ? null : (ERROR_NOTICES[notice] ?? null);
}

const PEER_STATUS: Readonly<Record<'host' | 'guest', Record<PeerConnectionView, string>>> = {
  host: {
    negotiating: 'A guest joined. Setting up the peer connection…',
    connecting: 'Connecting to the guest…',
    connected: 'Peer data channel is connected.',
    interrupted: 'Peer connection interrupted.',
    recovering: 'Peer connection lost. Recovering…',
    failed: 'The peer connection to the guest could not be recovered.',
  },
  guest: {
    negotiating: 'Joined the room. Setting up the peer connection…',
    connecting: 'Connecting to the host…',
    connected: 'Peer data channel is connected.',
    interrupted: 'Peer connection interrupted.',
    recovering: 'Peer connection lost. Recovering…',
    failed: 'The peer connection to the host could not be recovered.',
  },
};

/**
 * One sentence for the live status region. It changes only on meaningful
 * transitions, never per ICE candidate or per reconnect attempt. It never
 * calls the room fully connected while either participant's signaling is
 * reconnecting.
 */
export function statusText(state: RoomState): string {
  switch (state.phase) {
    case 'idle': {
      const info = state.notice === null ? undefined : INFO_NOTICES[state.notice];
      return info === undefined ? 'Not in a room.' : `${info} You are not in a room.`;
    }
    case 'opening':
      return state.intent === 'create' ? 'Creating a room…' : 'Joining the room…';
    case 'leaving':
      return 'Leaving the room…';
    case 'in-room': {
      const { peer } = state;
      const channelUp = peer?.connection === 'connected';
      if (state.signaling === 'reconnecting') {
        return channelUp
          ? 'Peer data channel connected. Signaling is reconnecting…'
          : 'Reconnecting to signaling…';
      }
      if (peer === null) {
        const info = state.notice === null ? '' : `${INFO_NOTICES[state.notice] ?? ''} `;
        return `${info}Room created. Waiting for a guest to join.`;
      }
      if (peer.signaling === 'reconnecting' && peer.connection !== 'failed') {
        return channelUp
          ? 'Peer data channel connected. The other participant is reconnecting…'
          : 'The other participant is reconnecting…';
      }
      const text = PEER_STATUS[state.role][peer.connection];
      return state.notice === 'restored' && channelUp ? `Connection restored. ${text}` : text;
    }
  }
}

const PEER_FAILURES: Readonly<Record<PeerFailure, string>> = {
  connection_failed: 'The two browsers could not connect to each other.',
  connection_lost: 'The connection between the two browsers was lost.',
  channel_closed: 'The peer data channel closed.',
  negotiation_failed: 'The browsers could not agree on a connection.',
  unexpected_channel:
    'The other browser opened an unexpected channel, so the connection was closed.',
  peer_protocol: 'The other browser sent an unexpected message, so the connection was closed.',
  unsupported_protocol: 'This version cannot connect. Reload Driftless and try again.',
  application_rate_limit: 'The peer connection received more messages than it could process.',
  candidate_limit: 'The other browser sent too much connection data, so the connection was closed.',
  signaling_unavailable: 'Connection details could not be sent through the signaling service.',
  relay_unavailable:
    'This build allows only relayed connections, and no relay server was available.',
};

/**
 * The alert for a peer connection that stopped recovering, with what the
 * user can do next.
 */
export function peerFailureText(role: 'host' | 'guest', failure: PeerFailure | null): string {
  const reason = failure === null ? 'The peer connection failed.' : PEER_FAILURES[failure];
  const action =
    role === 'host'
      ? 'Driftless stopped trying to recover it. Leave the room to close it, or wait for the guest to leave and join again.'
      : 'Driftless stopped trying to recover it. Leave the room, then join again to start a new connection.';
  return `${reason} ${action}`;
}
