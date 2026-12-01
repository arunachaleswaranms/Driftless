import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';

// The fixture owns these processes. The collector receives only CDP pages.
export async function launchDedicatedBrowsers(candidate) {
  if (candidate !== 'about:blank' && candidate !== 'http://127.0.0.1:4193/')
    throw new Error('Dedicated fixture requires its private loopback page.');
  const directory = await mkdtemp(join(tmpdir(), 'driftless-cdp-private-'));
  const children = [];
  let closing;
  const hasPage = async (endpoint) => {
    const pages = await fetch(endpoint + '/json/list', { signal: AbortSignal.timeout(500) })
      .then((response) => response.json())
      .catch(() => []);
    return (
      Array.isArray(pages) && pages.some((page) => page.type === 'page' && page.url === candidate)
    );
  };
  async function start(role) {
    const profile = join(directory, role);
    const child = spawn(
      chromium.executablePath(),
      [
        '--headless=new',
        '--remote-debugging-port=0',
        '--remote-debugging-address=127.0.0.1',
        '--no-first-run',
        '--disable-background-networking',
        '--disable-component-update',
        '--no-proxy-server',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE *.local',
        '--user-data-dir=' + profile,
        candidate,
      ],
      { stdio: 'ignore' },
    );
    children.push({ child, stopped: once(child, 'close').catch(() => null) });
    for (let n = 0; n < 50 && child.exitCode === null && !closing; n++) {
      const active = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => null);
      const port = active?.split('\n')[0];
      if (/^\d+$/.test(port ?? '')) {
        const endpoint = 'http://127.0.0.1:' + port;
        if (await hasPage(endpoint)) return endpoint;
      }
      await delay(100);
    }
    throw new Error('Private CDP browser startup failed.');
  }
  const alive = () =>
    children.length === 2 &&
    children.every(({ child }) => child.exitCode === null && child.signalCode === null);
  const close = () => {
    closing ??= (async () => {
      for (const { child } of children) child.kill('SIGTERM');
      await Promise.all(children.map(({ stopped }) => stopped));
      await rm(directory, { recursive: true, force: true });
    })();
    return closing;
  };
  try {
    const endpoints = await Promise.all(['host', 'guest'].map(start));
    return {
      endpoints,
      survived: async () => (await Promise.all(endpoints.map(hasPage))).every(Boolean) && alive(),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
