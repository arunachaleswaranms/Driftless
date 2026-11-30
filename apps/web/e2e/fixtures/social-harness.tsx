import { createRoot } from 'react-dom/client';
import { useRef, useState } from 'react';
import { LocalMediaPanel } from '../../src/features/local-media/LocalMediaPanel.tsx';
import {
  initialLocalMediaState,
  localMediaReducer,
  type LocalMediaAction,
} from '../../src/features/local-media/localMediaState.ts';
import { RoomPanel } from '../../src/features/room/RoomPanel.tsx';
import { createBrowserRoomController } from '../../src/features/room/browserRoomController.ts';
import { loadedRecoveryObserver } from './loaded-social-recovery.ts';
import type { SocialIntents } from '../../src/features/room/socialController.ts';

declare global {
  interface Window {
    phase4bSocial: SocialIntents;
    phase4bDispatches: { CHAT: number; REACTION: number };
  }
}

// This entry is bundled only in the test process and fulfilled through
// a private loopback test server. It mounts the normal Room and Local Sync components.
const root = document.getElementById('root');
if (!root) throw new Error('Test mount point unavailable.');
const room = createBrowserRoomController();
window.phase4bSocial = room.social;
window.startPhase4bLoaded = (kind) => {
  window.phase4bLoaded = loadedRecoveryObserver(room, kind);
};
window.phase4bDispatches = { CHAT: 0, REACTION: 0 };
let previous = room.social.getSnapshot();
room.social.subscribe(() => {
  const snapshot = room.social.getSnapshot();
  const chat = snapshot.history.at(-1);
  const reaction = snapshot.reactions.at(-1);
  if (chat !== previous.history.at(-1) && chat?.direction === 'remote') {
    window.phase4bDispatches.CHAT += 1;
  }
  if (reaction !== previous.reactions.at(-1) && reaction?.direction === 'remote') {
    window.phase4bDispatches.REACTION += 1;
  }
  previous = snapshot;
});

function Harness() {
  const [media, setMedia] = useState(initialLocalMediaState);
  const current = useRef(media);
  function dispatch(action: LocalMediaAction) {
    const next = localMediaReducer(current.current, action);
    current.current = next;
    room.localSync.updateMedia(next.selection);
    setMedia(next);
  }
  return (
    <>
      <LocalMediaPanel localSync={room.localSync} media={{ state: media, dispatch }} />
      <RoomPanel controller={room} />
    </>
  );
}

createRoot(root).render(<Harness />);
