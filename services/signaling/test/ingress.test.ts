import { describe, expect, it } from 'vitest';
import type { RoomId } from '@driftless/protocol';
import { AdmissionLimiter } from '../src/admission.js';
import { createServiceClock } from '../src/clock.js';
import { directSource, trustedSource } from '../src/ingress.js';
import { createJsonLogger } from '../src/logger.js';

const assertAddress = (...addresses: string[]) =>
  trustedSource(
    addresses.flatMap((address, index) => [
      index === 0 ? 'Driftless-Client-Address' : 'dRIFTLESS-cLIENT-aDDRESS',
      address,
    ]),
  );

describe('AC-4A-001 source inputs', () => {
  it('rejects absent, invalid and non-loopback direct peers', () => {
    for (const peer of [undefined, '', 'localhost', '192.0.2.1', '2001:db8::1', '::1%lo']) {
      expect(directSource(peer)).toBeUndefined();
    }
    for (const peer of ['127.0.0.1', '::ffff:127.0.0.1', '::1']) {
      expect(directSource(peer)).toBeDefined();
    }
  });

  it('requires one and only one strict assertion before attribution', () => {
    expect(trustedSource(['Forwarded', 'for=192.0.2.1'])).toBeUndefined();
    expect(assertAddress('192.0.2.1', '192.0.2.2')).toBeUndefined();
    for (const value of [
      '',
      '192.0.02.1',
      '192.0.2.1:80',
      '192.0.2.1,192.0.2.2',
      '192.0.2.1 ',
      '::1%lo',
      '[::1]',
      'localhost',
      '192.0.2.\uFF10',
      'a'.repeat(46),
    ]) {
      expect(assertAddress(value)).toBeUndefined();
    }
    expect(assertAddress('192.0.2.1')).toBeDefined();
    expect(assertAddress('2001:db8:abcd:1:ffff:ffff:192.0.2.1')).toBeDefined();
  });

  it('normalizes mapped IPv4 and groups native IPv6 at /64 before keying', () => {
    const limiter = new AdmissionLimiter(0);
    const tag = (raw: string) => {
      const bytes = assertAddress(raw);
      if (bytes === undefined) throw new Error('Expected a valid fixture address.');
      return limiter.sourceTag(bytes);
    };
    expect(tag('::ffff:c000:201')).toBe(tag('192.0.2.1'));
    expect(tag('::FFFF:192.0.2.1')).toBe(tag('192.0.2.1'));
    expect(tag('2001:db8:abcd:1:ffff:ffff:192.0.2.1')).toBe(tag('2001:0db8:abcd:0001::1'));
    expect(tag('2001:db8:abcd:1::1')).not.toBe(tag('2001:db8:abcd:2::1'));
    expect(tag('192.0.2.1')).not.toBe(tag('192.0.2.2'));
  });
});

describe('service clocks and bounded outputs', () => {
  it('anchors Unix time to monotonic elapsed milliseconds across wall steps', () => {
    let wall = 1_800_000_000_000;
    let monotonic = 100.5;
    const clock = createServiceClock(
      () => wall,
      () => monotonic,
    );
    expect(clock()).toBe(wall);
    wall -= 24 * 3600 * 1000;
    monotonic += 1000.9;
    expect(clock()).toBe(1_800_000_001_000);
    wall += 48 * 3600 * 1000;
    monotonic += 0.2;
    expect(clock()).toBe(1_800_000_001_001);
  });

  it('drops log records while blocked and retains the frozen count and byte bounds', () => {
    let now = 0;
    const lines: string[] = [];
    const sink = {
      writableNeedDrain: true,
      write(line: string) {
        lines.push(line);
        return true;
      },
    };
    const logger = createJsonLogger(sink, () => now);
    const log = () => {
      logger.log({ event: 'server_stopped' });
    };
    for (let i = 0; i < 3000; i += 1) log();
    expect(lines).toHaveLength(0);
    sink.writableNeedDrain = false;
    for (let i = 0; i < 40; i += 1) log();
    expect(lines).toHaveLength(32);
    for (now = 1; now <= 10_000; now += 1) log();
    expect(lines).toHaveLength(112);
    expect(lines.every((line) => Buffer.byteLength(line) <= 512)).toBe(true);
    expect(Buffer.byteLength(lines.join(''))).toBeLessThanOrEqual(57_344);
  });
});

describe('keyed admission', () => {
  it.each([
    ['upgrade', 64, 32, 16, 250],
    ['create', 16, 500, 4, 10_000],
    ['join', 48, 84, 12, 500],
    ['resume', 32, 63, 16, 250],
  ] as const)(
    'enforces both %s buckets and exact refill boundaries',
    (op, globalBurst, globalTick, sourceBurst, sourceTick) => {
      const sourceLimits = new AdmissionLimiter(0);
      const sourceTag = sourceLimits.sourceTag(Uint8Array.of(192, 0, 2, 1));
      for (let index = 0; index < sourceBurst; index += 1)
        expect(sourceLimits.permit(op, sourceTag, 0)).toBe(true);
      expect(sourceLimits.permit(op, sourceTag, 0)).toBe(false);
      expect(sourceLimits.permit(op, sourceTag, sourceTick - 1)).toBe(false);
      expect(sourceLimits.permit(op, sourceTag, sourceTick)).toBe(true);

      const globalLimits = new AdmissionLimiter(0);
      const tag = (index: number) => globalLimits.sourceTag(Uint8Array.of(192, 0, 2, index));
      for (let index = 0; index < globalBurst; index += 1)
        expect(globalLimits.permit(op, tag(index), 0)).toBe(true);
      expect(globalLimits.permit(op, tag(globalBurst), globalTick - 1)).toBe(false);
      expect(globalLimits.permit(op, tag(globalBurst), globalTick)).toBe(true);
    },
  );

  it('caps source and target records, charges overflow, and evicts only idle keys', () => {
    const limiter = new AdmissionLimiter(0);
    const source = (index: number) =>
      limiter.sourceTag(Uint8Array.of(192, 0, index >> 8, index & 255));
    const room = (index: number) => {
      const bytes = Buffer.alloc(16);
      bytes.writeUInt32BE(index);
      return bytes.toString('base64url') as RoomId;
    };
    let now = 0;
    for (let i = 0; i < 1024; i += 1) {
      expect(limiter.permit('upgrade', source(i), now)).toBe(true);
      if (i < 512) expect(limiter.permitJoinTarget(room(i), now)).toBe(true);
      now += 32;
    }
    expect(limiter.keyCounts).toStrictEqual({ source: 1024, room: 512 });
    for (let i = 0; i < 8; i += 1)
      expect(limiter.permit('upgrade', source(1024 + i), now)).toBe(true);
    expect(limiter.permit('upgrade', source(1032), now)).toBe(false);
    for (let i = 0; i < 4; i += 1) expect(limiter.permitJoinTarget(room(512 + i), now)).toBe(true);
    expect(limiter.permitJoinTarget(room(516), now + 1999)).toBe(false);
    expect(limiter.permitJoinTarget(room(516), now + 2000)).toBe(true);
    limiter.sweep(119_999);
    expect(limiter.keyCounts).toStrictEqual({ source: 1024, room: 512 });
    limiter.sweep(120_000);
    expect(limiter.keyCounts).toStrictEqual({ source: 1023, room: 511 });
    limiter.clear();
    expect(limiter.keyCounts).toStrictEqual({ source: 0, room: 0 });
  });
});
