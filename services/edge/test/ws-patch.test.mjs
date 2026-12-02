import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';

test(
  'installed ws automatic Pong limit closes once without buffering additional responses',
  { timeout: 4000 },
  async (t) => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0, perMessageDeflate: false });
    t.after(() => server.close());
    await once(server, 'listening');
    assert.equal(server.options.maxPendingAutoPongs, 60);
    const accepted = once(server, 'connection');
    const client = new WebSocket('ws://127.0.0.1:' + server.address().port);
    t.after(() => client.terminate());
    await once(client, 'open');
    const [peer] = await accepted;
    t.after(() => peer.terminate());
    const pong = once(client, 'pong');
    client.ping();
    await pong;
    assert.equal(peer._pendingAutoPongs, 0);

    let terminations = 0;
    const terminate = peer.terminate.bind(peer);
    peer.terminate = () => {
      terminations++;
      terminate();
    };
    // Inject the already-saturated counter into the patched library. Send
    // only one ordinary, empty Ping. No traffic-driven backlog is created.
    peer._pendingAutoPongs = server.options.maxPendingAutoPongs;
    const closed = Promise.all([once(peer, 'close'), once(client, 'close')]);
    client.ping();
    await closed;
    assert.equal(terminations, 1);
    assert.equal(peer._pendingAutoPongs, 60);
    assert.equal(peer.bufferedAmount, 0);
  },
);
