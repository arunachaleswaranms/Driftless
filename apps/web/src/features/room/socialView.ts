import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RoomController } from './roomController.ts';
import type { SocialSnapshot } from './socialController.ts';

/** Coalesce content publication, while fencing ownership changes synchronously. */
class SocialView {
  readonly #controller: RoomController;
  #snapshot: SocialSnapshot;

  constructor(controller: RoomController) {
    this.#controller = controller;
    const snapshot = controller.getSocialView();
    // The first React read is pure. Only the subscribed publisher exposes reactions.
    this.#snapshot =
      snapshot.reactions.length === 0
        ? snapshot
        : Object.freeze({ ...snapshot, reactions: Object.freeze([]) });
  }

  getSnapshot = () => this.#snapshot;

  subscribe = (notify: () => void): (() => void) => {
    let frame: number | undefined;
    let settling = false;
    const cancel = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    };
    const publish = () => {
      settling = true;
      let current: SocialSnapshot;
      try {
        current = this.#controller.settleSocialView();
      } finally {
        settling = false;
      }
      if (current === this.#snapshot) return;
      this.#snapshot = current;
      notify();
    };
    const update = () => {
      // Expiry can notify synchronously. The current publication already reads its result.
      if (settling) return;
      const next = this.#controller.getSocialView();
      if (
        next.draftGeneration !== this.#snapshot.draftGeneration ||
        next.reactionGeneration !== this.#snapshot.reactionGeneration ||
        next.available !== this.#snapshot.available ||
        next.interrupted !== this.#snapshot.interrupted
      ) {
        cancel();
        publish();
      } else if (frame === undefined && next !== this.#snapshot) {
        const scheduled = requestAnimationFrame(() => {
          if (frame !== scheduled) return;
          frame = undefined;
          publish();
        });
        frame = scheduled;
      }
    };
    const unsubscribe = this.#controller.social.subscribe(update);
    publish();
    return () => {
      unsubscribe();
      cancel();
    };
  };
}

export function useSocialView(controller: RoomController): SocialSnapshot {
  const [view] = useState(() => new SocialView(controller));
  return useSyncExternalStore(view.subscribe, view.getSnapshot);
}

/** The pending announcement is only a bit. Each live region owns one timer. */
export function useSocialAnnouncement(
  entries: readonly { direction: 'local' | 'remote' }[],
  generation: number,
  enabled: boolean,
  getGeneration: () => number,
): number | undefined {
  const seen = useRef({ generation, entries });
  const pending = useRef<{ timer: number } | undefined>(undefined);
  const last = useRef(-Infinity);
  const [announcement, setAnnouncement] = useState<{ generation: number; time: number }>();

  useLayoutEffect(() => {
    return () => {
      const work = pending.current;
      pending.current = undefined;
      if (work !== undefined) window.clearTimeout(work.timer);
    };
  }, [generation, enabled]);

  useLayoutEffect(() => {
    const previous = seen.current;
    seen.current = { generation, entries };
    const arrived = entries.some(
      (entry) => entry.direction === 'remote' && !previous.entries.includes(entry),
    );
    if (!enabled || !arrived || previous.generation !== generation || pending.current !== undefined)
      return;
    const work = { timer: 0 };
    function announce() {
      if (pending.current !== work) return;
      if (getGeneration() !== generation) {
        pending.current = undefined;
        return;
      }
      const now = performance.now();
      const remaining = last.current + 1000 - now;
      if (remaining > 0) {
        work.timer = window.setTimeout(announce, Math.ceil(remaining));
        return;
      }
      pending.current = undefined;
      last.current = now;
      setAnnouncement({ generation, time: now });
    }
    pending.current = work;
    work.timer = window.setTimeout(
      announce,
      Math.max(0, Math.ceil(last.current + 1000 - performance.now())),
    );
  }, [entries, generation, enabled, getGeneration]);

  return enabled && announcement?.generation === generation ? announcement.time : undefined;
}
