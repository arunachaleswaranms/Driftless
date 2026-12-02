import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ownership } from '../ownership.mjs';

function setup() {
  let time = 0;
  const book = new Ownership(() => time);
  const admit = () => book.accept({ destroy() {} }, time);
  const at = (value) => {
    time = value;
  };
  const close = (record) => {
    book.teardown(record);
    record.downstreamClosed = true;
    book.settle(record);
  };
  return { book, admit, at, close };
}

for (const age of [4999, 5000, 5001]) {
  test(`commit at acceptance age ${age} ms`, () => {
    const { book, admit, at } = setup();
    const record = admit();
    assert.equal(book.reserve(record), true);
    at(age);
    assert.equal(book.commit(record), age < 5000);
    assert.equal(book.count.pending, age < 5000 ? 0 : 1);
  });
}

for (const before of ['sweep', 'close', 'shutdown']) {
  test(`late callback cannot reactivate after ${before}`, () => {
    const { book, admit, at, close } = setup();
    const record = admit();
    assert.equal(book.reserve(record), true);
    at(5000);
    if (before === 'sweep') book.sweep();
    if (before === 'close') close(record);
    if (before === 'shutdown') book.stop();
    assert.equal(book.commit(record), false);
    close(record);
    close(record);
    assert.deepEqual(book.count, { pending: 0, upgraded: 0, static: 0, health: 0 });
  });
}

test('mixed occupancy protects existing upgrades and retains closing charges', () => {
  const { book, admit, close } = setup();
  for (let n = 0; n < 255; n++) {
    const record = admit();
    assert.ok(book.reserve(record));
    assert.ok(book.commit(record));
  }
  const reserved = admit();
  const refused = admit();
  assert.ok(book.reserve(reserved));
  assert.equal(book.reserve(refused), false);
  assert.equal(book.count.upgraded, 256);
  assert.equal(book.count.pending, 2);
  assert.ok(book.commit(reserved));
  for (let n = 1; n < 128; n++) assert.ok(admit());
  assert.equal(admit(), undefined);
  reserved.upstream = { destroy() {} };
  close(reserved);
  assert.equal(book.count.upgraded, 256);
  reserved.upstreamClosed = true;
  book.settle(reserved);
  book.settle(reserved);
  assert.equal(book.count.upgraded, 255);
  assert.ok(book.reserve(refused));
  assert.ok(book.commit(refused));
  book.stop();
  for (const record of book.records) close(record);
  assert.equal(book.records.size, 0);
});

test('classification transfers one pending charge to a bounded non-signaling pool', () => {
  const { book, admit, at, close } = setup();
  const health = admit();
  const staticFile = admit();
  at(4999);
  assert.ok(book.classify(health, 'health'));
  assert.ok(book.classify(staticFile, 'static'));
  assert.equal(book.classify(admit(), 'health'), false);
  at(5000);
  book.sweep();
  assert.equal(health.state, 'closing');
  assert.equal(staticFile.state, 'static');
  close(health);
  close(staticFile);
  assert.equal(book.count.health, 0);
  assert.equal(book.count.static, 0);
});
