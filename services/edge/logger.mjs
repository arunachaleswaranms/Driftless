const CATEGORIES = new Set([
  'ready',
  'startup_failed',
  'shutdown_complete',
  'shutdown_failed',
  'capacity',
  'expired',
  'tls',
  'header',
  'request',
  'origin',
  'bridge',
]);

export function createLogger(writer = process.stderr, clock = () => performance.now()) {
  let tokens = 32;
  let previous = clock();
  let blocked = false;
  writer.on('error', () => {
    blocked = true;
  });
  writer.on('drain', () => {
    blocked = false;
  });
  return (event, age) => {
    if (!CATEGORIES.has(event) || blocked) return;
    const now = clock();
    tokens = Math.min(32, tokens + (Math.max(0, now - previous) * 8) / 1000);
    previous = now;
    if (tokens < 1) return;
    tokens--;
    const data = { event };
    if (Number.isFinite(age)) data.ageMs = Math.max(0, Math.min(60_000, Math.floor(age)));
    try {
      blocked = !writer.write(JSON.stringify(data) + '\n');
    } catch {
      blocked = true;
    }
  };
}
