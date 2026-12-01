import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RoomController } from './roomController.ts';
import type { SocialSnapshot } from './socialController.ts';

/** Coalesce content publication, while fencing ownership changes synchronously. */
class SocialView {
  readonly #controller: RoomController;
  #snapshot: SocialSnapshot;

  constructor(controller: RoomController) {
    this.#controller = controller;
    this.#snapshot = controller.getSocialView();
  }

  getSnapshot = () => this.#snapshot;

  subscribe = (notify: () => void): (() => void) => {
    let frame: number | undefined;
    const cancel = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    };
    const publish = () => {
      frame = undefined;
      const current = this.#controller.getSocialView();
      if (current === this.#snapshot) return;
      this.#snapshot = current;
      notify();
    };
    const update = () => {
      const next = this.#controller.getSocialView();
      if (
        next.draftGeneration !== this.#snapshot.draftGeneration ||
        next.available !== this.#snapshot.available ||
        next.interrupted !== this.#snapshot.interrupted
      ) {
        cancel();
        publish();
      } else if (frame === undefined && next !== this.#snapshot) {
        frame = requestAnimationFrame(publish);
      }
    };
    const unsubscribe = this.#controller.social.subscribe(update);
    update();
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
): number | undefined {
  const seen = useRef({ generation, entries });
  const timer = useRef<number | undefined>(undefined);
  const last = useRef(-Infinity);
  const [announcement, setAnnouncement] = useState<{ generation: number; time: number }>();

  useLayoutEffect(() => {
    return () => {
      window.clearTimeout(timer.current);
      timer.current = undefined;
    };
  }, [generation, enabled]);

  useLayoutEffect(() => {
    const previous = seen.current;
    seen.current = { generation, entries };
    const arrived = entries.some(
      (entry) => entry.direction === 'remote' && !previous.entries.includes(entry),
    );
    if (!enabled || !arrived || previous.generation !== generation || timer.current !== undefined)
      return;
    function announce() {
      const now = performance.now();
      const remaining = last.current + 1000 - now;
      if (remaining > 0) {
        timer.current = window.setTimeout(announce, Math.ceil(remaining));
        return;
      }
      timer.current = undefined;
      last.current = now;
      setAnnouncement({ generation, time: now });
    }
    timer.current = window.setTimeout(
      announce,
      Math.max(0, Math.ceil(last.current + 1000 - performance.now())),
    );
  }, [entries, generation, enabled]);

  return enabled && announcement?.generation === generation ? announcement.time : undefined;
}
