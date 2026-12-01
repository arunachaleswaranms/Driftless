import { useLayoutEffect, useRef, useState } from 'react';

/** Owns one noncancellable platform write across room and peer replacements. */
export function useClipboardAction(
  currentGeneration: () => number,
  generation: number,
  onFailure: () => void,
) {
  const outstanding = useRef(false);
  const lifecycle = useRef(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ generation: number; text: string } | null>(null);

  useLayoutEffect(() => {
    function hide() {
      if (!document.hidden) return;
      lifecycle.current += 1;
      setResult(null);
    }
    document.addEventListener('visibilitychange', hide);
    return () => {
      lifecycle.current += 1;
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);

  async function copy(value: () => string | undefined, success: string, failure: string) {
    if (outstanding.current || document.hidden || generation !== currentGeneration()) return;
    const text = value();
    if (text === undefined) return;
    const started = lifecycle.current;
    outstanding.current = true;
    setBusy(true);
    setResult(null);
    let copied = false;
    try {
      const clipboard = navigator.clipboard as Clipboard | undefined;
      if (clipboard !== undefined) {
        await clipboard.writeText(text);
        copied = true;
      }
    } catch {
      // The result is represented by fixed public copy feedback.
    } finally {
      outstanding.current = false;
      setBusy(false);
    }
    if (
      started !== lifecycle.current ||
      generation !== currentGeneration() ||
      document.visibilityState === 'hidden'
    )
      return;
    if (!copied) onFailure();
    setResult({ generation, text: copied ? success : failure });
  }
  return { busy, status: result?.generation === generation ? result.text : '', copy };
}
