import type { SocialBody } from '@driftless/protocol';

export type SocialSendOutcome =
  'handed_off' | 'invalid' | 'busy' | 'limited' | 'unavailable' | 'native_failure';

/** Owned by one direction of one peer. Refill both families on a shared clock. */
export class SocialAdmission {
  #last: number;
  // Millitokens make the exact whole-millisecond boundaries independent of
  // accumulated fractions of a token.
  #shared = 3000;
  readonly #family = { CHAT: 2000, REACTION: 2000 };

  constructor(now: number) {
    this.#last = now;
  }

  admit(type: SocialBody['type'], now: number): boolean {
    const elapsed = Math.max(0, now - this.#last);
    this.#last = Math.max(this.#last, now);
    this.#shared = Math.min(3000, this.#shared + 2 * elapsed);
    this.#family.CHAT = Math.min(2000, this.#family.CHAT + elapsed);
    this.#family.REACTION = Math.min(2000, this.#family.REACTION + elapsed);
    if (this.#shared < 1000 || this.#family[type] < 1000) return false;
    this.#shared -= 1000;
    this.#family[type] -= 1000;
    return true;
  }
}
