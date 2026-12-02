import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createLogger } from '../logger.mjs';

test('logs are fixed, rate limited, bounded in size and dropped during backpressure', () => {
  const writer = new EventEmitter();
  const lines = [];
  let drain = true;
  let time = 0;
  writer.write = (line) => {
    lines.push(line);
    return drain;
  };
  const log = createLogger(writer, () => time);
  log('PRIVATE_SENTINEL', 0);
  for (let i = 0; i < 1000; i++) log('request', 5250);
  assert.equal(lines.length, 32);
  time = 1000;
  drain = false;
  for (let i = 0; i < 1000; i++) log('origin', 5250);
  assert.equal(lines.length, 33);
  drain = true;
  writer.emit('drain');
  for (let i = 0; i < 1000; i++) log('tls', 'PRIVATE_SENTINEL');
  assert.equal(lines.length, 40);
  const max = Math.max(...lines.map((line) => Buffer.byteLength(line)));
  assert.equal(max, 33);
  assert.ok(!lines.some((line) => line.includes('PRIVATE_SENTINEL')));
  console.log(JSON.stringify({ emitted: lines.length, maximumRecordBytes: max }));
});
