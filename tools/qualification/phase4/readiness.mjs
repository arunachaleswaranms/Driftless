const ORDINARY = 'Connected to the other participant.';
const SIGNALING = 'Signaling is reconnecting. The peer connection is active.';
const RESTORED = 'Peer connection restored.';

export function readiness(pages, sha, { allowSignalingRecovery = false, playing = true } = {}) {
  if (!Array.isArray(pages) || pages.length !== 2) return 'ambiguous_page';
  const [host, guest] = pages;
  if (host?.role !== 'host' || guest?.role !== 'guest') return 'role';
  for (const page of pages) {
    if (page.build !== sha || page.executedBundle !== true) return 'build';
    if (page.videoCount !== 1 || !page.foreground) return 'page';
    if (page.protocol !== 2 || !page.authenticated) return 'protocol';
    if (!page.inRoom || !page.owner || !page.currentPeer || !page.usable) return 'ownership';
    const normal = page.signaling && [ORDINARY, RESTORED].includes(page.status);
    const recovering = !page.signaling && page.status === SIGNALING;
    if (!normal && !(allowSignalingRecovery && recovering)) return 'connection';
    if (!page.localFile || !page.mediaMatched || !page.mediaReady || page.mediaError)
      return 'media';
    if (!page.ready || !page.pausedBaseline || !page.readyOwnership) return 'ready';
    if (playing && (!page.hostPlay || !page.playing)) return 'play';
  }
  return 'ready';
}
