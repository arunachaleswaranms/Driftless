import type { ParticipantId, ReactionId, SessionId } from '@driftless/protocol';
import { expect, it } from 'vitest';
import { FakeTimers } from '../../test/room.ts';
import { SocialController } from './socialController.ts';
import type { SocialSendOutcome } from './socialAdmission.ts';

const pair = {
  sessionId: 'A'.repeat(27) as SessionId,
  hostId: 'H'.repeat(16) as ParticipantId,
  guestId: 'G'.repeat(16) as ParticipantId,
};

function setup() {
  const timers = new FakeTimers();
  let now = 0;
  let outcome: SocialSendOutcome = 'handed_off';
  const social = new SocialController(() => now, timers);
  social.setPair(pair);
  social.bind(() => outcome);
  return {
    timers,
    social,
    advance: async (elapsed: number) => {
      now += elapsed;
      await timers.advance(elapsed);
    },
    observeTime: (time: number) => {
      now = time;
    },
    setOutcome: (result: SocialSendOutcome) => {
      outcome = result;
    },
  };
}

it('normalizes local CRLF and CR and preserves bidirectional insertion order', () => {
  const { social } = setup();
  expect(social.getSnapshot().history).toEqual([]);
  expect(social.sendChat('  alpha\r\nbeta\rgamma')).toBe('handed_off');
  social.receive({ type: 'CHAT', payload: { text: '🙂' } });
  expect(social.getSnapshot().history).toEqual([
    { direction: 'local', text: '  alpha\nbeta\ngamma' },
    { direction: 'remote', text: '🙂' },
  ]);
  expect(social.getSnapshot().historyBytes).toBe(22);
});

it('keeps the newest 50 entries at the 16,000-byte ceiling with immutable snapshots', () => {
  const { social } = setup();
  for (let index = 0; index < 50; index += 1) {
    expect(social.sendChat(String(index).padEnd(320, 'x'))).toBe('handed_off');
  }
  const previous = social.getSnapshot();
  expect([previous.history.length, previous.historyBytes]).toEqual([50, 16_000]);
  expect(social.getSnapshot()).toBe(previous);
  expect(Object.isFrozen(previous.history[0])).toBe(true);
  expect(Object.isFrozen(previous.history)).toBe(true);
  for (let index = 50; index < 70; index += 1) {
    social.receive({ type: 'CHAT', payload: { text: '🙂'.repeat(80) } });
    const snapshot = social.getSnapshot();
    expect([snapshot.history.length, snapshot.historyBytes]).toEqual([50, 16_000]);
  }
  expect(social.getSnapshot().history[0]?.text).toBe('20'.padEnd(320, 'x'));
  expect(previous.history[0]?.text).toBe('0'.padEnd(320, 'x'));
});

it.each(['busy', 'limited', 'unavailable', 'native_failure'] as const)(
  'a %s result creates no local content',
  (outcome) => {
    const { social, setOutcome } = setup();
    setOutcome(outcome);
    expect(social.sendChat('safe fixture')).toBe(outcome);
    expect(social.getSnapshot().history).toEqual([]);
    expect(social.getSnapshot().lastOutcome).toBe(outcome);
  },
);

it('evicts the fourth reaction and has one timer with a strict equality boundary', async () => {
  const { social, timers, advance } = setup();
  expect(social.sendReaction('other' as ReactionId)).toBe('invalid');
  for (const reaction of ['thumbs_up', 'heart', 'laugh', 'surprise'] as const) {
    expect(social.sendReaction(reaction)).toBe('handed_off');
    expect(timers.pendingDelays).toHaveLength(1);
  }
  expect(social.getSnapshot().reactions.map(({ reaction }) => reaction)).toEqual([
    'heart',
    'laugh',
    'surprise',
  ]);
  await advance(1499);
  expect(social.getSnapshot().reactions).toHaveLength(3);
  await advance(1);
  expect(social.getSnapshot().reactions).toEqual([]);
  expect(timers.pendingDelays).toEqual([]);
});

it('observes expiry before delayed callbacks and clears ownership on interruption and replacement', () => {
  const { social, timers, observeTime } = setup();
  social.sendReaction('heart');
  observeTime(1500);
  expect(social.getSnapshot().reactions).toEqual([]);
  expect(timers.pendingDelays).toEqual([]);
  social.sendReaction('laugh');
  social.sendChat('before interruption');
  social.interrupt(true);
  expect(social.sendChat('while interrupted')).toBe('unavailable');
  social.receive({ type: 'REACTION', payload: { reaction: 'surprise' } });
  social.receive({ type: 'CHAT', payload: { text: 'received during interruption' } });
  expect(social.getSnapshot().history).toHaveLength(2);
  expect(social.getSnapshot().reactions).toEqual([]);
  expect(timers.pendingDelays).toEqual([]);
  social.detach();
  expect(social.setPair(pair)).toBe(false);
  expect(social.getSnapshot().history).toHaveLength(2);
  const generation = social.getSnapshot().pairGeneration;
  social.setPair(undefined);
  social.setPair({ ...pair, guestId: 'J'.repeat(16) as ParticipantId });
  expect(social.getSnapshot()).toMatchObject({
    available: false,
    history: [],
    historyBytes: 0,
    pairGeneration: generation + 2,
  });
});
