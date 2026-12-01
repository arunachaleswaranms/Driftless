import { readFileSync } from 'node:fs';
import { parseClientMessage, parsePeerMessage, parseServerMessage } from '@driftless/protocol';
import type { Browser, Locator, Page, TestInfo } from '@playwright/test';
import { commands, panel, paused, playing, ready, select } from './playback-support.ts';
import {
  CONNECTED,
  CONNECTED_STATUS,
  EMPTY_STORAGE,
  OFFLINE_SOCKET_ERROR,
  breakDataChannel,
  closePeers,
  createRoom,
  dropSignaling,
  expectConnected,
  frameTypes,
  join,
  openDiagnostics,
  openPeer,
  room,
  rtcState,
  status,
  storageSnapshot,
  type Peer,
} from './room-support.ts';
import { WEB_ORIGIN, withSignaling } from './signalingFixture.ts';
import { expect, test as base } from './support.ts';

const test = base.extend<{ serviceLogs: string[] }>({
  serviceLogs: async ({ baseURL }, use) => {
    const lines: string[] = [];
    await withSignaling(
      baseURL ?? WEB_ORIGIN,
      () => use(lines),
      (line) => {
        lines.push(line);
      },
    );
  },
  privateSignaling: async ({ serviceLogs }, exercise) => {
    expect(serviceLogs.length).toBeGreaterThan(0);
    await exercise(true);
  },
});

test.afterEach(closePeers);

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const send = (page: Page) => page.getByRole('button', { name: 'Send', exact: true });
const history = (page: Page) => page.getByRole('region', { name: 'Chat history' });
const messages = (page: Page) => history(page).locator('bdi');
const reactions = (page: Page) => page.getByRole('list', { name: 'Active reactions' });
const picker = (page: Page) => page.getByRole('button', { name: 'Reactions', exact: true });
const handoff = 'Handed to connection.';
const restored = 'Peer connection restored.';
const fresh = 'Peer reconnected. Both participants need to select Ready again.';
const signaling = 'Signaling is reconnecting. The peer connection is active.';

async function pair(browser: Browser, baseURL: string | undefined, problems: string[]) {
  const host = await openPeer(browser, baseURL, problems);
  const guest = await openPeer(browser, baseURL, problems);
  const invite = await createRoom(host);
  await join(guest, invite.roomId, invite.inviteSecret);
  await expectConnected(host, guest);
  return { host, guest, ...invite };
}

async function handOff(peer: Peer, text: string, via: 'button' | 'enter' = 'button') {
  await composer(peer.page).fill(text);
  if (via === 'enter') await composer(peer.page).press('Enter');
  else await send(peer.page).click();
  await expect(composer(peer.page)).toHaveValue('');
  await expect(peer.page.locator('#room-chat-feedback')).toHaveText(handoff);
}

async function socialSends(peer: Peer): Promise<number> {
  return peer.page.evaluate(
    () => window.rtcProbe.sent.filter(({ type }) => type === 'CHAT' || type === 'REACTION').length,
  );
}

async function rtcInterruption(peer: Peer, interrupted: boolean) {
  await peer.page.evaluate((interrupted) => {
    const pc = window.rtcProbe.peerConnections.at(-1);
    if (!pc) throw new Error('Missing current native peer');
    Object.defineProperty(pc, 'connectionState', {
      configurable: true,
      value: interrupted ? 'disconnected' : 'connected',
    });
    pc.dispatchEvent(new Event('connectionstatechange'));
    if (!interrupted) Reflect.deleteProperty(pc, 'connectionState');
  }, interrupted);
}

test('Phase 4C keyboard and IME hand off once and render markup, script and URL-looking text literally', async ({
  browser,
  baseURL,
  pageProblems,
}) => {
  const { host, guest } = await pair(browser, baseURL, pageProblems);
  await expect(history(guest.page)).toHaveText('No messages yet');
  const draft = composer(host.page);
  await draft.fill('  <mark data-fixture="4c"> literal </mark>');
  await draft.press('End');
  await draft.press('Shift+Enter');
  await expect(draft).toHaveValue('  <mark data-fixture="4c"> literal </mark>\n');
  await host.page.keyboard.insertText(
    '<script>benign fixture</script> https://phase4c.invalid/no-fetch  ',
  );
  const literal = await draft.inputValue();
  expect(await socialSends(host)).toBe(0);
  await draft.press('Enter');
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue('');
  await expect(host.page.locator('#room-chat-feedback')).toHaveText(handoff);
  await expect(messages(guest.page).first()).toHaveJSProperty('textContent', literal);
  await expect(history(guest.page).locator('a, script, img, mark, [data-fixture]')).toHaveCount(0);
  await expect(messages(guest.page).first()).toHaveAttribute('dir', 'auto');
  expect(await socialSends(host)).toBe(1);
  expect(guest.requests.some(({ url }) => url.includes('phase4c.invalid'))).toBe(false);

  const cdp = await host.context.newCDPSession(host.page);
  await cdp.send('Input.imeSetComposition', { text: '候補', selectionStart: 2, selectionEnd: 2 });
  await draft.evaluate((element) => {
    element.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
        isComposing: true,
      }),
    );
  });
  expect(await socialSends(host)).toBe(1);
  await cdp.send('Input.insertText', { text: '候補' });
  await expect(draft).toHaveValue('候補');
  // In engines that report compositionend before Enter, the immediate key can
  // still be candidate confirmation. Exercise that event order in Chromium.
  await draft.evaluate((element) => {
    element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '候補' }));
    element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
  });
  expect(await socialSends(host)).toBe(1);
  await send(host.page).focus();
  await host.page.keyboard.press('Space');
  await expect(messages(guest.page).last()).toHaveJSProperty('textContent', '候補');
  expect(await socialSends(host)).toBe(2);
  await cdp.detach();

  for (const text of [' '.repeat(320), 'a'.repeat(321), '🐍'.repeat(81), 'x\u202ey']) {
    await draft.fill(text);
    await send(host.page).click();
    await expect(draft).toHaveValue(text);
    await expect(host.page.locator('#room-chat-feedback')).toHaveText(
      text.includes('\u202e')
        ? 'This message contains unsupported characters.'
        : 'Enter a message using up to 320 UTF-8 bytes.',
    );
  }
  await draft.fill('x'.repeat(1024));
  await expect(draft).toHaveValue('x'.repeat(1024));
  await draft.fill('new input'.repeat(140));
  await expect(draft).toHaveValue('x'.repeat(1024));
  await draft.press('Enter');
  expect(await socialSends(host)).toBe(2);
  await expect(messages(guest.page)).toHaveCount(2);
  const eightyEmoji = '🐍'.repeat(80);
  await handOff(guest, eightyEmoji, 'enter');
  await expect(messages(host.page).last()).toHaveJSProperty('textContent', eightyEmoji);
});

test('Phase 4C reaction keyboard, reflow, accessibility tree and reduced motion on the final UI', async ({
  browser,
  baseURL,
  pageProblems,
}, info) => {
  const { host, guest } = await pair(browser, baseURL, pageProblems);
  await select(guest);
  const mixed = 'مرحباאבג' + 'Q'.repeat(280);
  await handOff(host, mixed);
  await expect(messages(guest.page).last()).toHaveJSProperty('textContent', mixed);
  await guest.page.emulateMedia({ reducedMotion: 'reduce' });
  await guest.page.setViewportSize({ width: 320, height: 720 });
  await openDiagnostics(guest.page);
  await picker(guest.page).focus();
  await guest.page.keyboard.press('Enter');
  const names = ['Thumbs up', 'Heart', 'Laugh', 'Surprise'];
  const list = guest.page.getByRole('group', { name: 'Choose a reaction' });
  for (const name of names) {
    await guest.page.keyboard.press('Tab');
    await expect(list.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await guest.page.keyboard.press('Space');
  await expect(reactions(guest.page).getByRole('listitem')).toHaveCount(1);
  expect(
    await reactions(guest.page)
      .getByRole('listitem')
      .evaluate((item) => getComputedStyle(item).animationName),
  ).toBe('none');
  await screenshot(info, 'reduced-motion', guest.page.locator('.room-reaction-activity'));
  await guest.page.keyboard.press('Escape');
  await expect(picker(guest.page)).toBeFocused();
  await expect(list).toBeHidden();
  await expect(reactions(guest.page).getByRole('listitem')).toHaveCount(0, { timeout: 2500 });
  await host.page.emulateMedia({ reducedMotion: 'no-preference' });
  await picker(host.page).click();
  await host.page.getByRole('button', { name: 'Heart', exact: true }).click();
  await expect(reactions(host.page).getByRole('listitem')).toHaveCount(1);
  expect(
    await reactions(host.page)
      .getByRole('listitem')
      .evaluate((item) => getComputedStyle(item).animationName),
  ).toBe('room-reaction-in');

  const widths = [];
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
    [320, 720],
    [667, 360],
  ] as const) {
    await guest.page.setViewportSize({ width, height });
    await composer(guest.page).focus();
    const size = await guest.page.evaluate(() => ({
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      height: innerHeight,
      horizontalOffset: scrollX,
      documentHeight: document.documentElement.scrollHeight,
      overlay: Array.from(document.querySelectorAll('.room *')).some(
        (node) => getComputedStyle(node).position === 'fixed',
      ),
    }));
    widths.push(size);
    expect(size.width).toBe(width);
    expect(size.scrollWidth).toBe(width);
    expect(size.horizontalOffset).toBe(0);
    expect(size.overlay).toBe(false);
    expect(size.documentHeight).toBeGreaterThan(height);
    await expect(composer(guest.page)).toBeFocused();
    for (const control of [
      send(guest.page),
      picker(guest.page),
      room(guest.page).getByRole('button', { name: 'Leave room' }),
    ]) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport();
      const bounds = await control.boundingBox();
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
    }
    const video = guest.page.locator('video');
    await video.scrollIntoViewIfNeeded();
    await expect(video).toBeInViewport();
  }
  await picker(guest.page).click();
  for (const control of await list.getByRole('button').all()) {
    const bounds = await control.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
  }
  const tree = await room(guest.page).ariaSnapshot();
  for (const label of [
    'heading "Room"',
    'Chat and reactions',
    'textbox "Message"',
    'button "Send"',
    'button "Heart"',
    'Connection diagnostics',
  ]) {
    expect(tree).toContain(label);
  }
  expect(tree).not.toContain('script');
  await info.attach('viewport-measurements', {
    body: JSON.stringify(widths),
    contentType: 'application/json',
  });
  await history(guest.page).evaluate((element) => {
    element.scrollTop = 0;
  });
  await screenshot(info, 'landscape', guest.page.locator('.room-social'));
  await guest.page.setViewportSize({ width: 320, height: 720 });
  await screenshot(info, 'narrow-diagnostics', guest.page.locator('.room-diagnostics'));
});

async function screenshot(info: TestInfo, name: string, section: Locator) {
  const bytes = await section.screenshot({ animations: 'disabled' });
  await info.attach(name, { body: bytes, contentType: 'image/png' });
}

test('Phase 4C reading anchor survives FIFO eviction and new content stays behind Jump to latest', async ({
  browser,
  baseURL,
  pageProblems,
}, info) => {
  test.setTimeout(90_000);
  const { host, guest } = await pair(browser, baseURL, pageProblems);
  // Extend only the fixture clocks, including the actual receiver clock. Each
  // UI activation still passes through both current production rate gates.
  for (const peer of [host, guest]) {
    await peer.page.evaluate(() => {
      const now = performance.now.bind(performance);
      let offset = 0;
      performance.now = () => now() + offset;
      document.addEventListener('phase4c-test-advance-clock', () => {
        offset += 1050;
      });
    });
  }
  async function append(index: number) {
    for (const peer of [host, guest]) {
      await peer.page.evaluate(() =>
        document.dispatchEvent(new Event('phase4c-test-advance-clock')),
      );
    }
    const text = 'Entry ' + String(index).padStart(2, '0') + ' ' + 'A'.repeat(311);
    await handOff(host, text);
    await expect(messages(guest.page).last()).toHaveJSProperty('textContent', text);
  }
  for (let i = 0; i < 50; i += 1) await append(i);
  const log = history(guest.page);
  const end = await log.evaluate(
    (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
  );
  expect(end).toBeLessThanOrEqual(2);
  await log.focus();
  await log.evaluate((element) => {
    const row = element.querySelectorAll('li')[8];
    if (!row) throw new Error('Missing reading anchor');
    element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top;
    element.dispatchEvent(new Event('scroll'));
  });
  const anchor = log.locator('li', { hasText: /Entry 08 / });
  const offset = async () => {
    const row = await anchor.boundingBox();
    const viewport = await log.boundingBox();
    if (row === null || viewport === null) throw new Error('Reading anchor unavailable');
    return row.y - viewport.y;
  };
  const initial = await offset();
  await append(50);
  await expect(messages(guest.page)).toHaveCount(50);
  expect(await messages(guest.page).first().textContent()).toMatch(/^Entry 01 /);
  expect(Math.abs((await offset()) - initial)).toBeLessThanOrEqual(2);
  await expect(log).toBeFocused();
  const bytes = await messages(guest.page).evaluateAll((nodes) =>
    nodes.reduce((sum, node) => sum + new TextEncoder().encode(node.textContent).length, 0),
  );
  expect(bytes).toBe(16000);
  await guest.page.getByRole('button', { name: 'Jump to latest' }).click();
  expect(
    await log.evaluate(
      (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
    ),
  ).toBeLessThanOrEqual(2);
  await info.attach('chat-final-ceilings', {
    body: JSON.stringify({ rows: 50, bytes, anchorOffset: initial }),
    contentType: 'application/json',
  });
});

for (const role of ['host', 'guest'] as const) {
  test(
    'Phase 4C live UI preserves draft and authority during both interruption types for the ' + role,
    async ({ browser, baseURL, pageProblems }, info) => {
      test.setTimeout(60_000);
      const { host, guest, roomId, inviteSecret } = await pair(browser, baseURL, pageProblems);
      const [receiver, sender] = role === 'host' ? [host, guest] : [guest, host];
      await handOff(host, 'phase4c before media');
      await select(host);
      await guest.page.locator('input[type=file]').setInputFiles({
        name: 'phase4c-mismatch.webm',
        mimeType: 'video/webm',
        buffer: readFileSync(new URL('./media/synthetic-256x144-6s.webm', import.meta.url)),
      });
      await expect(panel(guest).getByText('These files do not match.')).toBeVisible();
      await handOff(receiver, 'phase4c mismatched media');
      await select(guest);
      await ready(host, guest);
      await receiver.page.waitForTimeout(1100);
      await playing(host, guest);
      await handOff(receiver, 'phase4c playing');
      const initialAuthority = await commands(host);
      const countBefore = await socialSends(receiver);
      const stableDraft = 'phase4c retained draft';
      await composer(receiver.page).fill(stableDraft);
      await composer(receiver.page).focus();
      await receiver.context.setOffline(true);
      await dropSignaling(receiver);
      for (const peer of [host, guest]) await expect(status(peer.page)).toHaveText(signaling);
      await expect(send(receiver.page)).toBeEnabled();
      await picker(sender.page).click();
      await sender.page.getByRole('button', { name: 'Heart', exact: true }).click();
      const activity = receiver.page.getByRole('status', { name: 'Reaction activity' });
      await expect(activity).toHaveText('New reaction.');
      await handOff(sender, 'phase4c signaling interruption');
      await expect(messages(receiver.page).last()).toHaveText('phase4c signaling interruption');
      await expect(composer(receiver.page)).toHaveValue(stableDraft);
      await expect(composer(receiver.page)).toBeFocused();
      await receiver.context.setOffline(false);
      await expect(status(receiver.page)).toHaveText(CONNECTED);
      for (let i = pageProblems.length - 1; i >= 0; i -= 1) {
        if (OFFLINE_SOCKET_ERROR.test(pageProblems[i] ?? '')) pageProblems.splice(i, 1);
      }

      await expect(status(sender.page)).toHaveText(CONNECTED);
      const signalingCounts = [host, guest].map((peer) => peer.frames.length);
      const beforeRtc = await rtcState(receiver.page);
      await rtcInterruption(receiver, true);
      await expect(status(receiver.page)).toHaveText('Peer connection interrupted.');
      await expect(send(receiver.page)).toBeDisabled();
      await expect(reactions(receiver.page).getByRole('listitem')).toHaveCount(0);
      await expect(composer(receiver.page)).toHaveValue(stableDraft);
      await expect(composer(receiver.page)).toBeFocused();
      await composer(receiver.page).press('Enter');
      await expect(composer(receiver.page)).toHaveValue(stableDraft);
      expect(await socialSends(receiver)).toBe(countBefore);
      // Refill the actual CHAT/REACTION families within the original RTC grace.
      await sender.page.waitForTimeout(1100);
      const reactionFrames = (await rtcState(receiver.page)).received.filter(
        ({ type }) => type === 'REACTION',
      ).length;
      await sender.page.getByRole('button', { name: 'Surprise', exact: true }).click();
      await handOff(sender, 'phase4c RTC interruption');
      await expect(messages(receiver.page).last()).toHaveText('phase4c RTC interruption');
      await expect
        .poll(
          async () =>
            (await rtcState(receiver.page)).received.filter(({ type }) => type === 'REACTION')
              .length,
        )
        .toBe(reactionFrames + 1);
      await expect(reactions(receiver.page).getByRole('listitem')).toHaveCount(0);
      await rtcInterruption(receiver, false);
      await expect(status(receiver.page)).toHaveText(restored);
      await expect(activity).toBeEmpty();
      await expect(reactions(receiver.page).getByRole('listitem')).toHaveCount(0);
      expect([host, guest].map((peer) => peer.frames.length)).toEqual(signalingCounts);
      expect(
        new Set((await rtcState(receiver.page)).received.map(({ negotiationId }) => negotiationId)),
      ).toEqual(new Set(beforeRtc.received.map(({ negotiationId }) => negotiationId)));
      await sender.page.getByRole('button', { name: 'Laugh', exact: true }).click();
      await expect(activity).toHaveText('New reaction.');
      await expect(reactions(receiver.page).getByRole('listitem')).toHaveCount(1);
      await expect(send(receiver.page)).toBeEnabled();
      await expect(composer(receiver.page)).toBeFocused();
      for (const peer of [host, guest]) {
        await expect(panel(peer).getByText('Both participants are ready.')).toBeVisible();
        expect((await rtcState(peer.page)).peerConnections).toHaveLength(1);
      }
      for (const peer of [host, guest]) {
        expect(
          await peer.page.locator('video').evaluate((video: HTMLVideoElement) => video.paused),
        ).toBe(false);
      }
      expect(await commands(host)).toEqual(initialAuthority);
      expect(await commands(guest)).toEqual([]);
      await paused(host, guest);
      await composer(receiver.page).focus();

      const oldChat = await messages(receiver.page).allTextContents();
      await breakDataChannel(receiver);
      await expect(status(receiver.page)).toHaveText(fresh, { timeout: 20_000 });
      await expect(status(sender.page)).toHaveText(fresh, { timeout: 20_000 });
      await expect(composer(receiver.page)).toHaveValue('');
      await expect(composer(receiver.page)).toBeFocused();
      expect(await messages(receiver.page).allTextContents()).toEqual(oldChat);
      expect(await socialSends(receiver)).toBe(countBefore);
      await expect(
        panel(receiver).getByText('Waiting for both participants to choose Ready.'),
      ).toBeVisible();
      await ready(host, guest);
      await expect(status(receiver.page)).toHaveText(CONNECTED);
      await handOff(receiver, 'phase4c fresh paused peer');
      await expect(messages(sender.page).last()).toHaveText('phase4c fresh paused peer');

      await room(guest.page).getByRole('button', { name: 'Leave room' }).click();
      await expect(status(host.page)).toHaveText('The guest left. Waiting for a guest.');
      await expect(messages(host.page)).toHaveCount(0);
      await expect(send(host.page)).toBeDisabled();
      await guest.page.reload();
      await join(guest, roomId, inviteSecret);
      await expect(status(host.page)).toHaveText(CONNECTED_STATUS);
      await expect(composer(guest.page)).toHaveValue('');
      await expect(messages(guest.page)).toHaveCount(0);
      await expect(messages(host.page)).toHaveCount(0);
      await expect(history(host.page)).toHaveText('No messages yet');
      await info.attach('final-ui-recovery', {
        body: JSON.stringify({
          role,
          retainedAcrossSignal: true,
          retainedAcrossRtc: true,
          inboundReactionSuppressed: true,
          clearedOnFresh: true,
          zeroReplay: true,
        }),
        contentType: 'application/json',
      });
    },
  );
}

test('Phase 4C expiry and shutdown discard the current draft and all readable social state', async ({
  browser,
  baseURL,
  pageProblems,
}) => {
  const { host, guest, roomId, inviteSecret } = await pair(browser, baseURL, pageProblems);
  await handOff(guest, 'phase4c expiry history fixture');
  await expect(messages(host.page)).toHaveCount(1);
  await composer(host.page).fill('phase4c expiry draft fixture');
  await composer(host.page).focus();
  await host.page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 3_600_001;
    document.dispatchEvent(new Event('resume'));
    Date.now = now;
  });
  await expect(status(host.page)).toHaveText('The room expired.');
  await expect(composer(host.page)).toHaveCount(0);
  await expect(messages(host.page)).toHaveCount(0);
  await expect(room(host.page).getByRole('heading', { name: 'Room', exact: true })).toBeFocused();
  expect((await room(host.page).innerText()).includes(inviteSecret)).toBe(false);
  expect((await room(host.page).innerText()).includes(roomId)).toBe(false);
  expect(await storageSnapshot(host.page)).toEqual(EMPTY_STORAGE);
  await guest.page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await expect(status(guest.page)).toHaveText('Not in a room.');
  await expect(composer(guest.page)).toHaveCount(0);
  await expect(messages(guest.page)).toHaveCount(0);
  expect(await storageSnapshot(guest.page)).toEqual(EMPTY_STORAGE);
});

test('Phase 4C combined privacy checks actual DOM, accessibility, clipboard, storage and transport sinks', async ({
  browser,
  baseURL,
  pageProblems,
  serviceLogs,
}, info) => {
  async function observeClipboard(page: Page) {
    await page.addInitScript(() => {
      const write = navigator.clipboard.writeText.bind(navigator.clipboard);
      const writes: string[] = [];
      Object.defineProperty(window, 'phase4cClipboard', { value: writes, configurable: true });
      navigator.clipboard.writeText = (value) => {
        writes.push(value);
        return write(value);
      };
    });
  }
  const host = await openPeer(browser, baseURL, pageProblems, observeClipboard);
  const guest = await openPeer(browser, baseURL, pageProblems, observeClipboard);
  const consoleMessages: string[] = [];
  for (const peer of [host, guest])
    peer.page.on('console', (msg) => {
      consoleMessages.push(msg.text());
    });
  const { roomId, inviteSecret } = await createRoom(host);
  const entry = room(guest.page).getByLabel('Invite secret');
  await entry.fill(inviteSecret);
  expect(await entry.getAttribute('value')).toBeNull();
  const accessibility = await guest.context.newCDPSession(guest.page);
  const { root } = await accessibility.send('DOM.getDocument');
  const { nodeId } = await accessibility.send('DOM.querySelector', {
    nodeId: root.nodeId,
    selector: '#room-join-secret',
  });
  const { nodes } = await accessibility.send('Accessibility.getPartialAXTree', {
    nodeId,
    fetchRelatives: false,
  });
  expect(nodes[0]?.name?.value).toBe('Invite secret');
  expect(JSON.stringify(nodes).includes(inviteSecret)).toBe(false);
  await accessibility.detach();
  await join(guest, roomId, inviteSecret);
  await expectConnected(host, guest);
  const chat = 'p4c-chat-sentinel <mark>fixture</mark> https://phase4c.invalid/sentinel';
  const draft = 'p4c-draft-sentinel';
  const native = 'p4c-native-exception-sentinel';
  await handOff(host, chat);
  await expect(messages(guest.page).last()).toHaveText(chat);
  await composer(guest.page).fill(draft);
  await picker(host.page).click();
  await host.page.getByRole('button', { name: 'Laugh', exact: true }).click();

  await select(host);
  await expect
    .poll(() =>
      host.page.evaluate(() => window.rtcProbe.sent.some(({ type }) => type === 'MEDIA_INFO')),
    )
    .toBe(true);
  await dropSignaling(guest);
  await expect
    .poll(() => guest.frames.some(({ text }) => text.includes('"SESSION_RESUMED"')))
    .toBe(true);
  await expect(status(guest.page)).toHaveText(CONNECTED);

  const clipboard: string[] = [];
  for (const peer of [host, guest]) {
    await peer.context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  const diag = await openDiagnostics(host.page);
  const before = host.frames.length;
  await host.page.evaluate((sentinel) => {
    const pc = window.rtcProbe.peerConnections.at(-1);
    if (!pc) throw new Error('missing stats fixture');
    pc.getStats = () => Promise.reject(new Error(sentinel));
  }, native);
  await diag.getByRole('button', { name: 'Refresh diagnostics' }).click();
  await expect(diag).toContainText('The browser reported no usable connection statistics.');
  await diag.getByRole('button', { name: 'Copy diagnostics' }).click();
  await expect(diag).toContainText('Copied the diagnostics.');
  clipboard.push(await host.page.evaluate(() => navigator.clipboard.readText()));
  expect(host.frames.length).toBe(before);
  expect(clipboard[0]).toMatch(/^format=1\n/);
  expect(clipboard[0]).toContain('path=UNKNOWN\npath_detail=no_report\n');

  const secrets = new Set([inviteSecret, roomId, native]);
  for (const peer of [host, guest]) {
    for (const frame of peer.frames.filter(({ direction }) => direction === 'received')) {
      const result = parseServerMessage(frame.text);
      if (!result.ok) continue;
      const message = result.message;
      if (message.type === 'ROOM_CREATED' || message.type === 'ROOM_JOINED') {
        secrets.add(message.payload.participantId);
        secrets.add(message.payload.sessionId);
        secrets.add(message.payload.resumeSecret);
      }
      if (message.type === 'RTC_OFFER' || message.type === 'RTC_ANSWER') {
        secrets.add(message.payload.negotiationId);
        const ufrag = /a=ice-ufrag:([^\r\n]+)/.exec(message.payload.sdp)?.[1];
        if (ufrag !== undefined) secrets.add('ice-ufrag:' + ufrag);
        const password = /a=ice-pwd:([^\r\n]+)/.exec(message.payload.sdp)?.[1];
        if (password !== undefined) secrets.add(password);
      }
      if (message.type === 'ICE_CANDIDATE') secrets.add(message.payload.candidate.candidate);
      if (message.type === 'SESSION_RESUME_CHALLENGE') secrets.add(message.payload.challenge);
    }
  }
  const fileName = 'private-playback.mp4';
  for (const frame of guest.frames.filter(({ direction }) => direction === 'sent')) {
    const client = parseClientMessage(frame.text);
    if (client.ok && client.message.type === 'SESSION_RESUME_PROVE')
      secrets.add(client.message.payload.proof);
  }
  for (const text of await host.page.evaluate(() =>
    window.rtcProbe.controlSends.map(({ text }) => text),
  )) {
    const frame = parsePeerMessage(text);
    if (frame.ok && frame.message.type === 'MEDIA_INFO')
      secrets.add(frame.message.payload.fingerprint);
  }
  secrets.add(fileName);
  expect(secrets.size).toBeGreaterThanOrEqual(10);
  for (const peer of [host, guest]) {
    const snapshot = await peer.page.locator('body').ariaSnapshot();
    const dom = await peer.page.locator('body').innerHTML();
    const diagUI = (await peer.page.locator('.room-diagnostics').textContent()) ?? '';
    const urlSink = [
      peer.page.url(),
      ...peer.navigations,
      ...peer.requests.map(({ url }) => url),
    ].join('\n');
    for (const value of secrets) {
      expect(
        [diagUI, urlSink, ...clipboard, ...serviceLogs, ...consoleMessages].some((sink) =>
          sink.includes(value),
        ),
      ).toBe(false);
      if (value !== roomId && !(value === fileName && peer === host))
        expect(dom.includes(value) || snapshot.includes(value)).toBe(false);
    }
    const allowedClipboardCalls = peer === host ? 1 : 0;
    expect(
      await peer.page.evaluate(() => (Reflect.get(window, 'phase4cClipboard') as string[]).length),
    ).toBe(allowedClipboardCalls);
    expect(
      peer.requests.every(
        ({ method, url }) => ['GET', 'HEAD'].includes(method) && !url.includes('phase4c.invalid'),
      ),
    ).toBe(true);
    const ws = peer.frames.map(({ text }) => text).join('\n');
    for (const value of [chat, draft, 'REACTION']) {
      expect(
        [ws, diagUI, urlSink, ...clipboard, ...serviceLogs, ...consoleMessages].some((sink) =>
          sink.includes(value),
        ),
      ).toBe(false);
    }
    expect(await peer.context.cookies()).toEqual([]);
    expect(await storageSnapshot(peer.page)).toEqual(EMPTY_STORAGE);
    expect((await rtcState(peer.page)).mediaCalls).toEqual([]);
    const control = await peer.page.evaluate(() => window.rtcProbe.controlSends);
    for (const frame of control) {
      expect(frame.kind).toBe('string');
      expect(frame.bytes).toBeLessThanOrEqual(1024);
      expect(frame.text.includes(draft) || frame.text.includes(inviteSecret)).toBe(false);
      expect(parsePeerMessage(frame.text).ok).toBe(true);
    }
    if (peer === host) expect(control.filter(({ text }) => text.includes(chat))).toHaveLength(1);
  }
  expect(frameTypes(host, 0, 'received')).toContain('RTC_ANSWER');
  const malformed = 'phase4c-synthetic-malformed-non-JSON';
  await guest.page.evaluate((value) => {
    const socket = window.rtcProbe.sockets.at(-1);
    if (!socket) throw new Error('Missing current signaling test socket');
    socket.dispatchEvent(new MessageEvent('message', { data: value }));
  }, malformed);
  await expect(room(guest.page).getByRole('alert')).toHaveText(
    'The room connection received invalid data.',
  );
  const terminalDom = await guest.page.locator('body').innerText();
  expect(
    [terminalDom, ...serviceLogs, ...consoleMessages].some((sink) => sink.includes(malformed)),
  ).toBe(false);
  await info.attach('sanitized-privacy-observations', {
    body: JSON.stringify({
      internalSentinels: secrets.size,
      clipboardWrites: 1,
      authorizedChatHandoffs: 1,
      unsolicitedNetwork: 0,
      unauthorizedDisclosure: 0,
      serviceLogLines: serviceLogs.length,
    }),
    contentType: 'application/json',
  });
});
