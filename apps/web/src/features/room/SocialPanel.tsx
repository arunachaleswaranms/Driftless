import {
  MAX_CHAT_TEXT_BYTES,
  REACTION_IDS,
  hasUnsupportedChatCharacters,
  isChatText,
  type ReactionId,
} from '@driftless/protocol';
import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { RoomController } from './roomController.ts';
import { FAILURE_TEXT, UNSUPPORTED_CHAT, type PublicFailure } from './roomText.ts';
import type { SocialSendOutcome } from './socialAdmission.ts';
import type { SocialSnapshot } from './socialController.ts';
import { useSocialAnnouncement, useSocialView } from './socialView.ts';

const MAX_DRAFT_UNITS = 1024;

const REACTIONS: Record<ReactionId, { label: string; symbol: string }> = {
  thumbs_up: { label: 'Thumbs up', symbol: '👍' },
  heart: { label: 'Heart', symbol: '❤️' },
  laugh: { label: 'Laugh', symbol: '😄' },
  surprise: { label: 'Surprise', symbol: '😮' },
};

const OUTCOME_FAILURE: Record<
  Exclude<SocialSendOutcome, 'handed_off' | 'native_failure'>,
  PublicFailure
> = {
  busy: 'SOCIAL_BUSY',
  limited: 'SOCIAL_LIMIT',
  unavailable: 'SOCIAL_OFF',
  invalid: 'SOCIAL_INPUT',
};

interface Draft {
  owner: number;
  text: string;
  oversizedEdit: boolean;
  feedback: string;
}

const emptyDraft = (owner: number): Draft => ({
  owner,
  text: '',
  oversizedEdit: false,
  feedback: '',
});

export function SocialPanel({
  controller,
  reconnecting,
}: {
  controller: RoomController;
  reconnecting: boolean;
}) {
  const social = useSocialView(controller);
  const { draftGeneration: owner, available, interrupted } = social;
  const [draft, setDraft] = useState(() => emptyDraft(owner));
  const [pickerOwner, setPickerOwner] = useState<number | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const composition = useRef({ owner, active: false, endedAt: -Infinity });
  const draftCurrent = draft.owner === owner;
  const text = draftCurrent ? draft.text : '';
  const pickerOpen = pickerOwner === owner;
  const getDraftGeneration = useCallback(
    () => controller.getSocialView().draftGeneration,
    [controller],
  );
  const getReactionGeneration = useCallback(
    () => controller.getSocialView().reactionGeneration,
    [controller],
  );
  const chatAnnouncement = useSocialAnnouncement(social.history, owner, true, getDraftGeneration);
  const reactionAnnouncement = useSocialAnnouncement(
    social.reactions,
    social.reactionGeneration,
    available,
    getReactionGeneration,
  );

  if (!draftCurrent) setDraft(emptyDraft(owner));
  if (pickerOwner !== null && pickerOwner !== owner) setPickerOwner(null);

  function feedback(text: string, failure?: PublicFailure) {
    if (failure !== undefined) controller.notePresentationFailure(failure);
    setDraft((current) => ({ ...current, feedback: text }));
  }

  function outcome(result: SocialSendOutcome, chat: boolean) {
    if (controller.getSocialView().draftGeneration !== owner) return;
    if (result === 'handed_off') {
      if (chat) setDraft({ ...emptyDraft(owner), feedback: 'Handed to connection.' });
    } else if (result !== 'native_failure') {
      const failure = OUTCOME_FAILURE[result];
      feedback(FAILURE_TEXT[failure], failure);
    }
  }

  function send() {
    const current = controller.getSocialView();
    if (
      current.draftGeneration !== owner ||
      !current.available ||
      (composition.current.owner === owner && composition.current.active)
    )
      return;
    const normalized = text.replace(/\r\n?/g, '\n');
    if (draft.oversizedEdit || !isChatText(normalized)) {
      const message = hasUnsupportedChatCharacters(normalized)
        ? UNSUPPORTED_CHAT
        : FAILURE_TEXT.SOCIAL_INPUT;
      feedback(message, 'SOCIAL_INPUT');
      return;
    }
    outcome(controller.social.sendChat(text), true);
  }

  function composerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey) return;
    const ime = composition.current;
    // Chromium can expose the legacy IME key together with isComposing=false.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    const imeKey = event.keyCode === 229;
    if (event.nativeEvent.isComposing || imeKey || (ime.owner === owner && ime.active)) return;
    // Some engines finish composition before reporting the confirming Enter.
    event.preventDefault();
    if (ime.owner === owner && performance.now() - ime.endedAt <= 50) {
      ime.endedAt = -Infinity;
      return;
    }
    if (!event.repeat) send();
  }

  return (
    <section className="room-social" aria-labelledby="room-social-heading">
      <h3 id="room-social-heading">Chat and reactions</h3>
      <p className="room-note" aria-live="polite">
        {available
          ? 'Chat and reactions are available.'
          : interrupted || reconnecting
            ? FAILURE_TEXT.SOCIAL_OFF
            : 'Chat and reactions are unavailable.'}
      </p>
      <ChatHistory key={social.pairGeneration} history={social.history} available={available} />
      <div className="visually-hidden" role="status" aria-label="Chat activity" aria-atomic="true">
        {chatAnnouncement !== undefined ? (
          <span key={chatAnnouncement}>New chat activity.</span>
        ) : null}
      </div>
      <div className="room-field">
        <label htmlFor="room-chat-input">Message</label>
        <textarea
          className="room-input room-chat-input"
          id="room-chat-input"
          dir="auto"
          autoComplete="off"
          spellCheck={false}
          rows={3}
          readOnly={!available && !interrupted}
          aria-describedby="room-chat-help room-chat-feedback"
          value={text}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (value.length > MAX_DRAFT_UNITS) {
              setDraft({ ...draft, oversizedEdit: true, feedback: FAILURE_TEXT.SOCIAL_INPUT });
              controller.notePresentationFailure('SOCIAL_INPUT');
            } else {
              setDraft({ owner, text: value, oversizedEdit: false, feedback: '' });
            }
          }}
          onCompositionStart={() => {
            composition.current = { owner, active: true, endedAt: -Infinity };
          }}
          onCompositionEnd={() => {
            composition.current = { owner, active: false, endedAt: performance.now() };
          }}
          onKeyUp={(event) => {
            if (event.key === 'Enter' && composition.current.owner === owner)
              composition.current.endedAt = -Infinity;
          }}
          onKeyDown={composerKey}
        />
        <p className="room-note" id="room-chat-help">
          {MAX_CHAT_TEXT_BYTES} UTF-8 bytes maximum. Shift+Enter adds a line.
        </p>
        <div className="room-actions">
          <button className="button" type="button" aria-disabled={!available} onClick={send}>
            Send
          </button>
          <button
            className="button button-secondary"
            type="button"
            ref={opener}
            aria-expanded={pickerOpen}
            aria-controls="room-reactions"
            aria-disabled={!available}
            onClick={() => {
              if (controller.getSocialView().available) setPickerOwner(pickerOpen ? null : owner);
            }}
          >
            Reactions
          </button>
        </div>
        <p role="status" id="room-chat-feedback" className="room-note">
          {draftCurrent ? draft.feedback : ''}
        </p>
      </div>
      <div
        id="room-reactions"
        className="room-actions"
        role="group"
        aria-label="Choose a reaction"
        hidden={!pickerOpen}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          setPickerOwner(null);
          opener.current?.focus();
        }}
      >
        {REACTION_IDS.map((id) => (
          <button
            key={id}
            className="button button-secondary"
            type="button"
            aria-label={REACTIONS[id].label}
            aria-disabled={!available}
            onClick={() => {
              const current = controller.getSocialView();
              if (current.available && current.draftGeneration === owner)
                outcome(controller.social.sendReaction(id), false);
            }}
          >
            <span aria-hidden="true">{REACTIONS[id].symbol}</span>
          </button>
        ))}
      </div>
      <ul className="room-reaction-activity" aria-label="Active reactions">
        {social.reactions.map((entry) => (
          <li key={entryKey(entry)}>
            <span aria-hidden="true">{REACTIONS[entry.reaction].symbol}</span>
            <span className="visually-hidden">
              {entry.direction === 'local' ? 'You' : 'Other participant'}:{' '}
              {REACTIONS[entry.reaction].label}
            </span>
          </li>
        ))}
      </ul>
      <div
        className="visually-hidden"
        role="status"
        aria-label="Reaction activity"
        aria-atomic="true"
      >
        {reactionAnnouncement !== undefined ? (
          <span key={reactionAnnouncement}>New reaction.</span>
        ) : null}
      </div>
    </section>
  );
}

const keys = new WeakMap<object, number>();
let nextKey = 0;
function entryKey(entry: object): number {
  const existing = keys.get(entry);
  if (existing !== undefined) return existing;
  const key = ++nextKey;
  keys.set(entry, key);
  return key;
}

interface ReadingPosition {
  atEnd: boolean;
  anchors: { node: Element; offset: number }[];
}

function ChatHistory({
  history,
  available,
}: {
  history: SocialSnapshot['history'];
  available: boolean;
}) {
  const log = useRef<HTMLDivElement>(null);
  const reading = useRef<ReadingPosition>({ atEnd: true, anchors: [] });

  function recordPosition(element: HTMLDivElement) {
    const origin = element.getBoundingClientRect().top;
    const atEnd = element.scrollHeight - element.clientHeight - element.scrollTop <= 2;
    const rows = element.querySelectorAll('li');
    const anchors: ReadingPosition['anchors'] = [];
    if (!atEnd) {
      for (const node of rows) {
        const rect = node.getBoundingClientRect();
        if (rect.bottom > origin) anchors.push({ node, offset: rect.top - origin });
      }
    }
    reading.current = { atEnd, anchors };
  }

  useLayoutEffect(() => {
    const element = log.current;
    if (element === null) return;
    function restore() {
      if (element === null) return;
      const { atEnd, anchors } = reading.current;
      if (atEnd) element.scrollTop = element.scrollHeight;
      else {
        const anchor = anchors.find(({ node }) => node.isConnected);
        if (anchor !== undefined) {
          element.scrollTop +=
            anchor.node.getBoundingClientRect().top -
            element.getBoundingClientRect().top -
            anchor.offset;
        }
      }
      recordPosition(element);
    }
    restore();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(restore);
    resize?.observe(element);
    if (element.firstElementChild !== null) resize?.observe(element.firstElementChild);
    return () => {
      resize?.disconnect();
    };
  }, [history]);

  return (
    <>
      <div
        className="room-chat-log"
        ref={log}
        role="region"
        aria-label="Chat history"
        tabIndex={0}
        onScroll={(event) => {
          recordPosition(event.currentTarget);
        }}
      >
        {history.length === 0 && available ? <p>No messages yet</p> : null}
        <ol>
          {history.map((entry) => (
            <li key={entryKey(entry)}>
              <span className="room-chat-author">
                {entry.direction === 'local' ? 'You' : 'Other participant'}
              </span>
              <bdi dir="auto" className="room-chat-text">
                {entry.text}
              </bdi>
            </li>
          ))}
        </ol>
      </div>
      <button
        className="button button-secondary"
        type="button"
        onClick={() => {
          const element = log.current;
          if (element === null) return;
          element.scrollTop = element.scrollHeight;
          recordPosition(element);
        }}
      >
        Jump to latest
      </button>
    </>
  );
}
