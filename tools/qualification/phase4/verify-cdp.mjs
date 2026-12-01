// Exercises two private CDP browser processes. Neither endpoint connects to
// Android or to a public page. No measurement or device collection starts.
import assert from 'node:assert/strict';
import { connectDedicatedPair } from './cdp.mjs';
import { launchDedicatedBrowsers } from './private-browsers.mjs';

let pair;
const external = await launchDedicatedBrowsers('about:blank');
try {
  const { endpoints } = external;
  const selection = ['about:blank', 'about:blank'];
  await assert.rejects(connectDedicatedPair([endpoints[0], endpoints[0]], selection), /separate/);
  await assert.rejects(
    connectDedicatedPair([endpoints[0], 'http://example.invalid:9222'], selection),
    /loopback/,
  );
  pair = await connectDedicatedPair(endpoints, selection);
  assert.ok(
    (await Promise.all(pair.pages.map((page) => page.evaluate(() => performance.now())))).every(
      Number.isFinite,
    ),
  );
  await pair.disconnect();
  assert.ok(await external.survived());
  await assert.rejects(
    pair.pages[0].evaluate(() => performance.now()),
    /closed/,
  );
  pair = await connectDedicatedPair(endpoints, selection);
  const duplicate = await pair.pages[0].context().newPage();
  try {
    await assert.rejects(
      connectDedicatedPair(endpoints, selection),
      /Dedicated CDP pair unavailable/,
    );
  } finally {
    await duplicate.close();
  }
  // The fixture owns the child processes. Closing them breaks the native
  // CDP channel while the measurement client still holds its page leases.
  await external.close();
  await assert.rejects(
    pair.pages[1].evaluate(() => performance.now()),
    /closed/,
  );
  console.log(
    'Two loopback CDP connections, endpoint rejection, page ambiguity, native loss and detach survival verified.',
  );
} finally {
  await pair?.disconnect();
  await external.close();
}
