import { formatPlaybackPosition } from './playbackSyncController.ts';
import { useState, useSyncExternalStore } from 'react';
import { bothReady, mediaMatch, readinessBlock } from '@driftless/sync-engine';
import { FAILURE_TEXT } from '../room/roomText.ts';
import type { LocalSyncController } from './localSyncController.ts';

export function LocalSyncPanel({ controller }: { controller: LocalSyncController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const playback = useSyncExternalStore(
    controller.playback.subscribe,
    controller.playback.getState,
  );
  const [target, setTarget] = useState(0);
  const match = mediaMatch(state);
  const ready = bothReady(state);
  const selectMatching = 'Select matching files, then choose Ready.';
  let status = selectMatching;
  if (state.local?.failure)
    status =
      state.local.failure === 'FILE_TOO_LARGE'
        ? 'This file exceeds the current Local Sync identity limit.'
        : 'Could not check media identity. Choose the file again.';
  else if (state.local?.playback === 'error') status = FAILURE_TEXT.MEDIA_ERROR;
  else if (state.local && !state.local.fingerprint) status = 'Checking media identity…';
  else if (state.local && !state.connected) status = 'Waiting for a healthy peer connection.';
  else if (state.local && !state.remote)
    status = 'Waiting for the other participant to choose media.';
  else if (match === 'mismatch') status = FAILURE_TEXT.MEDIA_MISMATCH;
  else if (match === 'match') status = 'Media matches.';
  return (
    <section className="local-sync" aria-labelledby="local-sync-heading">
      <h3 id="local-sync-heading">Local Sync setup</h3>
      <p role="status">{status}</p>
      {match !== 'match' && status !== selectMatching ? <p>{selectMatching}</p> : null}
      {state.local && !state.local.fingerprint && !state.local.failure ? (
        <p aria-hidden="true">{state.local.progress}% checked</p>
      ) : null}
      <p role="status">
        {ready
          ? 'Both participants are ready.'
          : `${state.localReady ? 'You are ready.' : 'You are not ready.'} ${state.remoteReady ? 'The other participant is ready.' : 'The other participant is not ready.'}`}
      </p>
      {match === 'match' && !ready ? <p>Waiting for both participants to choose Ready.</p> : null}
      <button
        type="button"
        className="button"
        disabled={playback.preparing || (!state.localReady && readinessBlock(state) !== null)}
        onClick={() => {
          if (state.localReady) controller.dispatch({ type: 'not-ready' });
          else void controller.playback.ready();
        }}
      >
        {state.localReady ? 'Not ready' : "I'm ready"}
      </button>
      {playback.error ? <p role="alert">{FAILURE_TEXT.PLAYBACK_ACTION}</p> : null}
      {playback.authority.active && playback.role === 'host' ? (
        <div role="group" aria-label="Host playback controls">
          <button
            type="button"
            className="button"
            onClick={() => {
              void controller.playback.play();
            }}
          >
            Play
          </button>
          <button
            type="button"
            className="button"
            onClick={() => {
              controller.playback.pause();
            }}
          >
            Pause
          </button>
          <label>
            Seek position
            <input
              type="range"
              min="0"
              max={playback.durationMs}
              step="100"
              value={Math.min(target, playback.durationMs)}
              onChange={(event) => {
                setTarget(Number(event.currentTarget.value));
              }}
            />
          </label>
          <span>{formatPlaybackPosition(Math.min(target, playback.durationMs))}</span>
          <button
            type="button"
            className="button"
            onClick={() => {
              controller.playback.seek(Math.min(target, playback.durationMs));
            }}
          >
            Seek
          </button>
        </div>
      ) : playback.authority.pair && playback.role === 'guest' ? (
        <p>
          {playback.authority.active
            ? 'The host controls playback.'
            : 'Waiting for the host paused baseline.'}
        </p>
      ) : null}
      <p>
        Local Sync includes host-authoritative playback and automatic guest drift correction.
        Physical, long-duration and real-network synchronization qualification remains pending.
      </p>
    </section>
  );
}
