import { performance } from 'node:perf_hooks';
import { waitUntil } from './timing.mjs';

export const RETRIEVAL_BUDGET_MS = 250;
// 40 ms bracket width plus 10 ms uncertainty. This delay is for retrieval
// only, so the first read can prove its own occurrence at or after T2.
export const RETRIEVAL_DELAY_MS = 50;

export async function retrieveSeal(
  cutoff,
  read,
  { signal, now = () => performance.now(), wait = waitUntil } = {},
) {
  const deadline = cutoff + RETRIEVAL_BUDGET_MS;
  await wait(cutoff + RETRIEVAL_DELAY_MS, signal);
  const remaining = deadline - now();
  if (signal?.aborted || remaining <= 0) return null;
  let timer;
  let stop;
  try {
    const unavailable = new Promise((resolve) => {
      stop = () => resolve(null);
      timer = setTimeout(stop, Math.ceil(remaining));
      signal?.addEventListener('abort', stop, { once: true });
    });
    const result = await Promise.race([Promise.resolve().then(read), unavailable]);
    return signal?.aborted || now() > deadline ? null : result;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (stop) signal?.removeEventListener('abort', stop);
  }
}
