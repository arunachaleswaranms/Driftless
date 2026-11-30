import { parsePeerMessage, REACTION_IDS } from '@driftless/protocol';
import type { RoomController } from '../../src/features/room/roomController.ts';
import type { SocialSendOutcome } from '../../src/features/room/socialAdmission.ts';

export type Role = 'host' | 'guest';
export type Profile = 'typical' | 'maximum';
export type Interruption = 'signaling' | 'rtc';
type Family = 'CHAT' | 'REACTION';
type Slot = { family: Family; due: number; ordinal: number };

export function socialSlots(role: Role, profile: Profile, duration: number): Slot[] {
  const host = role === 'host';
  const spacing =
    profile === 'typical' ? { CHAT: 5000, REACTION: 2000 } : { CHAT: 1000, REACTION: 1000 };
  const offsets = { CHAT: host ? 100 : 350, REACTION: host ? 600 : 850 };
  const slots: Slot[] = [];
  for (const family of ['CHAT', 'REACTION'] as const) {
    for (
      let due = offsets[family], ordinal = 0;
      due < duration;
      due += spacing[family], ordinal++
    ) {
      slots.push({ family, due, ordinal });
    }
  }
  return slots.sort((a, b) => a.due - b.due);
}

async function until(at: number): Promise<void> {
  const remaining = at - performance.now();
  if (remaining > 0)
    await new Promise<void>((resolve) => {
      setTimeout(resolve, Math.ceil(remaining));
    });
}

type Attempt = Omit<Slot, 'ordinal'> & {
  invoked: number | null;
  outcome: SocialSendOutcome | 'missed';
  sequence: number | null;
  localChatDelta: number;
};
type Receive = {
  family: Family;
  at: number;
  sequence: number;
  validContext: boolean;
  disposition: 'dispatched' | 'quota_drop' | 'interrupted_reaction' | 'unclassified';
};

function readFrame(encoded: unknown) {
  if (typeof encoded !== 'string') return undefined;
  const parsed = parsePeerMessage(encoded);
  return parsed.ok ? parsed.message : undefined;
}

// This observer exists only in the separately bundled loopback test entry.
export function loadedRecoveryObserver(room: RoomController, kind: Interruption) {
  const pc = window.rtcProbe.peerConnections[0];
  const channel = window.rtcProbe.channels[0];
  const video = document.querySelector('video');
  const hello = readFrame(window.rtcProbe.controlSends[0]?.text);
  const before = room.getState();
  const local = room.localSync.getState();
  const authority = room.localSync.playback.getState().authority;
  const social = room.social.getSnapshot();
  if (
    !pc ||
    !channel ||
    !video ||
    hello?.type !== 'PEER_HELLO' ||
    before.phase !== 'in-room' ||
    !before.peer ||
    !authority.active ||
    authority.mode !== 'playing' ||
    !local.localReadinessId ||
    !local.remoteReadinessId ||
    !social.available ||
    video.paused
  ) {
    throw new Error('Loaded recovery requires an authenticated, Ready, playing pair.');
  }
  const recovery = room.getDiagnostics().recovery;
  const firstSend = window.rtcProbe.controlSends.length;
  const receives: Receive[] = [];
  const transitions: { at: number; signaling: string; peer: string; remoteSignaling: string }[] =
    [];
  const attempts: Attempt[] = [];
  let start: number | null = null;
  let end: number | null = null;
  let reactionsAtInterrupt: number | null = null;
  let reactionsAfterInterrupt: number | null = null;
  let trigger: number | null = null;
  let pausedEvents = 0;
  let heldOpen: number | null = null;
  let abandoned: { at: number; code: number } | null = null;
  const invariants = {
    sameMedia: true,
    sameReady: true,
    sameAuthority: true,
    samePair: true,
    samePeer: true,
    noTerminalFailure: true,
    historyRetained: true,
  };

  const inspect = () => {
    const state = room.getState();
    const readiness = room.localSync.getState();
    const current = room.localSync.playback.getState().authority;
    const snapshot = room.social.getSnapshot();
    invariants.samePeer &&=
      window.rtcProbe.peerConnections.length === 1 &&
      window.rtcProbe.channels.length === 1 &&
      window.rtcProbe.peerConnections[0] === pc &&
      window.rtcProbe.channels[0] === channel &&
      state.phase === 'in-room' &&
      state.peer?.participantId === beforePeer &&
      channel.readyState === 'open';
    invariants.sameMedia &&=
      readiness.local?.selectionId === local.local?.selectionId &&
      readiness.remote?.selectionId === local.remote?.selectionId;
    invariants.sameReady &&=
      readiness.localReady &&
      readiness.remoteReady &&
      readiness.localReadinessId === local.localReadinessId &&
      readiness.remoteReadinessId === local.remoteReadinessId;
    invariants.sameAuthority &&=
      current.active &&
      current.mode === authority.mode &&
      current.revision === authority.revision &&
      current.positionMs === authority.positionMs;
    invariants.samePair &&= snapshot.pairGeneration === social.pairGeneration;
    invariants.noTerminalFailure &&= state.phase === 'in-room' && state.peer?.failure === null;
    invariants.historyRetained &&= social.history.every(
      (entry, index) => entry === snapshot.history[index],
    );
  };

  const beforePeer = before.peer.participantId;
  const observe = () => {
    inspect();
    const state = room.getState();
    if (state.phase !== 'in-room' || !state.peer) return;
    const last = transitions.at(-1);
    if (
      state.signaling !== last?.signaling ||
      state.peer.connection !== last.peer ||
      state.peer.signaling !== last.remoteSignaling
    ) {
      if (transitions.length === 16) throw new Error('Unexpected recovery transitions.');
      transitions.push({
        at: performance.now(),
        signaling: state.signaling,
        peer: state.peer.connection,
        remoteSignaling: state.peer.signaling,
      });
    }
  };

  // Observe existing handlers, preserving the order and the original event.
  const deliver = channel.onmessage;
  if (!deliver) throw new Error('Current peer receive callback unavailable.');
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const message = readFrame(event.data);
    if (message?.type !== 'CHAT' && message?.type !== 'REACTION') {
      deliver.call(channel, event);
      return;
    }
    const at = performance.now();
    const family = message.type;
    const drops = room.social.getSnapshot().quotaDrops[family];
    const dispatched = window.phase4bDispatches[family];
    const state = room.getState();
    deliver.call(channel, event);
    if (receives.length === 32) throw new Error('Unexpected social receive volume.');
    receives.push({
      family,
      at,
      sequence: message.sequence,
      validContext:
        message.payload.negotiationId === hello.payload.negotiationId &&
        message.payload.sessionId === hello.payload.sessionId &&
        message.payload.senderId === hello.payload.recipientId &&
        message.payload.recipientId === hello.payload.senderId,
      disposition:
        window.phase4bDispatches[family] === dispatched + 1
          ? 'dispatched'
          : room.social.getSnapshot().quotaDrops[family] === drops + 1
            ? 'quota_drop'
            : family === 'REACTION' &&
                state.phase === 'in-room' &&
                state.peer?.connection === 'interrupted'
              ? 'interrupted_reaction'
              : 'unclassified',
    });
    inspect();
  };

  const pause = () => {
    pausedEvents++;
  };
  video.addEventListener('pause', pause);
  const remove = [
    room.subscribe(observe),
    room.localSync.subscribe(inspect),
    room.localSync.playback.subscribe(inspect),
  ];
  observe();

  const grace = new Set<number>();
  let graceScheduled = 0;
  let graceCancelled = 0;
  const nativeState = (state: 'connected' | 'disconnected') => {
    const browser: Window = window;
    const schedule = Reflect.get(browser, 'setTimeout');
    const cancel = Reflect.get(browser, 'clearTimeout');
    browser.setTimeout = (handler: TimerHandler, delay?: number, ...args: unknown[]) => {
      const handle = schedule.call(browser, handler, delay, ...args);
      if (delay === 5000) {
        grace.add(handle);
        graceScheduled++;
      }
      return handle;
    };
    browser.clearTimeout = (handle?: number) => {
      if (handle !== undefined && grace.delete(handle)) graceCancelled++;
      cancel.call(browser, handle);
    };
    try {
      Object.defineProperty(pc, 'connectionState', { configurable: true, value: state });
      pc.dispatchEvent(new Event('connectionstatechange'));
      // A second native notification must leave exactly one grace owner.
      if (state === 'disconnected') pc.dispatchEvent(new Event('connectionstatechange'));
    } finally {
      browser.setTimeout = schedule;
      browser.clearTimeout = cancel;
      if (state === 'connected') Reflect.deleteProperty(pc, 'connectionState');
    }
  };

  return {
    async run(at: number, duration: number, slots: Slot[]) {
      await until(at);
      start = performance.now();
      for (const { family, due, ordinal } of slots) {
        await until(at + due);
        const invoked = performance.now();
        if (invoked >= at + duration || invoked - (at + due) > 100) {
          attempts.push({
            family,
            due,
            invoked: null,
            outcome: 'missed',
            sequence: null,
            localChatDelta: 0,
          });
          continue;
        }
        const old = room.social
          .getSnapshot()
          .history.filter(({ direction }) => direction === 'local').length;
        const sendCount = window.rtcProbe.controlSends.length;
        const outcome =
          family === 'CHAT'
            ? room.social.sendChat('"'.repeat(320))
            : room.social.sendReaction(REACTION_IDS[ordinal % REACTION_IDS.length] ?? 'thumbs_up');
        const newFrames = window.rtcProbe.controlSends.slice(sendCount);
        const frame = readFrame(newFrames[0]?.text);
        if (
          outcome === 'handed_off'
            ? newFrames.length !== 1 || frame?.type !== family
            : newFrames.length !== 0
        ) {
          throw new Error('Intent and native send accounting diverged.');
        }
        const current = room.social
          .getSnapshot()
          .history.filter(({ direction }) => direction === 'local').length;
        attempts.push({
          family,
          due,
          invoked,
          outcome,
          sequence: frame?.sequence ?? null,
          localChatDelta: current - old,
        });
        inspect();
      }
      await until(at + duration);
      end = performance.now();
    },

    async interrupt(at: number, restore?: number) {
      await until(at);
      reactionsAtInterrupt = room.social.getSnapshot().reactions.length;
      trigger = performance.now();
      if (kind === 'signaling') {
        const socket = window.rtcProbe.sockets.at(-1);
        if (!socket) throw new Error('Current signaling socket unavailable.');
        const ObservedSocket = window.WebSocket;
        // Let one real replacement socket upgrade, but hold its open delivery
        // at the browser callback boundary until the existing attempt expires.
        window.WebSocket = class HeldResumeSocket extends ObservedSocket {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            window.WebSocket = ObservedSocket;
            this.addEventListener(
              'open',
              (event) => {
                heldOpen = performance.now();
                event.stopImmediatePropagation();
              },
              { once: true },
            );
            this.addEventListener(
              'close',
              (event) => {
                abandoned = { at: performance.now(), code: event.code };
              },
              { once: true },
            );
          }
        };
        socket.close(4000, 'test: connection lost');
        return;
      }
      if (restore === undefined) throw new Error('RTC recovery boundary unavailable.');
      nativeState('disconnected');
      reactionsAfterInterrupt = room.social.getSnapshot().reactions.length;
      await until(restore);
      nativeState('connected');
    },

    read() {
      inspect();
      const frames = window.rtcProbe.controlSends
        .slice(firstSend - 1)
        .map(({ text }) => readFrame(text));
      const current = room.getDiagnostics().recovery;
      return {
        start,
        end,
        trigger,
        transitions,
        attempts,
        receives,
        invariants,
        sameNegotiation: frames.every(
          (frame) => frame?.payload.negotiationId === hello.payload.negotiationId,
        ),
        consecutive: frames.every(
          (frame, index) =>
            index === 0 || frame?.sequence === (frames[index - 1]?.sequence ?? -1) + 1,
        ),
        sentSocial: frames
          .slice(1)
          .filter((frame) => frame?.type === 'CHAT' || frame?.type === 'REACTION').length,
        signaling: { heldOpen, abandoned, sockets: window.rtcProbe.sockets.length },
        pausedEvents,
        playing: !video.paused,
        revision: authority.revision,
        peerGeneration: window.rtcProbe.peerConnections.indexOf(pc) + 1,
        pairGeneration: room.social.getSnapshot().pairGeneration,
        depth: { scheduled: graceScheduled, cancelled: graceCancelled, current: grace.size },
        reactionsAtInterrupt,
        reactionsAfterInterrupt,
        sessionsLost: current.sessionsLost - recovery.sessionsLost,
        transientRecoveries: current.transientRecovered - recovery.transientRecovered,
        heartbeatTimers: room.localSync.playback.continuous.getState().timerCount,
      };
    },

    dispose() {
      if (channel.onmessage !== deliver && channel.readyState === 'open')
        channel.onmessage = deliver;
      for (const unsubscribe of remove) unsubscribe();
      video.removeEventListener('pause', pause);
    },
  };
}

declare global {
  interface Window {
    phase4bLoaded: ReturnType<typeof loadedRecoveryObserver>;
    startPhase4bLoaded: (kind: Interruption) => void;
  }
}
