import { chromium } from '@playwright/test';

function endpointURL(value) {
  const url = new URL(value);
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]'].includes(url.hostname) ||
    !url.port ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('Expected a dedicated loopback CDP endpoint.');
  return url.origin;
}

export async function connectDedicatedPair(
  endpoints,
  candidates,
  connect = chromium.connectOverCDP.bind(chromium),
) {
  if (
    !Array.isArray(endpoints) ||
    endpoints.length !== 2 ||
    !Array.isArray(candidates) ||
    candidates.length !== 2
  )
    throw new Error('Expected two CDP endpoints and two page URLs.');
  const urls = endpoints.map(endpointURL);
  if (urls[0] === urls[1]) throw new Error('Expected two separate CDP endpoints.');
  const browsers = [];
  let closing;
  const disconnect = () => {
    closing ??= Promise.allSettled(browsers.map((browser) => browser.close()));
    return closing;
  };
  try {
    for (const url of urls) browsers.push(await connect(url, { timeout: 5000 }));
    const pages = browsers.map((browser, index) => {
      const matches = browser
        .contexts()
        .flatMap((context) => context.pages())
        .filter((page) => page.url() === candidates[index]);
      if (matches.length !== 1)
        throw new Error('Expected exactly one designated page per endpoint.');
      return matches[0];
    });
    return { pages, versions: browsers.map((browser) => browser.version()), disconnect };
  } catch {
    await disconnect();
    throw new Error('Dedicated CDP pair unavailable.');
  }
}
