import { describe, expect, it } from 'vitest';
import {
  MAX_PEER_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  REACTION_IDS,
  isChatText,
  parseClientMessage,
  parsePeerMessage,
  parseServerMessage,
  serializeMessage,
  utf8ByteLength,
} from '../src/index.js';
import { envelope } from './fixtures.js';

const examples = [
  String.raw`{"protocolVersion":2,"type":"CHAT","sequence":2,"sentAt":0,"payload":{"sessionId":"AAAAAAAAAAAAAAAAAAAAAAAAAAA","negotiationId":"AAAAAAAAAAAAAAAAAAAAAAAA","senderId":"BBBBBBBBBBBBBBBB","recipientId":"CCCCCCCCCCCCCCCC","text":"Ready? 🙂"}}`,
  String.raw`{"protocolVersion":2,"type":"REACTION","sequence":3,"sentAt":0,"payload":{"sessionId":"AAAAAAAAAAAAAAAAAAAAAAAAAAA","negotiationId":"AAAAAAAAAAAAAAAAAAAAAAAA","senderId":"BBBBBBBBBBBBBBBB","recipientId":"CCCCCCCCCCCCCCCC","reaction":"thumbs_up"}}`,
  String.raw`{"protocolVersion":2,"type":"CHAT","sequence":2,"sentAt":0,"payload":{"sessionId":"AAAAAAAAAAAAAAAAAAAAAAAAAAA","negotiationId":"AAAAAAAAAAAAAAAAAAAAAAAA","senderId":"BBBBBBBBBBBBBBBB","recipientId":"CCCCCCCCCCCCCCCC","text":"Ready? 🙂","text":"Ready? 🙂"}}`,
  String.raw`{"protocolVersion":2,"sequence":2,"type":"CHAT","sentAt":0,"payload":{"sessionId":"AAAAAAAAAAAAAAAAAAAAAAAAAAA","negotiationId":"AAAAAAAAAAAAAAAAAAAAAAAA","senderId":"BBBBBBBBBBBBBBBB","recipientId":"CCCCCCCCCCCCCCCC","text":"Ready? 🙂"}}`,
  String.raw`{"protocolVersion":2,"type":"CHAT","sequence":2,"sentAt":0, "payload":{"sessionId":"AAAAAAAAAAAAAAAAAAAAAAAAAAA","negotiationId":"AAAAAAAAAAAAAAAAAAAAAAAA","senderId":"BBBBBBBBBBBBBBBB","recipientId":"CCCCCCCCCCCCCCCC","text":"Ready? 🙂"}}`,
  String.raw`{"protocolVersion":2,"type":"CHAT","sequence":2,"sentAt":0,"payload":{"sessionId":"AAAAAAAAAAAAAAAAAAAAAAAAAAA","negotiationId":"AAAAAAAAAAAAAAAAAAAAAAAA","senderId":"BBBBBBBBBBBBBBBB","recipientId":"CCCCCCCCCCCCCCCC","text":" \n "}}`,
  String.raw`{"protocolVersion":2,"type":"REACTION","sequence":3,"sentAt":0,"payload":{"sessionId":"AAAAAAAAAAAAAAAAAAAAAAAAAAA","negotiationId":"AAAAAAAAAAAAAAAAAAAAAAAA","senderId":"BBBBBBBBBBBBBBBB","recipientId":"CCCCCCCCCCCCCCCC","reaction":"other"}}`,
] as const;

function chat(text: string): string {
  const parsed = parsePeerMessage(examples[0]);
  if (!parsed.ok || parsed.message.type !== 'CHAT') throw new Error('Invalid CHAT fixture.');
  return serializeMessage({
    ...parsed.message,
    sequence: Number.MAX_SAFE_INTEGER,
    sentAt: Number.MAX_SAFE_INTEGER,
    payload: { ...parsed.message.payload, text },
  });
}

describe('Phase 4B canonical peer wire', () => {
  it.each(examples.slice(0, 2))('round trips each frozen valid frame', (frame) => {
    const parsed = parsePeerMessage(frame);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(serializeMessage(parsed.message)).toBe(frame);
    expect(parseClientMessage(frame)).toMatchObject({ ok: false, reason: 'unknown_type' });
    expect(parseServerMessage(frame)).toMatchObject({ ok: false, reason: 'unknown_type' });
  });

  it.each(examples.slice(2))('rejects each frozen invalid frame', (frame) => {
    expect(parsePeerMessage(frame)).toMatchObject({ ok: false, code: 'INVALID_MESSAGE' });
  });

  it.each([
    ['duplicate envelope', examples[0].replace('"sequence":2', '"sequence":2,"sequence":2')],
    ['trailing character', examples[0] + '\n'],
    ['leading space', ' ' + examples[0]],
    ['negative zero', examples[0].replace('"sentAt":0', '"sentAt":-0')],
    ['exponent', examples[0].replace('"sequence":2', '"sequence":2e0')],
    ['fraction', examples[0].replace('"sequence":2', '"sequence":2.0')],
    ['escaped ASCII', examples[0].replace('Ready', String.raw`\u0052eady`)],
    ['escaped surrogate pair', examples[0].replace('🙂', String.raw`\ud83d\ude42`)],
    ['escaped slash', chat('/').replace('"/"', String.raw`"\/"`)],
    [
      'alternate payload order',
      examples[1].replace(
        '"senderId":"BBBBBBBBBBBBBBBB","recipientId":"CCCCCCCCCCCCCCCC"',
        '"recipientId":"CCCCCCCCCCCCCCCC","senderId":"BBBBBBBBBBBBBBBB"',
      ),
    ],
  ])('rejects the alternate wire spelling %s', (_name, frame) => {
    expect(parsePeerMessage(frame)).toMatchObject({ ok: false, reason: 'noncanonical_social' });
  });

  it('keeps decoded-field behavior for non-social families', () => {
    expect(
      parseClientMessage(' ' + envelope('ROOM_CREATE', {}, { sentAt: 0 }) + '\n'),
    ).toMatchObject({ ok: true });
    const parsed = parsePeerMessage(examples[0]);
    if (!parsed.ok || parsed.message.type !== 'CHAT') throw new Error('Invalid CHAT fixture.');
    const { sessionId, negotiationId, senderId, recipientId } = parsed.message.payload;
    const context = { sessionId, negotiationId, senderId, recipientId };
    expect(
      parsePeerMessage(
        JSON.stringify(
          {
            type: 'PEER_HELLO',
            protocolVersion: PROTOCOL_VERSION,
            sequence: 0,
            sentAt: 0,
            payload: context,
          },
          null,
          2,
        ),
      ),
    ).toMatchObject({ ok: true });
  });

  it('measures the 259, 899, 579 and 276 byte bounds with actual serialized frames', () => {
    const quoteFrame = chat('"'.repeat(320));
    const emojiFrame = chat('🙂'.repeat(80));
    const parsed = parsePeerMessage(examples[1]);
    if (!parsed.ok || parsed.message.type !== 'REACTION')
      throw new Error('Invalid REACTION fixture.');
    const reactionFrame = serializeMessage({
      ...parsed.message,
      sequence: Number.MAX_SAFE_INTEGER,
      sentAt: Number.MAX_SAFE_INTEGER,
    });
    expect([chat(''), quoteFrame, emojiFrame, reactionFrame].map(utf8ByteLength)).toEqual([
      259, 899, 579, 276,
    ]);
    for (const frame of [quoteFrame, emojiFrame, reactionFrame]) {
      expect(parsePeerMessage(frame).ok).toBe(true);
    }
    expect(parsePeerMessage(chat('')).ok).toBe(false);
    expect(parsePeerMessage(' '.repeat(MAX_PEER_MESSAGE_BYTES + 1))).toMatchObject({
      ok: false,
      reason: 'too_large',
    });
  });

  it.each(REACTION_IDS)('validates the fixed reaction %s', (reaction) => {
    expect(parsePeerMessage(examples[1].replace('thumbs_up', reaction))).toMatchObject({
      ok: true,
    });
  });

  it.each(['€'.repeat(106) + 'ab', '  हिन्दी é 🙋‍♀️', '"\\\n / <a> &', '中文', 'مرحبا'])(
    'preserves permitted scalar text',
    (input) => {
      expect(isChatText(input)).toBe(true);
      expect(parsePeerMessage(chat(input))).toMatchObject({
        ok: true,
        message: { payload: { text: input } },
      });
    },
  );

  it.each([
    '',
    ' \n\u2003',
    'a'.repeat(321),
    '🙂'.repeat(80) + 'x',
    'x\t',
    'x\r\n',
    '\uD800x',
    'x\uDC00',
    'x\u0085',
    'x\u0000',
    'x\u007F',
    'x\u202e',
    'x\u061C',
  ])('refuses an invalid text fixture', (input) => {
    expect(isChatText(input)).toBe(false);
    expect(parsePeerMessage(chat(input))).toMatchObject({ ok: false, reason: 'invalid_payload' });
  });
});
