import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { clientMessage, parseStrict, proofFor } from '../../signaling/test/support.ts';

export async function quietResume(origin, ca) {
  const clients = new Set();
  const observations = [];
  const sentinels = new Set();
  async function open() {
    const socket = new WebSocket(origin.replace('https:', 'wss:') + '/v2/signaling', {
      ca,
      origin,
      handshakeTimeout: 3000,
    });
    clients.add(socket);
    let sequence = 0;
    const signal = AbortSignal.timeout(10_000);
    const messages = on(socket, 'message', { signal, close: ['close'] });
    await once(socket, 'open', { signal });
    return {
      socket,
      send(type, payload = {}) {
        socket.send(clientMessage(type, payload, sequence++));
      },
      async next(type) {
        const { value } = await messages.next();
        assert.ok(value, 'Expected response');
        const reply = parseStrict(value[0].toString());
        assert.equal(reply.type, type);
        return reply.payload;
      },
    };
  }

  async function makePair() {
    const host = await open();
    host.send('ROOM_CREATE');
    const created = await host.next('ROOM_CREATED');
    const guest = await open();
    guest.send('ROOM_JOIN', { roomId: created.roomId, inviteSecret: created.inviteSecret });
    const joined = await guest.next('ROOM_JOINED');
    await host.next('ROOM_PARTICIPANT_JOINED');
    for (const member of [created, joined])
      for (const key of ['roomId', 'inviteSecret', 'sessionId', 'participantId', 'resumeSecret'])
        if (member[key]) sentinels.add(member[key]);
    return { host, guest, members: [created, joined] };
  }

  async function close(socket) {
    const closed = once(socket, 'close', { signal: AbortSignal.timeout(2000) });
    socket.close();
    await closed;
  }

  try {
    const pair = await makePair();
    const unrelated = await makePair();
    const start = performance.now();
    for (const offset of [0, 250, 750, 1750, 3750]) {
      if (offset === 3750) {
        await delay(Math.max(0, start + 3625 - performance.now()));
        await Promise.all([close(pair.host.socket), close(pair.guest.socket)]);
      }
      await delay(Math.max(0, start + offset - performance.now()));
      const observed = Math.round(performance.now() - start);
      assert.ok(Math.abs(observed - offset) <= 125, 'Trace scheduling deviation');
      await Promise.all(
        pair.members.map(async (member) => {
          const client = await open();
          client.send('SESSION_RESUME_BEGIN', {
            sessionId: member.sessionId,
            participantId: member.participantId,
          });
          const { challenge } = await client.next('SESSION_RESUME_CHALLENGE');
          const proof = proofFor(
            member.resumeSecret,
            member.sessionId,
            member.participantId,
            challenge,
          );
          sentinels.add(challenge);
          sentinels.add(proof);
          client.send('SESSION_RESUME_PROVE', { challenge, proof });
          if (offset < 3750) {
            const refusal = await client.next('ERROR');
            assert.equal(refusal.code, 'SESSION_UNAVAILABLE');
            await close(client.socket);
          } else {
            const resumed = await client.next('SESSION_RESUMED');
            for (const key of ['role', 'roomId', 'sessionId', 'participantId'])
              assert.ok(resumed[key] === member[key], 'Resume identity changed');
          }
        }),
      );
      assert.ok(
        [unrelated.host, unrelated.guest].every(
          (peer) => peer.socket.readyState === WebSocket.OPEN,
        ),
      );
      observations.push({ offset, observed, takes: offset < 3750 ? 0 : 2 });
    }
    for (const peer of [unrelated.host, unrelated.guest]) {
      const pong = once(peer.socket, 'pong', { signal: AbortSignal.timeout(2000) });
      peer.socket.ping();
      await pong;
    }
    return { observations, sentinels };
  } finally {
    await Promise.all(
      [...clients].map(async (socket) => {
        if (socket.readyState === WebSocket.OPEN) await close(socket);
        else socket.terminate();
      }),
    );
  }
}
