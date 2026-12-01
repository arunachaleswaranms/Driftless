// Only starts disposable loopback browsers and signaling. No device or public mode.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { DEFAULT_ROOM_TTL_SECONDS, loadConfig } from '../../../services/signaling/dist/config.js';
import { RtcConfigIssuer } from '../../../services/signaling/dist/rtcConfig.js';
import { createSignalingServer } from '../../../services/signaling/dist/server.js';
import { installObserver } from './browser.mjs';
import { connectDedicatedPair } from './cdp.mjs';
import { collect, pageCommand } from './collector.mjs';
import { makeManifest, rehearsalKey, writeManifest } from './manifest.mjs';
import { launchDedicatedBrowsers } from './private-browsers.mjs';
import { sha256, treeDigest, verifyExecuted, webArtifacts } from './provenance.mjs';
import { OFFSETS, REACTIONS } from './timing.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
const [fixture, output, secondsText = '60', browserName = 'Chromium', mode = 'launched'] =
  process.argv.slice(2);
const seconds = Number(secondsText);
if (
  !fixture ||
  !output ||
  !Number.isInteger(seconds) ||
  seconds < 1 ||
  seconds > 120 ||
  !['Chromium', 'Chrome'].includes(browserName) ||
  !['launched', 'external_cdp'].includes(mode) ||
  (mode === 'external_cdp' && browserName !== 'Chromium')
)
  throw new Error(
    'Usage: rehearse.mjs FIXTURE OUTPUT [SECONDS:1–120] [Chromium|Chrome] [launched|external_cdp]',
  );

const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const web = join(root, 'apps/web');
const toolRoot = fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, '');
const executable = (name) => name.endsWith('.mjs') && !/\.(test|spec|config)\.mjs$/.test(name);
const applicationScope = ['apps/web', 'services/signaling', 'packages'];
function verifySource() {
  execFileSync('git', ['diff', '--quiet', 'HEAD', '--', ...applicationScope], { cwd: root });
  assert.equal(
    execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', ...applicationScope], {
      cwd: root,
      encoding: 'utf8',
    }),
    '',
  );
  assert.equal(
    execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    sha,
  );
}
verifySource();
const toolSources = await treeDigest(toolRoot, executable);
const artifacts = await webArtifacts(join(web, 'dist'));
const media = await readFile(fixture);
assert.equal(media.byteLength, 11976311);
const mediaHash = sha256(media);
assert.equal(mediaHash, '9947f859790ba110f37f0a02909d0fadaa99885fcda6bfa36c1f0a3c72853a67');
const signalingDistribution = await treeDigest(join(root, 'services/signaling/dist'));

const origin = 'http://127.0.0.1:4193';
const settings = loadConfig({ NODE_ENV: 'development', SIGNALING_ALLOWED_ORIGINS: origin });
if (!settings.ok) throw new Error('Private signing configuration invalid.');
const signaling = createSignalingServer({
  ...settings.config,
  port: 0,
  roomTtlMs: DEFAULT_ROOM_TTL_SECONDS * 1000,
  rtcConfig: new RtcConfigIssuer(settings.config.rtc),
});
const target = await signaling.start();
const signalingTarget = 'http://127.0.0.1:' + target.port;
const cancellation = new AbortController();
const handleSignal = () => cancellation.abort();
process.once('SIGINT', handleSignal);
process.once('SIGTERM', handleSignal);
let edge;
let edgeStopped;
let browserVersion;
const runs = [];
let failure;
let stage = 'server';

function provenance() {
  return {
    source: sha,
    browser: { name: browserName, version: browserVersion },
    acquisition: mode,
    platform: process.platform,
    hashes: {
      html: artifacts.html,
      executedBundle: artifacts.bundle,
      servedWorker: artifacts.worker,
      webDistribution: artifacts.dist,
      signalingDistribution,
      toolSources,
      observer: sha256(installObserver.toString()),
    },
    fixture: { sha256: mediaHash, bytes: media.byteLength, seconds: 2100 },
  };
}

const body = (page) => page.getByRole('region', { name: 'Local Sync setup' });
async function cleanupPage(page) {
  let timer;
  try {
    return await Promise.race([
      (async () => {
        await pageCommand(page, 'dispose');
        return page.evaluate(async () => {
          const opfs = await navigator.storage.getDirectory();
          return (
            !Object.hasOwn(window, '__driftlessPhase4Measurement') &&
            !location.search &&
            !location.hash &&
            localStorage.length === 0 &&
            sessionStorage.length === 0 &&
            (await indexedDB.databases()).length === 0 &&
            (await caches.keys()).length === 0 &&
            (await opfs.values().next()).done
          );
        });
      })(),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), 2000);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
async function setup(host, guest) {
  stage += '_create';
  await host.getByRole('button', { name: 'Create room', exact: true }).click();
  const invite = host.getByRole('group', { name: 'Invite' });
  const id = await invite.locator('dt:text-is("Room ID") + dd code').textContent();
  const toggle = invite.getByRole('button', { name: 'Show invite secret' });
  await toggle.click();
  stage = stage.replace(/_create$/, '_join');
  const secret = await invite.locator('dt:text-is("Invite secret") + dd code').textContent();
  await toggle.click();
  await guest.getByLabel('Room ID', { exact: true }).fill(id);
  await guest.getByLabel('Invite secret', { exact: true }).fill(secret);
  await guest.getByRole('button', { name: 'Join room', exact: true }).click();
  stage = stage.replace(/_join$/, '_connection_and_media');
  for (const p of [host, guest]) {
    await expect(p.getByRole('status', { name: 'Room connection status' })).toHaveText(
      'Connected to the other participant.',
      { timeout: 20000 },
    );
    await p
      .locator('input[type=file]')
      .setInputFiles(
        mode === 'external_cdp'
          ? { name: 'private-qualification.mp4', mimeType: 'video/mp4', buffer: media }
          : fixture,
      );
  }
  stage = stage.replace(/_connection_and_media$/, '_ready');
  for (const p of [host, guest]) {
    await expect(body(p).getByRole('button', { name: "I'm ready", exact: true })).toBeEnabled({
      timeout: 60000,
    });
    await body(p).getByRole('button', { name: "I'm ready", exact: true }).click();
  }
  for (const p of [host, guest])
    await expect.poll(() => pageCommand(p, 'baseline'), { timeout: 15000 }).toBe(true);
  await body(host).getByRole('button', { name: 'Play', exact: true }).click();
  stage = stage.replace(/_ready$/, '_play');
  for (const p of [host, guest])
    await expect.poll(() => p.locator('video').evaluate((video) => video.paused)).toBe(false);
  return performance.now();
}

try {
  edge = spawn(
    process.execPath,
    [
      join(root, 'node_modules/vite/bin/vite.js'),
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      '4193',
      '--strictPort',
    ],
    {
      cwd: web,
      env: { ...process.env, DRIFTLESS_SIGNALING_TARGET: signalingTarget },
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  edgeStopped = once(edge, 'close').catch(() => null);
  await Promise.race([
    new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Private preview startup timeout.')), 5000);
      edge.stdout.on('data', (chunk) => {
        if (chunk.toString().includes(origin)) {
          clearTimeout(timeout);
          resolve();
        }
      });
      void edgeStopped.then(() => clearTimeout(timeout));
    }),
    edgeStopped.then(() => {
      throw new Error('Private preview could not start.');
    }),
  ]);
  for (const profile of ['unloaded', 'loaded']) {
    if (cancellation.signal.aborted) break;
    stage = profile + '_browser';
    const browsers = [];
    const pages = [];
    const executedBundles = [];
    const installed = [];
    const unexpected = { page: 0, request: 0, socket: 0, data: 0, storage: 0 };
    const owner = new AbortController();
    const signal = AbortSignal.any([cancellation.signal, owner.signal]);
    let external;
    let attachment;
    let result;
    let matchKey;
    let cleaned = false;
    let detached = mode === 'launched';
    try {
      if (mode === 'external_cdp') {
        const candidate = origin + '/';
        external = await launchDedicatedBrowsers(candidate);
        attachment = await connectDedicatedPair(external.endpoints, [candidate, candidate]);
        pages.push(...attachment.pages);
        assert.equal(attachment.versions[0], attachment.versions[1]);
        browserVersion = attachment.versions[0];
      }
      for (let side = 0; side < 2; side++) {
        if (mode === 'launched') {
          const browser = await chromium.launch({
            channel: browserName === 'Chrome' ? 'chrome' : 'chromium',
            handleSIGINT: false,
            handleSIGTERM: false,
          });
          browsers.push(browser);
          if (browserVersion && browserVersion !== browser.version())
            throw new Error('Browser identity changed between profiles.');
          browserVersion = browser.version();
          const context = await browser.newContext();
          pages.push(await context.newPage());
        }
        const page = pages[side];
        page.on('pageerror', () => unexpected.page++);
        page.on('request', (request) => {
          const allowed =
            request.url().startsWith(origin + '/') ||
            (request.url().startsWith('blob:' + origin + '/') &&
              request.resourceType() === 'media');
          if (!allowed || !['GET', 'HEAD'].includes(request.method())) unexpected.request++;
        });
        page.on('websocket', (socket) => {
          if (socket.url() !== origin.replace('http:', 'ws:') + '/v2/signaling')
            unexpected.socket++;
          for (const event of ['framesent', 'framereceived']) {
            socket.on(event, ({ payload }) => {
              if (
                typeof payload !== 'string' ||
                !payload.startsWith('{') ||
                /"type"\s*:\s*"(CHAT|REACTION)"/.test(payload)
              )
                unexpected.data++;
            });
          }
        });
        stage = profile + '_artifact';
        executedBundles.push(await verifyExecuted(page, origin, artifacts));
        stage = profile + '_observer';
        await page.evaluate(installObserver, { offsets: OFFSETS, reactions: REACTIONS });
        installed.push(page);
        if (!(await pageCommand(page, 'pristine'))) throw new Error('Observer installed too late.');
        page.on('close', () => owner.abort());
        page.on('crash', () => owner.abort());
        page.on('framenavigated', (frame) => {
          if (frame === page.mainFrame()) owner.abort();
        });
      }
      matchKey = rehearsalKey(provenance());
      stage = profile + '_room';
      const pairedAt = await setup(...pages);
      stage = profile + '_measure';
      result = await collect(pages, {
        sha,
        profile,
        seconds,
        pairedAt,
        executedBundles,
        signal,
      });
      stage = profile + '_isolation';
      console.log(
        profile,
        JSON.stringify({
          complete: result.complete,
          continuity: result.continuity,
          social: result.social.state,
          issues: result.social.issues,
          samples: result.drift.summary.validSamples,
          anomalies: result.anomalies,
        }),
      );
    } finally {
      cleaned =
        installed.length === 2 && (await Promise.all(installed.map(cleanupPage))).every(Boolean);
      if (installed.length !== 2) await Promise.all(installed.map(cleanupPage));
      if (attachment) {
        const disconnect = await attachment.disconnect();
        detached =
          disconnect.every((entry) => entry.status === 'fulfilled') && (await external.survived());
      }
      if (result)
        runs.push({
          ...result,
          matchKey,
          cleanup: cleaned && detached && Object.values(unexpected).every((value) => !value),
        });
      await external?.close();
      await Promise.allSettled(browsers.map((browser) => browser.close()));
    }
    if (!cleaned || !detached || Object.values(unexpected).some(Boolean)) {
      console.error('Private isolation counters', JSON.stringify(unexpected));
      throw new Error('Unexpected private page outcome.');
    }
  }
} catch {
  // Do not export Playwright errors, locator dumps or network context.
  failure = stage;
} finally {
  if (edge?.exitCode === null) edge.kill('SIGTERM');
  await edgeStopped;
  await signaling.stop();
  process.removeListener('SIGINT', handleSignal);
  process.removeListener('SIGTERM', handleSignal);
}

if (browserVersion) {
  verifySource();
  if (toolSources !== (await treeDigest(toolRoot, executable)))
    throw new Error('Qualification tool sources changed during measurement.');
  if (
    artifacts.dist !== (await treeDigest(join(web, 'dist'))) ||
    signalingDistribution !== (await treeDigest(join(root, 'services/signaling/dist')))
  )
    throw new Error('Private application build changed during measurement.');
  const manifest = makeManifest(provenance(), runs);
  console.log(JSON.stringify(await writeManifest(output, manifest, root)));
  if (manifest.instrument !== 'PASS') process.exitCode = 1;
}
if (failure || !browserVersion || cancellation.signal.aborted) {
  console.error('Private rehearsal incomplete at stage', failure ?? stage);
  process.exitCode = 1;
}
