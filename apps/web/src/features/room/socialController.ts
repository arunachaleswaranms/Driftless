import {
  MAX_CHAT_TEXT_BYTES,
  REACTION_IDS,
  isChatText,
  utf8ByteLength,
  type ParticipantId,
  type ReactionId,
  type SessionId,
  type SocialBody,
} from '@driftless/protocol';
import type { Cancel, Timers } from './reconnectSchedule.ts';
import type { SocialSendOutcome } from './socialAdmission.ts';

const MAX_CHAT_ENTRIES = 50;
const MAX_HISTORY_BYTES = 16_000;
const MAX_ACTIVE_REACTIONS = 3;
const REACTION_LIFETIME_MS = 1500;
type Direction = 'local' | 'remote';
type FamilyCounts = Readonly<Record<SocialBody['type'], number>>;
type Pair = {
  readonly sessionId: SessionId;
  readonly hostId: ParticipantId;
  readonly guestId: ParticipantId;
};
type ChatEntry = { readonly direction: Direction; readonly text: string };
type ReactionEntry = { readonly direction: Direction; readonly reaction: ReactionId };

export interface SocialSnapshot {
  readonly available: boolean;
  readonly interrupted: boolean;
  readonly pairGeneration: number;
  readonly draftGeneration: number;
  /** Reaction announcement ownership also ends on transient interruption. */
  readonly reactionGeneration: number;
  readonly history: readonly ChatEntry[];
  readonly historyBytes: number;
  readonly reactions: readonly ReactionEntry[];
  readonly lastOutcome: SocialSendOutcome | null;
  readonly quotaDrops: FamilyCounts;
}

export interface SocialIntents {
  readonly sendChat: (text: string) => SocialSendOutcome;
  readonly sendReaction: (reaction: ReactionId) => SocialSendOutcome;
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => SocialSnapshot;
}

const EMPTY = (
  pairGeneration: number,
  draftGeneration: number,
  reactionGeneration: number,
): SocialSnapshot =>
  Object.freeze({
    available: false,
    interrupted: false,
    pairGeneration,
    draftGeneration,
    reactionGeneration,
    history: Object.freeze([]),
    historyBytes: 0,
    reactions: Object.freeze([]),
    lastOutcome: null,
    quotaDrops: Object.freeze({ CHAT: 0, REACTION: 0 }),
  });

type Transport = (body: SocialBody) => SocialSendOutcome;

/** One local conversation, with no dependency on media or signaling transport. */
export class SocialController implements SocialIntents {
  readonly #clock: () => number;
  readonly #timers: Timers;
  readonly #listeners = new Set<() => void>();
  #pair: Pair | undefined;
  #transport: Transport | undefined;
  #interrupted = false;
  #snapshot = EMPTY(0, 0, 0);
  #deadlines: number[] = [];
  #cancelExpiry: Cancel | undefined;
  #lastTime = 0;

  constructor(clock: () => number, timers: Timers) {
    this.#clock = clock;
    this.#timers = timers;
  }

  setPair(pair: Pair | undefined): boolean {
    if (
      pair?.sessionId === this.#pair?.sessionId &&
      pair?.hostId === this.#pair?.hostId &&
      pair?.guestId === this.#pair?.guestId
    ) {
      return false;
    }
    this.#pair = pair;
    this.clearContent(this.#snapshot.pairGeneration + 1);
    return true;
  }

  clearContent(generation = this.#snapshot.pairGeneration): void {
    this.#transport = undefined;
    this.#interrupted = false;
    this.#resetReactions();
    this.#publish(
      EMPTY(generation, this.#snapshot.draftGeneration + 1, this.#snapshot.reactionGeneration + 1),
    );
  }

  bind(transport: Transport, interrupted = false): void {
    if (this.#pair === undefined) return;
    this.#transport = transport;
    this.#interrupted = interrupted;
    this.#update({ available: !interrupted, interrupted, lastOutcome: null });
  }

  detach(): void {
    if (this.#transport === undefined) return;
    this.#transport = undefined;
    this.#interrupted = false;
    this.#resetReactions();
    this.#update({
      available: false,
      interrupted: false,
      draftGeneration: this.#snapshot.draftGeneration + 1,
      reactionGeneration: this.#snapshot.reactionGeneration + 1,
      reactions: Object.freeze([]),
      lastOutcome: null,
    });
  }

  interrupt(interrupted: boolean): void {
    if (this.#transport === undefined || this.#interrupted === interrupted) return;
    this.#interrupted = interrupted;
    this.#resetReactions();
    this.#update({
      available: !interrupted,
      interrupted,
      reactionGeneration: this.#snapshot.reactionGeneration + Number(interrupted),
      reactions: Object.freeze([]),
      lastOutcome: null,
    });
  }

  receive(body: SocialBody): void {
    if (this.#transport === undefined) return;
    if (body.type === 'CHAT') this.#append('remote', body.payload.text);
    else if (!this.#interrupted) this.#react('remote', body.payload.reaction);
  }

  quotaDropped(type: SocialBody['type']): void {
    if (this.#transport === undefined) return;
    const previous = this.#snapshot.quotaDrops;
    const count = Math.min(Number.MAX_SAFE_INTEGER, previous[type] + 1);
    if (count !== previous[type]) {
      this.#update({ quotaDrops: Object.freeze({ ...previous, [type]: count }) });
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getSnapshot = (): SocialSnapshot => {
    this.#expire(this.#now());
    return this.#snapshot;
  };

  /** Reads the stored snapshot without settling expiry or notifying subscribers. */
  peekSnapshot = (): SocialSnapshot => this.#snapshot;

  sendChat = (text: string): SocialSendOutcome => {
    // CRLF can at most halve input length. Reject oversized input before a copy.
    if (typeof text !== 'string' || text.length > 2 * MAX_CHAT_TEXT_BYTES) {
      return this.#status('invalid');
    }
    const normalized = text.replace(/\r\n?/g, '\n');
    return isChatText(normalized)
      ? this.#send({ type: 'CHAT', payload: { text: normalized } })
      : this.#status('invalid');
  };

  sendReaction = (reaction: ReactionId): SocialSendOutcome =>
    REACTION_IDS.includes(reaction)
      ? this.#send({ type: 'REACTION', payload: { reaction } })
      : this.#status('invalid');

  #send(body: SocialBody): SocialSendOutcome {
    const transport = this.#transport;
    if (transport === undefined || this.#interrupted) return this.#status('unavailable');
    const outcome = transport(body);
    // Native failure and deadline checks can synchronously dispose this pair
    // or peer. The caller sees the result, without a stale state update.
    if (this.#transport !== transport) return outcome;
    if (outcome !== 'handed_off') return this.#status(outcome);
    if (body.type === 'CHAT') this.#append('local', body.payload.text, outcome);
    else this.#react('local', body.payload.reaction, outcome);
    return outcome;
  }

  #status(outcome: SocialSendOutcome): SocialSendOutcome {
    if (this.#pair !== undefined && this.#snapshot.lastOutcome !== outcome) {
      this.#update({ lastOutcome: outcome });
    }
    return outcome;
  }

  #append(direction: Direction, text: string, lastOutcome = this.#snapshot.lastOutcome): void {
    const history = [...this.#snapshot.history, Object.freeze({ direction, text })];
    let bytes = this.#snapshot.historyBytes + utf8ByteLength(text);
    while (history.length > MAX_CHAT_ENTRIES || bytes > MAX_HISTORY_BYTES) {
      const oldest = history.shift();
      if (oldest === undefined) break;
      bytes -= utf8ByteLength(oldest.text);
    }
    this.#update({ history: Object.freeze(history), historyBytes: bytes, lastOutcome });
  }

  #react(
    direction: Direction,
    reaction: ReactionId,
    lastOutcome = this.#snapshot.lastOutcome,
  ): void {
    const now = this.#now();
    const first = Math.max(
      this.#expiredCount(now),
      this.#deadlines.length + 1 - MAX_ACTIVE_REACTIONS,
    );
    const reactions = this.#snapshot.reactions.slice(first);
    this.#deadlines = this.#deadlines.slice(first);
    reactions.push(Object.freeze({ direction, reaction }));
    this.#deadlines.push(now + REACTION_LIFETIME_MS);
    this.#armExpiry(now);
    this.#update({ reactions: Object.freeze(reactions), lastOutcome });
  }

  #expiredCount(now: number): number {
    return this.#deadlines.filter((deadline) => deadline <= now).length;
  }

  #expire(now: number): void {
    const count = this.#expiredCount(now);
    if (count === 0) return;
    const reactions = Object.freeze(this.#snapshot.reactions.slice(count));
    this.#deadlines = this.#deadlines.slice(count);
    this.#armExpiry(now);
    this.#update({ reactions });
  }

  #armExpiry(now: number): void {
    this.#cancelExpiry?.();
    this.#cancelExpiry = undefined;
    const earliest = this.#deadlines[0];
    if (earliest === undefined) return;
    const cancel = this.#timers.schedule(Math.ceil(earliest - now), () => {
      if (this.#cancelExpiry !== cancel) return;
      const time = this.#now();
      if (time < earliest) this.#armExpiry(time);
      else this.#expire(time);
    });
    this.#cancelExpiry = cancel;
  }

  #now(): number {
    this.#lastTime = Math.max(this.#lastTime, this.#clock());
    return this.#lastTime;
  }

  #resetReactions(): void {
    this.#cancelExpiry?.();
    this.#cancelExpiry = undefined;
    this.#deadlines = [];
  }

  #update(fields: Partial<SocialSnapshot>): void {
    this.#publish(Object.freeze({ ...this.#snapshot, ...fields }));
  }

  #publish(snapshot: SocialSnapshot): void {
    this.#snapshot = snapshot;
    for (const listener of [...this.#listeners]) listener();
  }
}
