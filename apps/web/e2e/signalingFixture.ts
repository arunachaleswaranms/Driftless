import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const WEB_ORIGIN = 'http://localhost:4173';
export const SIGNALING_PORT = Number(process.env.DRIFTLESS_E2E_SIGNALING_PORT ?? '8790');
export const SIGNALING_ORIGIN = `http://127.0.0.1:${String(SIGNALING_PORT)}`;

/** Each browser test owns the real service and its independent admission budget. */
export async function withSignaling(
  origin: string,
  run: () => Promise<void>,
  observeLog?: (line: string) => void,
): Promise<void> {
  const main = fileURLToPath(new URL('../../../services/signaling/dist/main.js', import.meta.url));
  const service = spawn(process.execPath, [main], {
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'development',
      SIGNALING_HOST: '127.0.0.1',
      SIGNALING_PORT: String(SIGNALING_PORT),
      SIGNALING_ALLOWED_ORIGINS: origin,
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: service.stdout });
  if (observeLog !== undefined) lines.on('line', observeLog);
  const stopped = once(service, 'close');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      new Promise<void>((resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Private signaling did not start.'));
        }, 5000);
        lines.on('line', (line) => {
          if (line.includes('"event":"server_started"')) resolve();
        });
      }),
      stopped.then(() => {
        throw new Error('Private signaling exited before readiness.');
      }),
    ]);
    clearTimeout(timer);
    await run();
  } finally {
    clearTimeout(timer);
    service.kill('SIGTERM');
    await stopped;
  }
}
