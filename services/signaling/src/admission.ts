import { createHmac, randomBytes } from 'node:crypto';
import type { RoomId } from '@driftless/protocol';
import { TokenBucket, type RateLimit } from './rateLimiter.js';

const globalRates = {
  upgrade: { burst: 64, perSecond: 32 },
  create: { burst: 16, perSecond: 2 },
  join: { burst: 48, perSecond: 12 },
  resume: { burst: 32, perSecond: 16 },
} satisfies Record<string, RateLimit>;
type Operation = keyof typeof globalRates;
type Buckets = Record<Operation, TokenBucket>;

const sourceRates: Record<Operation, RateLimit> = {
  upgrade: { burst: 16, perSecond: 4 },
  create: { burst: 4, perSecond: 0.1 },
  join: { burst: 12, perSecond: 2 },
  resume: { burst: 16, perSecond: 4 },
};
const sourceOverflowRates: Record<Operation, RateLimit> = {
  upgrade: { burst: 8, perSecond: 2 },
  create: { burst: 2, perSecond: 0.1 },
  join: { burst: 4, perSecond: 1 },
  resume: { burst: 8, perSecond: 2 },
};

const SOURCE_CAPACITY = 1024;
const ROOM_CAPACITY = 512;
const IDLE_MS = 120_000;

interface Entry<T> {
  readonly buckets: T;
  idleAt: number;
}

function buckets(rates: Record<Operation, RateLimit>, now: number): Buckets {
  return {
    upgrade: new TokenBucket(rates.upgrade, now),
    create: new TokenBucket(rates.create, now),
    join: new TokenBucket(rates.join, now),
    resume: new TokenBucket(rates.resume, now),
  };
}

export class AdmissionLimiter {
  readonly #key = randomBytes(32);
  readonly #global: Buckets;
  readonly #sourceOverflow: Buckets;
  readonly #roomOverflow: TokenBucket;
  readonly #source = new Map<string, Entry<Buckets>>();
  readonly #room = new Map<string, Entry<TokenBucket>>();

  constructor(now: number) {
    this.#global = buckets(globalRates, now);
    this.#sourceOverflow = buckets(sourceOverflowRates, now);
    this.#roomOverflow = new TokenBucket({ burst: 4, perSecond: 0.5 }, now);
  }

  sourceTag(address: Uint8Array): string {
    return this.#tag('source', address);
  }

  permit(operation: Operation, sourceTag: string, now: number): boolean {
    if (!this.#global[operation].tryTake(now)) return false;
    let entry = this.#source.get(sourceTag);
    if (entry !== undefined && now >= entry.idleAt) {
      this.#source.delete(sourceTag);
      entry = undefined;
    }
    if (entry === undefined) {
      if (this.#source.size >= SOURCE_CAPACITY) return this.#sourceOverflow[operation].tryTake(now);
      entry = { buckets: buckets(sourceRates, now), idleAt: now + IDLE_MS };
      this.#source.set(sourceTag, entry);
    }
    if (!entry.buckets[operation].tryTake(now)) return false;
    entry.idleAt = now + IDLE_MS;
    return true;
  }

  permitJoinTarget(roomId: RoomId, now: number): boolean {
    const tag = this.#tag('room', roomId);
    let entry = this.#room.get(tag);
    if (entry !== undefined && now >= entry.idleAt) {
      this.#room.delete(tag);
      entry = undefined;
    }
    if (entry === undefined) {
      if (this.#room.size >= ROOM_CAPACITY) return this.#roomOverflow.tryTake(now);
      entry = {
        buckets: new TokenBucket({ burst: 8, perSecond: 1 }, now),
        idleAt: now + IDLE_MS,
      };
      this.#room.set(tag, entry);
    }
    if (!entry.buckets.tryTake(now)) return false;
    entry.idleAt = now + IDLE_MS;
    return true;
  }

  sweep(now: number): void {
    for (const [tag, entry] of this.#source) if (now >= entry.idleAt) this.#source.delete(tag);
    for (const [tag, entry] of this.#room) if (now >= entry.idleAt) this.#room.delete(tag);
  }

  clear(): void {
    this.#source.clear();
    this.#room.clear();
    this.#key.fill(0);
  }

  get keyCounts(): { readonly source: number; readonly room: number } {
    return { source: this.#source.size, room: this.#room.size };
  }

  #tag(namespace: 'source' | 'room', value: string | Uint8Array): string {
    return createHmac('sha256', this.#key)
      .update(`${namespace}\0`)
      .update(value)
      .digest()
      .subarray(0, 16)
      .toString('latin1');
  }
}
