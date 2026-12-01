import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function treeDigest(directory, include = () => true) {
  const files = (await readdir(directory, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && include(entry.name))
    .map((entry) => resolve(entry.parentPath, entry.name))
    .sort();
  const digest = createHash('sha256');
  for (const file of files) {
    digest.update(file.slice(directory.length + 1));
    digest.update('\0');
    digest.update(sha256(await readFile(file)));
  }
  return digest.digest('hex');
}

export async function webArtifacts(directory) {
  const html = await readFile(resolve(directory, 'index.html'), 'utf8');
  const entries = [
    ...html.matchAll(/<script type="module"[^>]*src="(\/assets\/[a-zA-Z0-9_.-]+\.js)"/g),
  ];
  if (entries.length !== 1) throw new Error('Unexpected application bundle graph.');
  const entry = entries[0][1];
  const artifact = await readFile(resolve(directory, '.' + entry), 'utf8');
  const worker = await readFile(resolve(directory, 'sw.js'), 'utf8');
  for (const text of [html, artifact, worker]) {
    if (
      /__driftlessPhase4Measurement|phase4bSocial|phase4bDispatches|phase3Qualification|remote-debugging-port/.test(
        text,
      )
    )
      throw new Error('Private observer marker in production artifact.');
  }
  const scripts = (await readdir(resolve(directory, 'assets'))).filter((file) =>
    file.endsWith('.js'),
  );
  if (scripts.length !== 1) throw new Error('Unaccounted browser scripts.');
  return {
    entry,
    html: sha256(html),
    bundle: sha256(artifact),
    worker: sha256(worker),
    dist: await treeDigest(directory),
  };
}

/** Verify exact executed script bytes once, before the timed room workload. */
export async function verifyExecuted(page, origin, artifacts) {
  const session = await page.context().newCDPSession(page);
  try {
    const parsed = [];
    session.on('Debugger.scriptParsed', ({ url, scriptId }) => {
      if (url === origin + artifacts.entry && parsed.length < 2) parsed.push(scriptId);
    });
    await session.send('Debugger.enable');
    // CDP reports scripts already loaded in the designated document at enable.
    // The following navigation supplies the response and a fresh script owner.
    parsed.length = 0;
    const response = await page.goto(origin);
    if (!response || sha256(await response.body()) !== artifacts.html)
      throw new Error('Executed HTML identity mismatch.');
    await page.locator('section[aria-labelledby="room-heading"]').waitFor({ state: 'visible' });
    if (parsed.length !== 1) throw new Error('Executed script owner ambiguous.');
    const { scriptSource } = await session.send('Debugger.getScriptSource', {
      scriptId: parsed[0],
    });
    if (sha256(scriptSource) !== artifacts.bundle)
      throw new Error('Executed script identity mismatch.');
    const worker = await page.request.get(origin + '/sw.js');
    if (!worker.ok() || sha256(await worker.body()) !== artifacts.worker)
      throw new Error('Served worker identity mismatch.');
    if (await page.evaluate(() => Object.hasOwn(window, '__driftlessPhase4Measurement')))
      throw new Error('Unauthenticated page exposes an observer.');
    return true;
  } finally {
    await session.detach();
  }
}
