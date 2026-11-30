export interface TimeSample {
  readonly monotonic: number;
  readonly wall: number;
}

/** One remaining budget, constrained by both clocks and every prior observation. */
export class RoomDeadline {
  #remaining: number;
  #monotonicEnd: number;
  #wallEnd: number;

  constructor(start: TimeSample, duration: number) {
    this.#remaining = duration;
    this.#monotonicEnd = start.monotonic + duration;
    this.#wallEnd = start.wall + duration;
  }

  remaining(now: TimeSample): number {
    this.#remaining = Math.min(
      this.#remaining,
      this.#monotonicEnd - now.monotonic,
      this.#wallEnd - now.wall,
    );
    return this.#remaining;
  }

  clip(other: RoomDeadline): void {
    this.#remaining = Math.min(this.#remaining, other.#remaining);
    this.#monotonicEnd = Math.min(this.#monotonicEnd, other.#monotonicEnd);
    this.#wallEnd = Math.min(this.#wallEnd, other.#wallEnd);
  }
}
