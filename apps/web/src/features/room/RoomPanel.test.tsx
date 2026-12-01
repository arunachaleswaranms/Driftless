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
import { RECONNECT_DELAYS_MS } from './reconnectSchedule.ts';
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
    createNegotiationId: () => 'N'.repeat(24) as NegotiationId,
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
    const pc = harness.connections[0];
    if (pc === undefined) throw new Error('no connection');
    pc.stats = statsReport('relay', 'srflx', { relayProtocol: 'tcp' });
    await act(async () => {
      await pc.settle('createOffer');
      await pc.settle('setLocalDescription');
    });
    const negotiationId = 'N'.repeat(24) as NegotiationId;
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
