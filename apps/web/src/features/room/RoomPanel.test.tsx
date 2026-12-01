import type {
  InviteSecret,
  NegotiationId,
  ParticipantId,
  ResumeSecret,
  RoomId,
  SessionId,
} from '@driftless/protocol';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  FakePeerConnection,
  FakeTimers,
  FakeWebSocket,
  STATS_ADDRESSES,
  fakeProver,
  flush,
  peerMessage,
  statsReport,
} from '../../test/room.ts';
import { HOST_RECOVERY_DELAY_MS, RECONNECT_DELAYS_MS } from './reconnectSchedule.ts';
import { RoomController } from './roomController.ts';
import { RoomPanel } from './RoomPanel.tsx';

const ROOM_ID = `${'R'.repeat(21)}Q` as RoomId;
const SECRET = `${'S'.repeat(42)}E` as InviteSecret;
const HOST_ID = 'H'.repeat(16) as ParticipantId;
const GUEST_ID = 'G'.repeat(16) as ParticipantId;
const RESUME_SECRET = 'r'.repeat(44) as ResumeSecret;

function setup() {
  const timers = new FakeTimers();
  const sockets: FakeWebSocket[] = [];
  const connections: FakePeerConnection[] = [];
  const controller = new RoomController({
    signalingUrl: { ok: true, url: 'ws://localhost/v2/signaling' },
    iceServers: { ok: true, iceServers: [] },
    createWebSocket: (url) => {
      const socket = new FakeWebSocket(url);
      sockets.push(socket);
      return socket;
    },
    createPeerConnection: (configuration) => {
      const connection = new FakePeerConnection(configuration);
      connections.push(connection);
      return connection.asPeerConnection();
    },
    createNegotiationId: () => (connections.length === 0 ? 'N' : 'F').repeat(24) as NegotiationId,
    proveResume: fakeProver().prove,
    clock: () => 0,
    monotonicClock: () => timers.now,
    timers,
  });
  const view = render(<RoomPanel controller={controller} />);
  const region = screen.getByRole('region', { name: 'Room' });
  const socket = () => {
    const current = sockets.at(-1);
    if (current === undefined) throw new Error('no socket');
    return current;
  };
  return { controller, sockets, connections, view, region, socket, timers };
}

async function createdRoom(harness = setup()) {
  fireEvent.click(within(harness.region).getByRole('button', { name: 'Create room' }));
  await act(async () => {
    harness.socket().open();
    await flush();
  });
  act(() => {
    harness.socket().deliver({
      type: 'ROOM_CREATED',
      payload: {
        roomId: ROOM_ID,
        sessionId: 'Q'.repeat(27) as SessionId,
        inviteSecret: SECRET,
        resumeSecret: RESUME_SECRET,
        participantId: HOST_ID,
        role: 'host',
        expiresAt: 3_600_000,
      },
    });
  });
  return harness;
}

/** jsdom has no clipboard; installs one for the current test. */
function stubClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, 'clipboard');
  });
}

describe('RoomPanel', () => {
  it('offers labelled create and join controls and connects nothing on mount', () => {
    const { region, sockets } = setup();
    expect(within(region).getByRole('status', { name: 'Room connection status' }).textContent).toBe(
      'Not in a room.',
    );
    expect(within(region).getByRole('button', { name: 'Create room' })).toBeDefined();
    expect(within(region).getByLabelText('Room ID')).toBeDefined();
    const secret = within(region).getByLabelText('Invite secret');
    expect(secret.getAttribute('autocomplete')).toBe('off');
    expect(secret.getAttribute('aria-describedby')).toBe('room-join-secret-hint');
    expect(within(region).getByRole('button', { name: 'Join room' })).toBeDefined();
    expect(sockets).toHaveLength(0);
  });

  it('opens nothing when rendered in StrictMode', () => {
    const create = vi.fn(() => new FakeWebSocket('x'));
    const controller = new RoomController({
      signalingUrl: { ok: true, url: 'ws://localhost/v2/signaling' },
      iceServers: { ok: true, iceServers: [] },
      createWebSocket: create,
      createPeerConnection: (configuration) =>
        new FakePeerConnection(configuration).asPeerConnection(),
      createNegotiationId: () => 'N'.repeat(24) as NegotiationId,
      proveResume: fakeProver().prove,
      clock: () => 0,
      timers: new FakeTimers(),
    });
    render(
      <StrictMode>
        <RoomPanel controller={controller} />
      </StrictMode>,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('shows the host invite masked, reveals it on request, and states the role', async () => {
    const { region } = await createdRoom();
    expect(within(region).getByRole('status', { name: 'Room connection status' }).textContent).toBe(
      'Waiting for a guest.',
    );
    const invite = within(region).getByRole('group', { name: 'Invite' });
    expect(invite.textContent).toContain(ROOM_ID);
    expect(invite.textContent).not.toContain(SECRET);
    expect(within(invite).getByText('(sensitive)')).toBeDefined();
    const reveal = within(invite).getByRole('button', { name: 'Show invite secret' });
    expect(reveal.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(reveal);
    expect(reveal.getAttribute('aria-pressed')).toBe('true');
    expect(invite.textContent).toContain(SECRET);
    fireEvent.click(reveal);
    expect(invite.textContent).not.toContain(SECRET);
    expect(region.textContent).toContain('Host');
  });

  it('copies the secret through the clipboard without revealing it', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    stubClipboard(writeText);
    const { region } = await createdRoom();
    const invite = within(region).getByRole('group', { name: 'Invite' });
    await act(async () => {
      fireEvent.click(within(invite).getByRole('button', { name: 'Copy invite secret' }));
      await flush();
    });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(SECRET);
    expect(invite.textContent).toContain('Copied the invite secret.');
    expect(invite.textContent).not.toContain(SECRET);
  });

  it('reports a copy failure with a manual fallback', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')));
    const { region } = await createdRoom();
    const invite = within(region).getByRole('group', { name: 'Invite' });
    await act(async () => {
      fireEvent.click(within(invite).getByRole('button', { name: 'Copy room ID' }));
      await flush();
    });
    expect(invite.textContent).toContain(
      'Could not copy the invite. Reveal it to copy it manually.',
    );
  });

  it('submits the join form, clears its fields, and shows a sanitized error', async () => {
    const { region, socket } = setup();
    fireEvent.change(within(region).getByLabelText('Room ID'), { target: { value: ROOM_ID } });
    fireEvent.change(within(region).getByLabelText('Invite secret'), { target: { value: SECRET } });
    fireEvent.click(within(region).getByRole('button', { name: 'Join room' }));
    expect(within(region).getByRole('status', { name: 'Room connection status' }).textContent).toBe(
      'Joining room…',
    );
    await act(async () => {
      socket().open();
      await flush();
    });
    expect(socket().sentOfType('ROOM_JOIN')).toHaveLength(1);
    act(() => {
      socket().deliver({
        type: 'ERROR',
        payload: { code: 'ROOM_UNAVAILABLE', message: 'server text', recoverable: true },
      });
    });
    const alert = within(region).getByRole('alert');
    expect(alert.textContent).toBe(
      'Could not join this room. Check the invite or ask the host for a current one.',
    );
    expect(alert.textContent).not.toContain('server text');
    // The form is rebuilt empty: nothing typed survives the attempt.
    expect(within(region).getByLabelText<HTMLInputElement>('Invite secret').value).toBe('');
    expect(within(region).getByLabelText<HTMLInputElement>('Room ID').value).toBe('');
  });

  it('shows connection progress and the fixed exhausted-recovery action', async () => {
    const { region, socket, connections, timers } = await createdRoom();
    act(() => {
      socket().deliver({
        type: 'ROOM_PARTICIPANT_JOINED',
        payload: { participant: { participantId: GUEST_ID, role: 'guest' } },
      });
    });
    expect(within(region).getByRole('status', { name: 'Room connection status' }).textContent).toBe(
      'Connecting to the other participant…',
    );
    expect(region.textContent).toContain('Setting up');
    for (let index = 0; index < 4; index += 1) {
      await act(async () => {
        connections[index]?.setConnectionState('failed');
        await timers.advance(1000);
      });
      if (index < 3) {
        expect(
          within(region).getByRole('status', { name: 'Room connection status' }).textContent,
        ).toBe('Recovering the peer connection…');
        expect(region.textContent).toContain('Recovering');
        expect(within(region).queryByRole('alert')).toBeNull();
      }
    }
    expect(within(region).getByRole('status', { name: 'Room connection status' }).textContent).toBe(
      'Could not reconnect to the other participant. Leave and join a room again.',
    );
    expect(within(region).queryByRole('alert')).toBeNull();
    expect(region.textContent).toContain('Failed');
    expect(within(region).getByRole('button', { name: 'Leave room' })).toBeDefined();
  });

  it('shows signaling reconnect without retry details and keeps Leave usable', async () => {
    const { region, socket, timers, sockets } = await createdRoom();
    const status = within(region).getByRole('status', { name: 'Room connection status' });
    act(() => {
      socket().drop();
    });
    expect(status.textContent).toBe('Signaling is reconnecting.');
    expect(region.textContent).toContain('Reconnecting');
    // Retries change nothing on the page: no attempt counts or timers are shown.
    await act(async () => {
      await timers.advance(0);
      sockets.at(-1)?.drop();
      await flush();
      await timers.advance(250);
    });
    expect(status.textContent).toBe('Signaling is reconnecting.');
    expect(region.textContent).not.toMatch(/attempt|challenge|proof|\d+\s*ms/i);
    fireEvent.click(within(region).getByRole('button', { name: 'Leave room' }));
    // The leave is being made authoritative; the room controls are gone.
    expect(status.textContent).toBe('Leaving the room…');
    expect(within(region).queryByRole('button', { name: 'Leave room' })).toBeNull();
    // The service cannot be reached: after the finite leave schedule, the
    // room is left locally, without alarming the user.
    await act(async () => {
      for (const delay of [0, 250, 500, 1000, 2000]) {
        await timers.advance(delay);
        sockets.at(-1)?.drop();
        await flush();
      }
    });
    expect(status.textContent).toBe('You left the room.');
    expect(within(region).queryByRole('alert')).toBeNull();
    expect(timers.pendingCount).toBe(0);
  });

  it('says when the room session could not be recovered', async () => {
    const { region, socket, timers, sockets } = await createdRoom();
    act(() => {
      socket().drop();
    });
    await act(async () => {
      for (const delay of RECONNECT_DELAYS_MS) {
        await timers.advance(delay);
        sockets.at(-1)?.drop();
        await flush();
      }
    });
    expect(within(region).getByRole('alert').textContent).toBe(
      'Could not restore the room. Ask the host for a new invite or create a room.',
    );
    expect(within(region).getByRole('button', { name: 'Create room' })).toBeDefined();
  });

  it('leaves the room, drops the invite from the page, and keeps focus in the panel', async () => {
    const { region, socket, view } = await createdRoom();
    const leave = within(region).getByRole('button', { name: 'Leave room' });
    leave.focus();
    fireEvent.click(leave);
    act(() => {
      socket().deliver({ type: 'ROOM_LEFT', payload: {} });
    });
    expect(within(region).getByRole('status', { name: 'Room connection status' }).textContent).toBe(
      'You left the room.',
    );
    expect(view.container.innerHTML).not.toContain(SECRET);
    expect(view.container.innerHTML).not.toContain(ROOM_ID);
    expect(document.activeElement).toBe(within(region).getByRole('heading', { name: 'Room' }));
  });

  it('shuts the controller down when unmounted', async () => {
    const { view, socket } = await createdRoom();
    const current = socket();
    view.unmount();
    expect(current.closeCalls).toStrictEqual([1000]);
  });
});

describe('connection diagnostics', () => {
  async function connectedHost() {
    const harness = await createdRoom();
    act(() => {
      harness.socket().deliver({
        type: 'ROOM_PARTICIPANT_JOINED',
        payload: { participant: { participantId: GUEST_ID, role: 'guest' } },
      });
    });
    await act(flush);
    return establishHostPeer(harness);
  }

  async function establishHostPeer(harness: ReturnType<typeof setup>) {
    const pc = harness.connections.at(-1);
    if (pc === undefined) throw new Error('no connection');
    pc.stats = statsReport('relay', 'srflx', { relayProtocol: 'tcp' });
    await act(async () => {
      await pc.settle('createOffer');
      await pc.settle('setLocalDescription');
    });
    const offer = harness.socket().sent.at(-1);
    if (offer?.type !== 'RTC_OFFER' && offer?.type !== 'RTC_RECOVER')
      throw new Error('Missing current offer');
    const { negotiationId } = offer.payload;
    await act(async () => {
      harness.socket().deliver({
        type: 'RTC_ANSWER',
        payload: { negotiationId, sdp: 'v=0\r\n' },
      });
      await flush();
      await pc.settle('setRemoteDescription');
    });
    const channel = pc.channels[0];
    if (channel === undefined) throw new Error('no channel');
    const fromGuest = {
      sessionId: 'Q'.repeat(27) as SessionId,
      negotiationId,
      senderId: GUEST_ID,
      recipientId: HOST_ID,
    };
    await act(async () => {
      pc.connectionState = 'connected';
      pc.iceConnectionState = 'connected';
      channel.open();
      channel.receive(peerMessage('PEER_HELLO', fromGuest, 0));
      channel.receive(peerMessage('PEER_READY', fromGuest, 1));
      await flush();
    });
    return { ...harness, pc, channel, fromGuest };
  }

  function details(region: HTMLElement): HTMLDetailsElement {
    const summary = within(region).getByText('Connection diagnostics');
    const element = summary.closest('details');
    if (element === null) throw new Error('no details');
    return element;
  }

  it('remains collapsed by default and is available before and during a room', async () => {
    const harness = setup();
    expect(details(harness.region).open).toBe(false);
    harness.view.unmount();
    const room = await createdRoom();
    const section = details(room.region);
    expect(section.open).toBe(false);
    expect(within(section).getByText('No peer connection to describe yet.')).toBeDefined();
  });

  it('shows the selected path and safe fields, never an address or credential', async () => {
    const { region, pc } = await connectedHost();
    const section = details(region);
    const text = section.textContent;
    expect(text).toContain('TURN relay');
    expect(text).toContain('relay');
    expect(text).toContain('srflx');
    expect(text).toContain('UDP');
    expect(text).toContain('TCP');
    expect(text).toContain('1 of 4');
    expect(text).toContain('Not requested');
    expect(text).toContain('All');
    for (const value of [...STATS_ADDRESSES, SECRET, RESUME_SECRET, ROOM_ID, HOST_ID, GUEST_ID]) {
      expect(text).not.toContain(value);
    }
    expect(pc.getStatsCalls).toBe(1);
  });

  it('refreshes only when asked', async () => {
    const { region, pc, timers } = await connectedHost();
    await act(() => timers.advance(600_000));
    expect(pc.getStatsCalls).toBe(1);
    pc.stats = statsReport('host', 'host');
    await act(async () => {
      fireEvent.click(within(details(region)).getByRole('button', { name: 'Refresh diagnostics' }));
      await flush();
    });
    expect(pc.getStatsCalls).toBe(2);
    expect(details(region).textContent).toContain('Direct (not relayed)');
  });

  it('copies a summary of safe fields only', async () => {
    const copied: string[] = [];
    stubClipboard((text) => {
      copied.push(text);
      return Promise.resolve();
    });
    const { region } = await connectedHost();
    await act(async () => {
      fireEvent.click(within(details(region)).getByRole('button', { name: 'Copy diagnostics' }));
      await flush();
    });
    expect(copied).toHaveLength(1);
    const [text = ''] = copied;
    expect(text).toMatch(/^format=1\n/);
    expect(text).toContain('path=TURN_RELAY\n');
    expect(text).toContain('path_detail=udp\n');
    expect(text).toContain('negotiations=1\n');
    expect(text).toContain('membership=host\n');
    expect(text).toContain('peer=usable\n');
    expect(text).not.toMatch(/candidate type|relay protocol|Collected:/i);
    for (const value of [...STATS_ADDRESSES, SECRET, RESUME_SECRET, ROOM_ID, HOST_ID, GUEST_ID]) {
      expect(text).not.toContain(value);
    }
    expect(text).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
    expect(within(region).getByText('Copied the diagnostics.')).toBeDefined();
  });
  it('bounds and independently fences both clipboard surfaces on departure and a fresh room', async () => {
    const pending: { text: string; finish: () => void; deny: (reason: Error) => void }[] = [];
    const write = vi.fn(
      (text: string) =>
        new Promise<void>((finish, deny) => {
          pending.push({ text, finish, deny });
        }),
    );
    stubClipboard(write);
    const { region, socket, controller } = await connectedHost();
    const diagnostics = within(details(region)).getByRole('button', { name: 'Copy diagnostics' });
    const invite = within(region).getByRole('button', { name: 'Copy invite secret' });
    expect(write).toHaveBeenCalledTimes(0);
    for (let click = 0; click < 25; click += 1) {
      fireEvent.click(invite);
      fireEvent.click(diagnostics);
    }
    expect(write).toHaveBeenCalledTimes(2);
    expect(pending[0]?.text).toBe(SECRET);
    expect(pending[1]?.text).toContain('membership=host\n');
    expect(pending[1]?.text).not.toContain(SECRET);
    act(() => {
      socket().deliver({
        type: 'ROOM_PARTICIPANT_LEFT',
        payload: { participantId: GUEST_ID, reason: 'LEFT' },
      });
    });
    fireEvent.click(invite);
    fireEvent.click(diagnostics);
    expect(write).toHaveBeenCalledTimes(2);
    await act(async () => {
      pending[0]?.finish();
      pending[1]?.deny(new Error('synthetic rejected clipboard exception'));
      await flush();
    });
    expect(region.textContent).not.toMatch(
      /Copied the invite secret|Could not copy the diagnostics|synthetic rejected/,
    );
    fireEvent.click(diagnostics);
    expect(write).toHaveBeenCalledTimes(3);
    expect(pending[2]?.text).toContain('membership=waiting_host\n');
    act(() => {
      controller.shutdown();
    });
    fireEvent.click(within(region).getByRole('button', { name: 'Create room' }));
    await act(async () => {
      pending[2]?.finish();
      await flush();
    });
    expect(region.textContent).not.toContain('Copied the diagnostics.');
  });

  it.each(['peer failure', 'expiry', 'leave'] as const)(
    'discards stale clipboard completion after %s',
    async (boundary) => {
      const pending: (() => void)[] = [];
      const write = vi.fn(
        () =>
          new Promise<void>((finish) => {
            pending.push(finish);
          }),
      );
      stubClipboard(write);
      const { region, socket, controller, pc } = await connectedHost();
      fireEvent.click(within(details(region)).getByRole('button', { name: 'Copy diagnostics' }));
      fireEvent.click(within(region).getByRole('button', { name: 'Copy invite secret' }));
      expect(write).toHaveBeenCalledTimes(2);
      act(() => {
        if (boundary === 'peer failure') pc.setConnectionState('failed');
        else if (boundary === 'expiry')
          socket().deliver({ type: 'ROOM_CLOSED', payload: { reason: 'EXPIRED' } });
        else controller.leaveRoom();
      });
      await act(async () => {
        for (const finish of pending) finish();
        await flush();
      });
      expect(region.textContent).not.toContain('Copied the diagnostics.');
      expect(region.textContent).not.toContain('Copied the invite secret.');
      expect(write).toHaveBeenCalledTimes(2);
    },
  );

  it('maps a synchronous clipboard exception to fixed diagnostics feedback', async () => {
    stubClipboard(() => {
      throw new Error('private synthetic exception');
    });
    const { region, controller } = await connectedHost();
    const diagnostics = within(details(region)).getByRole('button', { name: 'Copy diagnostics' });
    fireEvent.click(diagnostics);
    expect(region.textContent).toContain('Could not copy the diagnostics.');
    expect(region.textContent).not.toContain('private synthetic exception');
    expect(controller.diagnosticReport()).toContain('last_failure=COPY_FAILED\n');
  });

  it('preserves the editable draft across busy, limit and transient refusal and clears it on terminal peer failure', async () => {
    const { region, controller, channel, pc } = await connectedHost();
    const text = within(region).getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
    const button = within(region).getByRole('button', { name: /^Send$/ });
    const feedback = () => region.querySelector('#room-chat-feedback')?.textContent;
    fireEvent.change(text, { target: { value: 'x\uD800' } });
    fireEvent.click(button);
    expect(feedback()).toBe('This message contains unsupported characters.');
    expect(controller.getSocialView().history).toHaveLength(0);
    const before = channel.sent.length;
    channel.bufferedAmount = 1;
    fireEvent.change(text, { target: { value: 'retry me' } });
    fireEvent.click(button);
    expect(feedback()).toBe('Connection busy. Try sending again.');
    expect(text.value).toBe('retry me');
    expect(channel.sent).toHaveLength(before);
    channel.bufferedAmount = 0;
    fireEvent.click(button);
    expect(feedback()).toBe('Handed to connection.');
    expect(text.value).toBe('');
    fireEvent.change(text, { target: { value: 'second' } });
    fireEvent.keyDown(text, { key: 'Enter' });
    fireEvent.change(text, { target: { value: 'limited' } });
    fireEvent.click(button);
    expect(feedback()).toBe('Give it a moment before sending again.');
    expect(text.value).toBe('limited');
    expect(channel.sent).toHaveLength(before + 2);
    expect(controller.diagnosticReport()).toContain('send_limits=1\n');
    act(() => {
      pc.setConnectionState('disconnected');
    });
    fireEvent.keyDown(text, { key: 'Enter' });
    expect(text.value).toBe('limited');
    expect(controller.getSocialView().history).toHaveLength(2);
    act(() => {
      pc.setConnectionState('connected');
    });
    // Terminal transport failure clears the old draft and only keeps paired history.
    act(() => {
      pc.setConnectionState('failed');
    });
    expect(text.value).toBe('');
    expect(feedback()).toBe('');
    expect(controller.getSocialView().history).toHaveLength(2);
  });

  it('reports a native send failure through peer recovery without appending or replaying', async () => {
    const { region, controller, channel } = await connectedHost();
    const text = within(region).getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
    const button = within(region).getByRole('button', { name: /^Send$/ });
    const send = vi.spyOn(channel, 'send').mockImplementationOnce(() => {
      throw new Error('synthetic native send failure');
    });
    fireEvent.change(text, { target: { value: 'native handoff refusal' } });
    fireEvent.click(button);
    expect(send).toHaveBeenCalledTimes(1);
    expect(text.value).toBe('');
    expect(controller.getSocialView().history).toHaveLength(0);
    expect(region.textContent).toContain('Recovering the peer connection…');
    expect(region.textContent).not.toMatch(/Handed to connection|synthetic native send failure/);
  });

  function holdVisualFrames() {
    const callbacks = new Map<number, FrameRequestCallback>();
    let id = 0;
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callbacks.set(++id, callback);
      return id;
    });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((frame) => {
      callbacks.delete(frame);
    });
    onTestFinished(() => {
      raf.mockRestore();
      cancel.mockRestore();
    });
    function takeFrame() {
      const first = callbacks.entries().next().value;
      if (first === undefined) throw new Error('No scheduled animation frame');
      const [frame, callback] = first;
      callbacks.delete(frame);
      return () => {
        callback(performance.now());
      };
    }
    return { callbacks, takeFrame, raf };
  }

  function activeReactions(region: HTMLElement) {
    return within(within(region).getByRole('list', { name: 'Active reactions' })).queryAllByRole(
      'listitem',
    );
  }

  it.each([
    [1499, 1],
    [1500, 0],
    [1501, 0],
  ])(
    'P4C-F01 projects a held reaction frame at %i ms with %i active reaction(s)',
    async (now, count) => {
      const { region, channel, fromGuest, timers } = await connectedHost();
      const frames = holdVisualFrames();
      act(() => {
        channel.receive(peerMessage('REACTION', { ...fromGuest, reaction: 'heart' }, 2));
      });
      expect(frames.callbacks.size).toBe(1);
      expect(timers.pendingDelays.filter((delay) => delay === 1500)).toHaveLength(1);
      // Keep native timer callbacks queued while the monotonic clock advances.
      timers.now = now;
      act(frames.takeFrame());
      expect(activeReactions(region)).toHaveLength(count);
      expect(frames.callbacks.size).toBe(0);
    },
  );

  it.each([500, 1100])(
    'P4C-F01 in-place recovery after %i ms cannot reinsert a reaction announcement',
    async (delay) => {
      const { region, channel, fromGuest, pc, timers } = await connectedHost();
      const frames = holdVisualFrames();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const activity = within(region).getByRole('status', { name: 'Reaction activity' });
      act(() => {
        channel.receive(peerMessage('REACTION', { ...fromGuest, reaction: 'heart' }, 2));
      });
      act(frames.takeFrame());
      act(() => {
        vi.advanceTimersByTime(0);
      });
      expect(activity.textContent).toBe('New reaction.');
      act(() => {
        pc.setConnectionState('disconnected');
      });
      expect(activity.textContent).toBe('');
      await act(() => timers.advance(delay));
      act(() => {
        vi.advanceTimersByTime(delay);
      });
      act(() => {
        pc.setConnectionState('connected');
      });
      expect(activity.textContent).toBe('');
      expect(activeReactions(region)).toHaveLength(0);
    },
  );

  it.each(['timer', 'chat', 'reaction', 'lifecycle'] as const)(
    'P4C-F01 expires the earlier reaction at equality when %s runs before the frame',
    async (first) => {
      const { region, channel, fromGuest, timers } = await connectedHost();
      const frames = holdVisualFrames();
      const schedule = vi.spyOn(timers, 'schedule');
      act(() => {
        channel.receive(peerMessage('REACTION', { ...fromGuest, reaction: 'heart' }, 2));
      });
      const oldExpiry = schedule.mock.calls[0]?.[1];
      if (oldExpiry === undefined) throw new Error('Missing owned expiry callback');
      if (first === 'timer') {
        await act(() => timers.advance(1500));
      } else {
        timers.now = 1500;
        act(() => {
          if (first === 'chat')
            channel.receive(peerMessage('CHAT', { ...fromGuest, text: 'at deadline' }, 3));
          if (first === 'reaction')
            channel.receive(peerMessage('REACTION', { ...fromGuest, reaction: 'laugh' }, 3));
          if (first === 'lifecycle') document.dispatchEvent(new Event('resume'));
        });
      }
      expect(frames.callbacks.size).toBe(1);
      act(frames.takeFrame());
      expect(activeReactions(region)).toHaveLength(first === 'reaction' ? 1 : 0);
      if (first === 'reaction') expect(activeReactions(region)[0]?.textContent).toContain('Laugh');
      if (first === 'chat') expect(within(region).getByText('at deadline')).toBeDefined();
      expect(timers.pendingDelays.filter((delay) => delay <= 1500)).toEqual(
        first === 'reaction' ? [1500] : [],
      );
      act(oldExpiry);
      expect(frames.callbacks.size).toBe(0);
      expect(frames.raf).toHaveBeenCalledTimes(1);
    },
  );

  it('P4C-F01 keeps staggered reaction deadlines and three rows with one timer', async () => {
    const { region, channel, fromGuest, controller, timers } = await connectedHost();
    const frames = holdVisualFrames();
    const reactions = ['heart', 'laugh', 'surprise'] as const;
    for (const [index, reaction] of reactions.entries()) {
      timers.now = index * 600;
      act(() => {
        channel.receive(peerMessage('REACTION', { ...fromGuest, reaction }, index + 2));
      });
      expect(timers.pendingDelays.filter((delay) => delay <= 1500)).toHaveLength(1);
    }
    expect(frames.callbacks.size).toBe(1);
    act(frames.takeFrame());
    expect(activeReactions(region)).toHaveLength(3);
    timers.now = 1300;
    act(() => {
      controller.social.sendReaction('thumbs_up');
    });
    act(frames.takeFrame());
    expect(activeReactions(region)).toHaveLength(3);
    expect(activeReactions(region).map((row) => row.textContent)).toEqual([
      expect.stringContaining('Laugh'),
      expect.stringContaining('Surprise'),
      expect.stringContaining('Thumbs up'),
    ]);
    await act(() => timers.advance(800));
    expect(frames.callbacks.size).toBe(1);
    act(frames.takeFrame());
    expect(activeReactions(region)).toHaveLength(2);
    expect(timers.pendingDelays.filter((delay) => delay <= 1500)).toEqual([600]);
  });

  it.each(['interruption', 'terminal peer', 'replacement', 'expiry', 'leave', 'shutdown'] as const)(
    'P4C-F01 fences already-dequeued frame and announcement work on %s',
    async (boundary) => {
      const harness = await connectedHost();
      const { region, channel, fromGuest, pc, timers, socket, controller } = harness;
      const frames = holdVisualFrames();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      const timeouts = vi.spyOn(window, 'setTimeout');
      onTestFinished(() => {
        timeouts.mockRestore();
        vi.useRealTimers();
      });
      const activity = within(region).getByRole('status', { name: 'Reaction activity' });
      const react = (sequence: number) => {
        channel.receive(peerMessage('REACTION', { ...fromGuest, reaction: 'heart' }, sequence));
      };
      act(() => {
        react(2);
      });
      act(frames.takeFrame());
      const oldTimeout = timeouts.mock.calls.at(-1)?.[0];
      if (typeof oldTimeout !== 'function') throw new Error('Missing reaction timeout');
      act(() => {
        react(3);
      });
      const oldFrame = frames.takeFrame();
      act(() => {
        switch (boundary) {
          case 'interruption':
            pc.setConnectionState('disconnected');
            break;
          case 'terminal peer':
            pc.setConnectionState('failed');
            break;
          case 'replacement':
            socket().deliver({
              type: 'ROOM_PARTICIPANT_LEFT',
              payload: { participantId: GUEST_ID, reason: 'LEFT' },
            });
            socket().deliver({
              type: 'ROOM_PARTICIPANT_JOINED',
              payload: {
                participant: { participantId: 'K'.repeat(16) as ParticipantId, role: 'guest' },
              },
            });
            break;
          case 'expiry':
            socket().deliver({ type: 'ROOM_CLOSED', payload: { reason: 'EXPIRED' } });
            break;
          case 'leave':
            controller.leaveRoom();
            break;
          case 'shutdown':
            controller.shutdown();
            break;
        }
      });
      if (boundary === 'interruption') {
        await act(() => timers.advance(400));
        act(() => {
          pc.setConnectionState('connected');
        });
      }
      if (boundary === 'terminal peer') {
        await act(() => timers.advance(HOST_RECOVERY_DELAY_MS));
        const fresh = await establishHostPeer(harness);
        expect(fresh.fromGuest.negotiationId).not.toBe(fromGuest.negotiationId);
        expect(controller.getSocialView().available).toBe(true);
      }
      act(oldFrame);
      act(() => {
        Reflect.apply(oldTimeout, undefined, []);
        vi.advanceTimersByTime(1001);
      });
      expect(activity.textContent).toBe('');
      expect(region.querySelectorAll('.room-reaction-activity li')).toHaveLength(0);
      expect(frames.callbacks.size).toBe(0);
    },
  );

  it('P4C-F01 retains the rate guard through repeated RTC interruptions while announcing current chat', async () => {
    const { region, channel, fromGuest, pc, timers } = await connectedHost();
    const frames = holdVisualFrames();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const timeouts = vi.spyOn(window, 'setTimeout');
    onTestFinished(() => {
      timeouts.mockRestore();
      vi.useRealTimers();
    });
    const reaction = within(region).getByRole('status', { name: 'Reaction activity' });
    const chat = within(region).getByRole('status', { name: 'Chat activity' });
    const receive = (sequence: number) => {
      channel.receive(peerMessage('REACTION', { ...fromGuest, reaction: 'heart' }, sequence));
    };
    act(() => {
      receive(2);
    });
    act(frames.takeFrame());
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(performance.now()).toBe(0);
    expect(reaction.textContent).toBe('New reaction.');
    act(() => {
      vi.advanceTimersByTime(100);
      receive(3);
    });
    act(frames.takeFrame());
    const obsolete = timeouts.mock.calls.at(-1)?.[0];
    if (typeof obsolete !== 'function') throw new Error('Missing deferred reaction announcement');

    act(() => {
      pc.setConnectionState('disconnected');
    });
    expect(reaction.textContent).toBe('');
    act(() => {
      channel.receive(peerMessage('CHAT', { ...fromGuest, text: 'during loss' }, 4));
    });
    act(frames.takeFrame());
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(chat.textContent).toBe('New chat activity.');
    expect(within(region).getByText('during loss')).toBeDefined();

    await act(() => timers.advance(1000));
    act(() => {
      pc.setConnectionState('connected');
      pc.setConnectionState('disconnected');
      pc.setConnectionState('connected');
      Reflect.apply(obsolete, undefined, []);
      receive(5);
    });
    act(frames.takeFrame());
    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(performance.now()).toBe(999);
    expect(reaction.textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(performance.now()).toBe(1000);
    expect(reaction.textContent).toBe('New reaction.');
  });

  it('coalesces current social publications and both live announcements at their ceilings', async () => {
    const { region, channel, fromGuest, socket, timers, controller } = await connectedHost();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    let scheduled: FrameRequestCallback | undefined;
    let frames = 0;
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      scheduled = callback;
      return ++frames;
    });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
      scheduled = undefined;
    });
    function publishFrame() {
      const callback = scheduled;
      scheduled = undefined;
      callback?.(performance.now());
    }
    onTestFinished(() => {
      raf.mockRestore();
      cancel.mockRestore();
      vi.useRealTimers();
    });
    const chatActivity = within(region).getByRole('status', { name: 'Chat activity' });
    const reactionActivity = within(region).getByRole('status', { name: 'Reaction activity' });
    act(() => {
      channel.receive(peerMessage('CHAT', { ...fromGuest, text: 'First' }, 2));
      channel.receive(peerMessage('CHAT', { ...fromGuest, text: 'Second' }, 3));
      channel.receive(peerMessage('REACTION', { ...fromGuest, reaction: 'heart' }, 4));
    });
    expect(raf).toHaveBeenCalledTimes(1);
    expect(chatActivity.textContent).toBe('');
    act(publishFrame);
    expect(region.querySelectorAll('.room-chat-log li')).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(20);
    });
    const chat = chatActivity.firstChild;
    const reaction = reactionActivity.firstChild;
    expect(chatActivity.textContent).toBe('New chat activity.');
    expect(reactionActivity.textContent).toBe('New reaction.');
    await act(() => timers.advance(1100));
    act(() => {
      channel.receive(peerMessage('CHAT', { ...fromGuest, text: 'Third' }, 5));
      channel.receive(peerMessage('REACTION', { ...fromGuest, reaction: 'surprise' }, 6));
    });
    expect(raf).toHaveBeenCalledTimes(2);
    act(publishFrame);
    act(() => {
      vi.advanceTimersByTime(950);
    });
    expect(chatActivity.firstChild).toBe(chat);
    expect(reactionActivity.firstChild).toBe(reaction);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(chatActivity.firstChild).not.toBe(chat);
    expect(reactionActivity.firstChild).not.toBe(reaction);
    act(() => {
      socket().deliver({
        type: 'ROOM_PARTICIPANT_LEFT',
        payload: { participantId: GUEST_ID, reason: 'LEFT' },
      });
    });
    act(() => {
      vi.advanceTimersByTime(1100);
    });
    expect(chatActivity.firstChild).not.toBe(chat);
    expect(reactionActivity.firstChild).not.toBe(reaction);
    expect(chatActivity.textContent).toBe('');
    expect(reactionActivity.textContent).toBe('');
    expect(region.querySelectorAll('.room-chat-log li')).toHaveLength(0);
    expect(controller.getSocialView().reactions).toHaveLength(0);
  });

  it('owns one social React subscription and releases it on room shutdown', async () => {
    const harness = setup();
    const { controller } = harness;
    const subscribe = controller.social.subscribe;
    let active = 0;
    let peak = 0;
    const spy = vi.spyOn(controller.social, 'subscribe').mockImplementation((listener) => {
      active += 1;
      peak = Math.max(peak, active);
      const unsubscribe = subscribe(listener);
      return () => {
        active -= 1;
        unsubscribe();
      };
    });
    await createdRoom(harness);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(active).toBe(1);
    act(() => {
      controller.shutdown();
    });
    expect(peak).toBe(1);
    expect(active).toBe(0);
  });
});
