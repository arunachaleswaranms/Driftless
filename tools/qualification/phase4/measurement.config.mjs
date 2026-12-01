import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import { SIGNALING_ORIGIN } from '../../../apps/web/e2e/signalingFixture.ts';

export default defineConfig({
  testDir: '.',
  testMatch: 'measurement.spec.mjs',
  workers: 1,
  retries: 0,
  use: { baseURL: 'http://localhost:4194' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium' } }],
  webServer: {
    command: 'npm run preview -- --port 4194',
    cwd: fileURLToPath(new URL('../../../apps/web/', import.meta.url)),
    url: 'http://localhost:4194',
    reuseExistingServer: false,
    env: { DRIFTLESS_SIGNALING_TARGET: SIGNALING_ORIGIN },
  },
});
