import { edgeTls, readConfig, verifyOrigin } from './config.mjs';
import { createLogger } from './logger.mjs';
import { createEdge, verifyOriginReady } from './server.mjs';
import { verifyStatic } from './static.mjs';

const logger = createLogger();
const controller = new AbortController();
let edge;
let stopping;

function stop() {
  if (stopping) return;
  controller.abort();
  if (edge) {
    stopping = edge.close().then((closed) => {
      logger(closed ? 'shutdown_complete' : 'shutdown_failed');
      if (!closed) process.exit(1);
    });
  }
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
try {
  const [path, permission, ...extra] = process.argv.slice(2);
  const config = readConfig(path);
  if (
    extra.length > 0 ||
    (config.mode === 'public' && permission !== '--operator-authorized-public-bind') ||
    (config.mode === 'private' && permission !== undefined)
  )
    throw new Error('Invalid edge invocation');
  const secureContext = edgeTls(config);
  const assets = verifyStatic(config.distribution, config.manifest);
  const checkOrigin = verifyOrigin(config);
  await verifyOriginReady(config, checkOrigin, controller.signal);
  if (controller.signal.aborted) throw new Error('Edge startup interrupted');
  edge = createEdge({ config, secureContext, checkOrigin, assets, log: logger });
  await edge.listen();
  if (!controller.signal.aborted) logger('ready');
} catch {
  logger('startup_failed');
  process.exitCode = 1;
  if (edge && !(await edge.close())) process.exit(1);
}
