import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { networkInterfaces, release } from 'node:os';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

export function launchPrivateBrowser(channel = 'chromium', extra = []) {
  return chromium.launch({
    channel,
    chromiumSandbox: true,
    timeout: 10_000,
    args: [
      '--disable-background-networking',
      '--disable-component-update',
      '--no-proxy-server',
      '--allow-loopback-in-peer-connection',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE *.local',
      ...extra,
    ],
  });
}

export async function privateNetwork() {
  assert.equal(process.platform, 'linux');
  assert.equal(process.getuid() === 0, false);
  assert.match(readFileSync('/proc/self/status', 'utf8'), /^Seccomp:\s+2$/m);
  const network = {};
  for (const info of Object.values(networkInterfaces()).flat()) {
    const key = (info.internal ? 'loopback-' : 'nonloopback-') + info.family;
    network[key] = (network[key] ?? 0) + 1;
  }
  const routes = readFileSync('/proc/net/route', 'utf8')
    .split('\n')
    .slice(1)
    .filter(Boolean)
    .map((line) => line.trim().split(/\s+/));
  const defaults = routes.filter((route) => route[1] === '00000000');
  assert.ok(defaults.length <= 1);
  assert.ok(
    routes.every((route) => route[2] === '00000000'),
    'Unexpected IPv4 gateway',
  );
  const ipv6Defaults = readFileSync('/proc/net/ipv6_route', 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('0'.repeat(32) + ' 00 '))
    .map((line) => line.trim().split(/\s+/))
    .filter((route) => route.at(-1) !== 'lo');
  assert.equal(ipv6Defaults.length, 0, 'Unexpected non-loopback IPv6 default route');

  const control = createSocket('udp4');
  const sender = createSocket('udp4');
  try {
    control.bind(0, '127.0.0.1');
    await once(control, 'listening', { signal: AbortSignal.timeout(1500) });
    const delivered = once(control, 'message', { signal: AbortSignal.timeout(1500) });
    sender.send('private-control', control.address().port, '127.0.0.1');
    assert.equal((await delivered)[0].toString(), 'private-control');
  } finally {
    control.close();
    sender.close();
  }
  const egress = await new Promise((resolve) => {
    const socket = createConnection(443, '192.0.2.1');
    socket.once('connect', () => resolve(true));
    socket.once('error', () => resolve(false));
    socket.setTimeout(500, () => {
      socket.destroy();
      resolve(false);
    });
  });
  assert.equal(egress, false, 'Unexpected external route');
  return {
    platform: process.platform,
    kernel: release(),
    mode: 'headless-new; sandboxed non-root',
    seccomp: 'filter',
    interfaces: network,
    multicastCapable: Object.keys(networkInterfaces()).some((name) => {
      const flags = Number(readFileSync('/sys/class/net/' + name + '/flags', 'utf8'));
      return Boolean(flags & 0x1000);
    }),
    defaultIPv4: defaults.length === 1 ? 'link-only without gateway' : 'absent',
    defaultIPv6: 'no non-loopback default',
    loopbackUdp: true,
    egressProbe: 'unreachable',
    iceServers: 0,
    policy: 'native ICE with local mDNS and restricted name resolution',
  };
}

export async function peerControl(browser) {
  const pages = await Promise.all([browser.newPage(), browser.newPage()]);
  try {
    for (const page of pages) {
      await page.route('**/*', (route) => route.abort());
      await page.evaluate(() => {
        const peer = new RTCPeerConnection({ iceServers: [] });
        globalThis.controlPeer = peer;
        globalThis.controlCandidates = [];
        globalThis.controlErrors = 0;
        globalThis.controlReceived = undefined;
        const setup = (channel) => {
          globalThis.controlChannel = channel;
          channel.addEventListener('message', (event) => {
            globalThis.controlReceived = event.data;
          });
        };
        peer.addEventListener('datachannel', (event) => setup(event.channel));
        peer.addEventListener('icecandidate', (event) => {
          if (event.candidate) controlCandidates.push(event.candidate.toJSON());
        });
        peer.addEventListener('icecandidateerror', () => {
          controlErrors++;
        });
        globalThis.createControlChannel = () => setup(peer.createDataChannel('control'));
      });
    }
    const [host, guest] = pages;
    const offer = await host.evaluate(async () => {
      createControlChannel();
      await controlPeer.setLocalDescription(await controlPeer.createOffer());
      return controlPeer.localDescription.toJSON();
    });
    const answer = await guest.evaluate(async (description) => {
      await controlPeer.setRemoteDescription(description);
      await controlPeer.setLocalDescription(await controlPeer.createAnswer());
      return controlPeer.localDescription.toJSON();
    }, offer);
    await host.evaluate((description) => controlPeer.setRemoteDescription(description), answer);
    await Promise.all(
      pages.map((page) =>
        page
          .waitForFunction(() => controlPeer.iceGatheringState === 'complete', null, {
            timeout: 8000,
          })
          .catch(() => {}),
      ),
    );
    const discovered = await Promise.all(
      pages.map((page) => page.evaluate(() => controlCandidates)),
    );
    let bidirectional = false;
    if (discovered.every((found) => found.length)) {
      await Promise.all(
        pages.map((page, index) =>
          page.evaluate(
            async (remote) => {
              for (const candidate of remote) await controlPeer.addIceCandidate(candidate);
            },
            discovered[1 - index],
          ),
        ),
      );
      const open = await Promise.all(
        pages.map((page) =>
          page
            .waitForFunction(() => globalThis.controlChannel?.readyState === 'open', null, {
              timeout: 6000,
            })
            .then(
              () => true,
              () => false,
            ),
        ),
      );
      if (open.every(Boolean)) {
        for (const [index, page] of pages.entries()) {
          const value = 'private-direction-' + index;
          await page.evaluate((text) => controlChannel.send(text), value);
          await pages[1 - index].waitForFunction((text) => controlReceived === text, value, {
            timeout: 2000,
          });
        }
        bidirectional = true;
      }
    }
    const peers = await Promise.all(
      pages.map((page) =>
        page.evaluate(async () => {
          const stats = await controlPeer.getStats();
          const transport = [...stats.values()].find(
            (record) => record.type === 'transport' && record.selectedCandidatePairId,
          );
          const selected = stats.get(transport?.selectedCandidatePairId);
          const local = stats.get(selected?.localCandidateId);
          const remote = stats.get(selected?.remoteCandidateId);
          const counts = {};
          for (const item of controlCandidates) {
            const type =
              / typ (host|srflx|prflx|relay)(?: |$)/.exec(item.candidate)?.[1] ?? 'unknown';
            counts[type] = (counts[type] ?? 0) + 1;
          }
          const result = {
            gathering: controlPeer.iceGatheringState,
            ice: controlPeer.iceConnectionState,
            peer: controlPeer.connectionState,
            channel: globalThis.controlChannel?.readyState ?? 'none',
            counts,
            mdns: controlCandidates.filter((item) => /\.local(?: |$)/i.test(item.candidate)).length,
            errors: controlErrors,
            selected: selected
              ? [selected.state, local?.candidateType, remote?.candidateType, local?.protocol]
              : null,
          };
          globalThis.controlChannel?.close();
          controlPeer.close();
          return { ...result, closed: controlPeer.connectionState === 'closed' };
        }),
      ),
    );
    assert.ok(peers.every((peer) => peer.closed));
    return { chromium: browser.version(), bidirectional, peers };
  } finally {
    await Promise.all(pages.map((page) => page.context().close()));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const network = await privateNetwork();
  const browser = await launchPrivateBrowser();
  try {
    const control = await peerControl(browser);
    console.log(JSON.stringify({ network, ...control }));
    process.exitCode = control.bidirectional ? 0 : 1;
  } finally {
    await browser.close();
  }
}
