import { LocalSyncPanel } from '../local-sync/LocalSyncPanel.tsx';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type SubmitEvent,
} from 'react';
import { ConnectionDiagnosticsView } from './ConnectionDiagnosticsView.tsx';
import { createBrowserRoomController } from './browserRoomController.ts';
import type { PeerConnectionView, RoomController, SignalingView } from './roomController.ts';
import {
  FAILURE_TEXT,
  INVITE_COPY_FAILED,
  noticeError,
  statusText,
  type RoomPresentation,
} from './roomText.ts';
import { SocialPanel } from './SocialPanel.tsx';
import { useClipboardAction } from './useClipboardAction.ts';

interface RoomPanelProps {
  /** The controller to render. Defaults to one wired to this page's browser APIs. */
  controller?: RoomController;
}

const CONNECTION_TEXT: Readonly<Record<PeerConnectionView, string>> = {
  negotiating: 'Setting up',
  connecting: 'Connecting',
  connected: 'Connected',
  interrupted: 'Interrupted',
  recovering: 'Recovering',
  failed: 'Failed',
};

const SIGNALING_TEXT: Readonly<Record<SignalingView, string>> = {
  connected: 'Connected',
  reconnecting: 'Reconnecting',
};

/** Shown in place of the invite secret until the host reveals it. */
const MASK = '•'.repeat(16);

/**
 * The private two-person room: create or join, share the invite, follow the
 * peer connection, and leave. It renders the controller's state and calls its
 * actions; signaling and WebRTC live in the controller.
 */
export function RoomPanel({ controller: provided }: RoomPanelProps) {
  const [controller] = useState(() => provided ?? createBrowserRoomController());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const restoreFrom = useRef<HTMLElement | null>(null);
  const subscribe = useCallback(
    (notify: () => void) =>
      controller.subscribe(() => {
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && panelRef.current?.contains(focused))
          restoreFrom.current = focused;
        notify();
      }),
    [controller],
  );
  const state = useSyncExternalStore(subscribe, controller.getRoomView);
  const readiness = useSyncExternalStore(
    controller.localSync.subscribe,
    controller.localSync.getState,
  );
  const generation = controller.getPresentationGeneration();
  const inviteGeneration = controller.getInviteGeneration();
  const [readyNoticeGeneration, setReadyNoticeGeneration] = useState(-1);
  const madeReadyChoice = readiness.localReady || readiness.remoteReady;
  if (
    state.phase === 'in-room' &&
    state.peer?.restoration === 'fresh' &&
    madeReadyChoice &&
    readyNoticeGeneration !== generation
  ) {
    setReadyNoticeGeneration(generation);
  }
  const inviteCopy = useClipboardAction(controller.getInviteGeneration, inviteGeneration, () => {
    controller.notePresentationFailure('COPY_FAILED');
  });
  const diagnosticsCopy = useClipboardAction(
    controller.getPresentationGeneration,
    generation,
    () => {
      controller.notePresentationFailure('COPY_FAILED');
    },
  );

  // Leaving releases the room, its connections, and its credentials.
  useEffect(() => {
    const suspend = () => {
      controller.shutdown();
    };
    const resume = () => {
      controller.resumeFromSuspension();
    };
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    document.addEventListener('resume', resume);
    return () => {
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
      document.removeEventListener('resume', resume);
      controller.shutdown();
    };
  }, [controller]);

  useLayoutEffect(() => {
    const focused = restoreFrom.current;
    restoreFrom.current = null;
    if (
      focused !== null &&
      (!focused.isConnected || focused.closest('[hidden]') !== null) &&
      document.activeElement === document.body
    )
      headingRef.current?.focus();
  }, [state]);

  const error =
    state.phase === 'idle' || state.phase === 'leaving'
      ? noticeError(state.notice ?? null)
      : state.phase === 'in-room' &&
          state.peer?.connection === 'recovering' &&
          state.peer.failure === 'peer_protocol'
        ? FAILURE_TEXT.PROTOCOL
        : null;

  return (
    <section ref={panelRef} className="panel room" aria-labelledby="room-heading">
      <div>
        <h2 id="room-heading" ref={headingRef} tabIndex={-1}>
          Room
        </h2>
      </div>

      <p className="room-status" role="status" aria-label="Room connection status">
        {statusText(state, madeReadyChoice || readyNoticeGeneration === generation)}
      </p>
      {error !== null ? (
        <div className="room-alert" role="alert">
          {error}
        </div>
      ) : null}

      <RoomBody
        state={state}
        inviteCopy={inviteCopy}
        inviteGeneration={inviteGeneration}
        copyableInvite={controller.copyableInvite}
        onCreate={() => {
          controller.createRoom();
        }}
        onJoin={(roomId, inviteSecret) => {
          controller.joinRoom(roomId, inviteSecret);
        }}
        onLeave={() => {
          controller.leaveRoom();
        }}
      />
      {state.phase === 'in-room' ? (
        <>
          <LocalSyncPanel controller={controller.localSync} />
          <SocialPanel
            controller={controller}
            reconnecting={state.peer?.connection === 'recovering'}
          />
        </>
      ) : null}
      <ConnectionDiagnosticsView
        controller={controller}
        state={state}
        copyAction={diagnosticsCopy}
      />
    </section>
  );
}

interface RoomBodyProps {
  state: RoomPresentation;
  inviteCopy: ReturnType<typeof useClipboardAction>;
  inviteGeneration: number;
  copyableInvite: RoomController['copyableInvite'];
  onCreate: () => void;
  onJoin: (roomId: string, inviteSecret: string) => void;
  onLeave: () => void;
}

function RoomBody({
  state,
  inviteCopy,
  inviteGeneration,
  copyableInvite,
  onCreate,
  onJoin,
  onLeave,
}: RoomBodyProps) {
  switch (state.phase) {
    case 'idle':
      return <RoomEntry onCreate={onCreate} onJoin={onJoin} />;
    case 'opening':
      return (
        <div className="room-actions">
          <button type="button" className="button button-secondary" onClick={onLeave}>
            Cancel
          </button>
        </div>
      );
    case 'leaving':
      return null;
    case 'in-room':
      return (
        <div className="room-session">
          {state.role === 'host' && state.roomId !== undefined ? (
            <InviteDetails
              roomId={state.roomId}
              copyableInvite={copyableInvite}
              copyAction={inviteCopy}
              generation={inviteGeneration}
              occupied={state.peer !== null}
              enabled={state.signaling === 'connected' && state.peer?.signaling !== 'reconnecting'}
            />
          ) : null}
          <dl className="room-facts">
            <div>
              <dt>Your role</dt>
              <dd>{state.role === 'host' ? 'Host' : 'Guest'}</dd>
            </div>
            <div>
              <dt>Signaling</dt>
              <dd>{SIGNALING_TEXT[state.signaling]}</dd>
            </div>
            {state.peer === null ? null : (
              <div>
                <dt>Other participant&apos;s signaling</dt>
                <dd>{SIGNALING_TEXT[state.peer.signaling]}</dd>
              </div>
            )}
            <div>
              <dt>Peer connection</dt>
              <dd>
                {state.peer === null
                  ? 'Waiting for a guest'
                  : CONNECTION_TEXT[state.peer.connection]}
              </dd>
            </div>
          </dl>
          <div className="room-actions">
            <button type="button" className="button button-secondary" onClick={onLeave}>
              Leave room
            </button>
          </div>
        </div>
      );
  }
}

interface RoomEntryProps {
  onCreate: () => void;
  onJoin: (roomId: string, inviteSecret: string) => void;
}

/** Create or join. The join details live only in this form's state, and only until it is used. */
function RoomEntry({ onCreate, onJoin }: RoomEntryProps) {
  const [roomId, setRoomId] = useState('');
  const secretInput = useRef<HTMLInputElement>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const reset = () => {
      setRoomId('');
      if (secretInput.current !== null) secretInput.current.value = '';
      setRevealed(false);
    };
    const hide = () => {
      if (document.hidden) setRevealed(false);
    };
    window.addEventListener('pagehide', reset);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('pagehide', reset);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);

  function handleJoin(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = secretInput.current;
    if (input === null) return;
    const secret = input.value;
    input.value = '';
    setRevealed(false);
    onJoin(roomId, secret);
  }

  return (
    <div className="room-entry">
      <div className="room-option">
        <h3>Start a room</h3>
        <p className="room-note">You become the host and get an invite to share with one person.</p>
        <div className="room-actions">
          <button type="button" className="button" onClick={onCreate}>
            Create room
          </button>
        </div>
      </div>

      <form className="room-option" aria-labelledby="room-join-heading" onSubmit={handleJoin}>
        <h3 id="room-join-heading">Join a room</h3>
        <div className="room-field">
          <label htmlFor="room-join-id">Room ID</label>
          <input
            id="room-join-id"
            className="room-input"
            value={roomId}
            onChange={(event) => {
              setRoomId(event.currentTarget.value);
            }}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            required
          />
        </div>
        <div className="room-field">
          <label htmlFor="room-join-secret">Invite secret</label>
          <p id="room-join-secret-hint" className="room-note">
            Sensitive: treat it like a password. It is used only to join and is not saved.
          </p>
          <input
            id="room-join-secret"
            type={revealed ? 'text' : 'password'}
            className="room-input"
            ref={secretInput}
            aria-describedby="room-join-secret-hint"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            required
          />
          <button
            type="button"
            className="button button-secondary"
            aria-pressed={revealed}
            onClick={() => {
              setRevealed((value) => !value);
            }}
          >
            Show entered secret
          </button>
        </div>
        <div className="room-actions">
          <button type="submit" className="button">
            Join room
          </button>
        </div>
      </form>
    </div>
  );
}

interface InviteDetailsProps {
  roomId: string;
  copyableInvite: RoomController['copyableInvite'];
  copyAction: ReturnType<typeof useClipboardAction>;
  generation: number;
  occupied: boolean;
  enabled: boolean;
}

function InviteDetails({
  roomId,
  copyableInvite,
  copyAction,
  generation,
  occupied,
  enabled,
}: InviteDetailsProps) {
  const [reveal, setReveal] = useState<{ generation: number; value: string } | null>(null);
  const revealed = enabled && reveal?.generation === generation ? reveal.value : undefined;

  useLayoutEffect(() => {
    function hide() {
      if (document.hidden) setReveal(null);
    }
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);

  // Discard stale revealed bytes even when the same host section stays mounted.
  if (reveal !== null && reveal.generation !== generation) setReveal(null);

  function toggleSecret() {
    if (revealed !== undefined) {
      setReveal(null);
      return;
    }
    const value = document.hidden ? undefined : copyableInvite('inviteSecret');
    if (value !== undefined) setReveal({ generation, value });
  }

  return (
    <div className="room-invite" role="group" aria-labelledby="room-invite-heading">
      <h3 id="room-invite-heading">Invite</h3>
      <p className="room-note">
        {!enabled
          ? 'Invite controls are unavailable while signaling reconnects.'
          : occupied
            ? 'The guest slot is occupied.'
            : 'Share the room ID and invite secret privately with one person you trust.'}
      </p>
      <dl className="room-facts">
        <div>
          <dt>Room ID</dt>
          <dd className="room-credential">
            <code className="room-value">{roomId}</code>
            <button
              type="button"
              aria-disabled={copyAction.busy || !enabled}
              className="button button-secondary"
              onClick={() => {
                void copyAction.copy(
                  () => copyableInvite('roomId'),
                  'Copied the room ID.',
                  INVITE_COPY_FAILED,
                );
              }}
            >
              Copy room ID
            </button>
          </dd>
        </div>
        <div>
          <dt>
            Invite secret <span className="room-sensitive">(sensitive)</span>
          </dt>
          <dd className="room-credential">
            <code className="room-value">
              {revealed !== undefined ? (
                revealed
              ) : (
                <>
                  <span aria-hidden="true">{MASK}</span>
                  <span className="visually-hidden">Hidden</span>
                </>
              )}
            </code>
            <button
              type="button"
              aria-disabled={!enabled}
              className="button button-secondary"
              aria-pressed={revealed !== undefined}
              onClick={toggleSecret}
            >
              Show invite secret
            </button>
            <button
              type="button"
              aria-disabled={copyAction.busy || !enabled}
              className="button button-secondary"
              onClick={() => {
                void copyAction.copy(
                  () => copyableInvite('inviteSecret'),
                  'Copied the invite secret.',
                  INVITE_COPY_FAILED,
                );
              }}
            >
              Copy invite secret
            </button>
          </dd>
        </div>
      </dl>
      <p className="room-note" aria-live="polite">
        {copyAction.status}
      </p>
    </div>
  );
}
