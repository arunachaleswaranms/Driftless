// Exercises two private CDP browser processes. Neither endpoint connects to
// Android or to a public page. No measurement or device collection starts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { connectDedicatedPair } from './cdp.mjs';

const directory = await mkdtemp(join(tmpdir(), 'driftless-cdp-smoke-'));
const children = [];

async function launch(role) {
  const profile = join(directory, role);
  const child = spawn(
    chromium.executablePath(),
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--no-first-run',
      '--disable-background-networking',
      '--user-data-dir=' + profile,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  children.push({ child, stopped: once(child, 'close').catch(() => null) });
  for (let n = 0; n < 50 && child.exitCode === null; n++) {
    const active = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => null);
    const port = active?.split('\n')[0];
    if (/^\d+$/.test(port ?? '')) return 'http://127.0.0.1:' + port;
    await delay(100);
  }
  throw new Error('Private CDP browser startup failed.');
}

let pair;
try {
  const endpoints = await Promise.all(['host', 'guest'].map(launch));
  const selection = ['about:blank', 'about:blank'];
  pair = await connectDedicatedPair(endpoints, selection);
  assert.ok(
    (await Promise.all(pair.pages.map((page) => page.evaluate(() => performance.now())))).every(
      Number.isFinite,
    ),
  );
  await pair.disconnect();
  assert.ok(children.every(({ child }) => child.exitCode === null));
  pair = await connectDedicatedPair(endpoints, selection);
  const duplicate = await pair.pages[0].context().newPage();
  try {
    await assert.rejects(
      connectDedicatedPair(endpoints, selection),
      /Dedicated CDP pair unavailable/,
    );
  } finally {
    await duplicate.close();
  }
  console.log(
    'Two loopback CDP connections, page ambiguity rejection and remote browser survival verified.',
  );
} finally {
  await pair?.disconnect();
  for (const { child } of children) child.kill('SIGTERM');
  await Promise.all(children.map(({ stopped }) => stopped));
  await rm(directory, { recursive: true, force: true });
}
