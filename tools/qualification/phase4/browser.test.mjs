import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { installObserver } from './browser.mjs';
import { mediaStatus } from './continuity.mjs';
import { bracket, collectorInterval, OFFSETS, REACTIONS, timeline } from './timing.mjs';

function fixture(heartbeat = false) {
  const bounds = timeline(0, 4);
  const window = new EventTarget();
  let now = 14000;
  let membership = {
    phase: 'in-room',
    role: 'host',
    signaling: 'connected',
    participantId: 'local',
    peer: { participantId: 'remote', signaling: 'connected', connection: 'connected' },
  };
  const sync = {
    localReady: true,
    remoteReady: true,
    localReadinessId: 'a',
    remoteReadinessId: 'b',
    connected: true,
    peerMatched: true,
    local: { playback: 'ready' },
  };
  let social = {
    history: [],
    reactions: [],
    quotaDrops: { CHAT: 0, REACTION: 0 },
    pairGeneration: 1,
    available: true,
  };
  const authority = { mode: 'paused', active: true, revision: 1 };
  class Media extends EventTarget {
    pause() {
      this.paused = true;
    }
  }
  const video = Object.assign(new Media(), {
    currentSrc: 'blob:fixture',
    paused: true,
    ended: false,
    playbackRate: 1,
    readyState: 4,
  });
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  document.querySelectorAll = (selector) => (selector === 'video' ? [video] : []);
  document.querySelector = (selector) =>
    ({
      video,
      '[aria-label="Room connection status"]': {
        textContent: 'Connected to the other participant.',
      },
      'section[aria-labelledby="room-heading"]': {
        __reactFiber$fixture: { memoizedProps: { controller } },
      },
    })[selector];
  const data = (type, sequence, incoming = false) =>
    JSON.stringify({
      protocolVersion: 2,
      type,
      sequence,
      payload: {
        sessionId: 'session',
        negotiationId: 'generation',
        senderId: incoming ? 'remote' : 'local',
        recipientId: incoming ? 'local' : 'remote',
      },
    });
  const subscribe = () => () => {};
  const calls = [];
  let sendFails = false;
  let sendBusy = false;
  let losses = 0;
  let loss;
  class Channel {
    label = 'driftless-control';
    ordered = true;
    maxPacketLifeTime = null;
    maxRetransmits = null;
    readyState = 'open';
    bufferedAmount = 0;
    get onmessage() {
      return this.handler;
    }
    set onmessage(callback) {
      this.handler = callback;
    }
    send(frame) {
      if (sendFails) throw new Error('native test exception');
      this.bufferedAmount = frame.length;
    }
  }
  const native = Channel.prototype.send;
  const deliver = Object.getOwnPropertyDescriptor(Channel.prototype, 'onmessage').set;
  const channel = new Channel();
  const handshake = () => {
    channel.send(data('PEER_READY', 1));
    channel.onmessage({ data: data('PEER_READY', 1, true) });
  };
  const intent = (type, value) => {
    if (sendBusy) return 'busy';
    const id = calls.push({ type, value }) + 1;
    try {
      channel.send(data(type, id));
      return 'handed_off';
    } catch {
      return 'native_failure';
    }
  };
  const controller = {
    getState: () => membership,
    getRoomView: () => {},
    getSocialView: () => social,
    canPresentRoom: () => true,
    getDiagnostics: () => ({
      dataChannel: 'open',
      recovery: { sessionsLost: losses, lastLoss: loss ? { failure: loss } : null },
    }),
    subscribe,
    localSync: {
      getState: () => sync,
      subscribe,
      playback: { getState: () => ({ authority }), subscribe },
    },
    social: {
      sendChat: (value) => intent('CHAT', value),
      sendReaction: (value) => intent('REACTION', value),
    },
  };
  const sandbox = {
    window,
    document,
    RTCDataChannel: Channel,
    HTMLMediaElement: Media,
    TextEncoder,
    performance: { now: () => now },
    addEventListener() {},
    removeEventListener() {},
    ...(heartbeat ? { setInterval: () => 1, clearInterval() {} } : {}),
  };
  runInNewContext(
    `(${installObserver.toString()})(${JSON.stringify({ offsets: OFFSETS, reactions: REACTIONS })});`,
    sandbox,
  );
  const observer = window.__driftlessPhase4Measurement;
  channel.onmessage = ({ data }) => {
    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (parsed.payload.senderId !== 'remote') return;
    const type = parsed.type;
    const n = parsed.sequence;
    if (n === 20) {
      social = {
        ...social,
        quotaDrops: { ...social.quotaDrops, CHAT: social.quotaDrops.CHAT + 1 },
      };
    } else if (n === 22) {
      losses++;
      loss = 'application_rate_limit';
    } else if (n !== 21 && ['CHAT', 'REACTION'].includes(type)) {
      // Remote entries are replaced synchronously, even when the content is
      // identical or the oldest entry is evicted between observations.
      const field = type === 'CHAT' ? 'history' : 'reactions';
      social = { ...social, [field]: [{ direction: 'remote', text: 'same' }] };
    }
  };
  observer.state();
  handshake();
  assert.equal(observer.baseline(), true);
  channel.send(data('PLAY', 2));
  video.paused = false;
  authority.mode = 'playing';
  authority.revision = 2;
  assert.equal(observer.arm(bounds), true);
  const clock = bracket(10000, 10040, observer.readClock());
  assert.equal(observer.acceptClock(clock), true);
  return {
    observer,
    calls,
    clock,
    bounds,
    channel,
    restore: () =>
      Channel.prototype.send === native &&
      Object.getOwnPropertyDescriptor(Channel.prototype, 'onmessage').set === deliver,
    now: (value) => {
      now = value;
    },
    sendFails: () => {
      sendFails = true;
    },
    sendBusy: () => {
      sendBusy = true;
    },
    receive: (type, id) => channel.onmessage({ data: data(type, id, true) }),
    invalid: () => channel.onmessage({ data: 'invalid' }),
    stale: () => channel.onmessage({ data: data('CHAT', 24, false) }),
    interrupt: () => {
      social = { ...social, interrupted: true, available: false };
    },
    changeOwner: () => {
      membership = { ...membership, participantId: 'replaced' };
    },
    pause: () => video.pause(),
    pauseWithoutCallback: () => Media.prototype.pause.call(video),
    emit: (kind, at = now) => {
      const event = new Event(kind);
      Object.defineProperty(event, 'timeStamp', { value: at });
      video.dispatchEvent(event);
    },
  };
}

test('page independently rejects early, late, duplicate and stale generation intents', () => {
  const x = fixture();
  x.now(14109.999);
  assert.equal(x.observer.invoke(0, x.clock).miss, 'early');
  x.now(14110);
  assert.equal(x.observer.invoke(0, x.clock).miss, 'duplicate_or_slot');
  x.now(14650);
  const outcome = x.observer.invoke(2, x.clock);
  assert.equal(outcome.outcome, 'handed_off');
  assert.equal(outcome.nativeCalls, 1);
  assert.deepEqual(x.calls, [{ type: 'REACTION', value: 'thumbs_up' }]);
  x.now(15150.001);
  assert.equal(x.observer.invoke(4, x.clock).miss, 'late');
  x.changeOwner();
  assert.equal(x.observer.invoke(6, x.clock).miss, 'owner');
  assert.equal(x.calls.length, 1);
  x.observer.dispose();
  x.observer.dispose();
  assert.equal(x.restore(), true);
});

test('typed maximum chat reaches native send exactly once, and native exception is distinct', () => {
  const x = fixture();
  x.now(14110);
  const success = x.observer.invoke(0, x.clock);
  assert.equal(success.outcome, 'handed_off');
  assert.equal(x.calls[0].value, '"'.repeat(320));
  x.sendFails();
  x.now(14610);
  const failure = x.observer.invoke(2, x.clock);
  assert.equal(failure.outcome, 'native_failure');
  assert.equal(failure.sequence, null);
  assert.equal(failure.nativeCalls, 1);
  assert.ok(x.observer.drain().bufferReads > 0);
  x.observer.dispose();
});

test('native event, identical dispatches, quota drop and suppressed arrival are distinct', () => {
  const x = fixture();
  x.now(14130);
  x.receive('CHAT', 5);
  x.receive('CHAT', 6);
  x.receive('REACTION', 7);
  x.receive('REACTION', 8);
  x.receive('CHAT', 20);
  x.receive('CHAT', 21);
  x.emit('pause');
  x.emit('playing');
  const evidence = JSON.parse(JSON.stringify(x.observer.drain()));
  assert.deepEqual(
    evidence.receipts.map(({ sequence, disposition }) => [sequence, disposition]),
    [
      [5, 'dispatched'],
      [6, 'dispatched'],
      [7, 'dispatched'],
      [8, 'dispatched'],
      [20, 'quota_dropped'],
    ],
  );
  assert.deepEqual(
    evidence.anomalies.map(({ kind }) => kind),
    ['unattributed_receive'],
  );
  assert.deepEqual(
    evidence.mediaEvents.map(({ kind }) => kind),
    ['pause', 'playing'],
  );
  assert.equal(x.observer.drain().receipts.length, 0);
  x.observer.dispose();
});

test('receiver keeps refusal, suppression, invalid context, invalid frame and duplicate distinct', () => {
  const x = fixture();
  x.now(14135);
  x.receive('CHAT', 5);
  x.receive('CHAT', 5);
  x.invalid();
  x.stale();
  x.interrupt();
  x.receive('REACTION', 21);
  x.receive('CHAT', 22);
  const evidence = x.observer.drain();
  assert.deepEqual(JSON.parse(JSON.stringify(evidence.receipts.map((item) => item.disposition))), [
    'dispatched',
    'interrupted',
    'aggregate_refused',
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(evidence.anomalies.map((item) => item.kind))), [
    'duplicate_receive',
    'invalid_receive',
    'unexpected_context',
  ]);
});

test('busy has zero native handoffs; a thrown native send owns precisely one call', () => {
  const x = fixture();
  x.now(14130);
  x.sendBusy();
  const result = x.observer.invoke(0, x.clock);
  assert.equal(result.outcome, 'busy');
  assert.equal(result.nativeCalls, 0);
  assert.equal(result.sequence, null);
});

test('page seal requires clock coverage through T2 and freezes the cutoff-qualified read', () => {
  const x = fixture();
  x.now(22890);
  x.receive('CHAT', 5);
  x.emit('pause');
  x.now(23000);
  assert.equal(x.observer.seal(), null);
  x.receive('CHAT', 6); // This event straddles the cutoff.
  x.now(23050);
  x.receive('CHAT', 7); // Conclusively after the cutoff.
  const sealed = x.observer.seal();
  assert.equal(sealed.state, null);
  assert.deepEqual(
    JSON.parse(JSON.stringify(sealed.receipts.map((item) => item.sequence))),
    [5, 6],
  );
  assert.equal(Object.isFrozen(sealed.receipts), true);
  assert.equal(Object.isFrozen(sealed.receipts[0]), true);
  x.emit('playing');
  x.receive('CHAT', 8);
  assert.equal(x.observer.seal(), sealed);
  assert.equal(x.observer.drain(), null);
  assert.equal(sealed.mediaEvents.length, 1);
});

test('expired calibration cannot backfill unresolved drain evidence', () => {
  const x = fixture();
  x.now(24100);
  x.receive('CHAT', 5);
  assert.equal(x.observer.seal(), null);
  assert.equal(x.observer.drain().receipts[0].clock, null);
});

test('a synchronous pause keeps its pre-T1 bracket when the callback follows recalibration', () => {
  const x = fixture();
  x.now(17900);
  x.pause();
  x.now(18000);
  const replacement = bracket(14000, 14010, x.observer.readClock(), x.clock);
  assert.equal(x.observer.acceptClock(replacement), true);
  x.now(18100);
  x.emit('pause');
  const [event] = x.observer.drain().mediaEvents;
  assert.equal(event.clock, x.clock.a);
  const bound = collectorInterval(event.first, event.last, x.clock);
  assert.ok(bound.last < x.bounds.t1);
  assert.equal(mediaStatus(event, bound, x.bounds, 0), 'FAIL');
});

test('suspension through T2 and unresolved lifecycle timing prevent healthy continuity', () => {
  const x = fixture(true);
  x.now(23050);
  x.emit('pause', Number.MAX_SAFE_INTEGER);
  const sealed = x.observer.seal();
  const classify = (event) =>
    mediaStatus(event, collectorInterval(event.first, event.last, x.clock), x.bounds, 0);
  assert.equal(classify(sealed.mediaEvents.find(({ kind }) => kind === 'heartbeat_gap')), 'GAP');
  assert.equal(classify(sealed.mediaEvents.find(({ kind }) => kind === 'pause')), 'GAP');
  x.emit('pause');
  assert.equal(x.observer.seal(), sealed);
  x.observer.dispose();
  assert.equal(x.restore(), true);
});

test('a final adverse state without a delivered event remains GAP', () => {
  const x = fixture();
  x.now(22920);
  x.pauseWithoutCallback();
  x.now(23050);
  const sealed = x.observer.seal();
  const event = sealed.mediaEvents.find(({ kind }) => kind === 'unresolved_state');
  assert.equal(mediaStatus(event, null, x.bounds, 0), 'GAP');
  assert.equal(x.observer.seal(), sealed);
});
