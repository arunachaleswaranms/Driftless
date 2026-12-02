import { resolve } from 'node:path';
import { buildManifest } from './static.mjs';

try {
  if (process.argv.length !== 3) throw new Error('Invalid distribution argument');
  const manifest = buildManifest(resolve(process.argv[2]));
  process.stdout.write(JSON.stringify(manifest, null, 2) + '\n');
} catch {
  process.stderr.write('Could not verify distribution inventory\n');
  process.exitCode = 1;
}
