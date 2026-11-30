# @driftless/protocol

The shared, transport-neutral Driftless protocol contract: the versioned message envelope, the signaling room messages (Phase 2A), the WebRTC negotiation messages and the data-channel connection handshake (Phase 2B), session resume, signaling presence, and peer recovery (Phase 2C), the ICE server configuration messages (Phase 2D), Local Sync identity/readiness messages (Phase 3A), host PLAY/PAUSE/SEEK (Phase 3B), SYNC HEARTBEAT/OBSERVATION (Phase 3C), identifier and credential formats, size bounds, the error vocabulary, and strict parsing.

It has no runtime dependencies and uses no Node-only or browser-only API, so the same validation runs in the signaling service and in the web client. The protocol is specified in [docs/PROTOCOL.md](../../docs/PROTOCOL.md); this README describes the package.

## Scope

Phases 2A–3C freeze only what they implement:

- the common envelope, `protocolVersion: 2`;
- client → server: `ROOM_CREATE`, `ROOM_JOIN`, `ROOM_LEAVE`, `SESSION_RESUME_BEGIN`, `SESSION_RESUME_PROVE`, `RTC_CONFIG_REQUEST`, `RTC_ESTABLISHED`;
- server → client: `ROOM_CREATED`, `ROOM_JOINED`, `ROOM_LEFT`, `ROOM_PARTICIPANT_JOINED`, `ROOM_PARTICIPANT_LEFT`, `ROOM_CLOSED`, `ROOM_PARTICIPANT_CONNECTION`, `SESSION_RESUME_CHALLENGE`, `SESSION_RESUMED`, `RTC_CONFIG`, `RTC_ESTABLISHED_ACK`, `ERROR`;
- the ICE server entry `{ urls, username, credential }` of `RTC_CONFIG` (`src/rtcConfig.ts`): `stun:`/`stuns:`/`turn:`/`turns:` URLs only, credentials exactly on TURN entries, and the bounds `MAX_RTC_ICE_SERVERS` (4), `MAX_RTC_ICE_SERVER_URLS` (4), `MAX_ICE_SERVER_URL_BYTES` (300), `MAX_ICE_SERVER_USERNAME_BYTES` (128), `MAX_ICE_SERVER_CREDENTIAL_BYTES` (128), and `MAX_RTC_CONFIG_TTL_MS` (one day). The package carries derived TURN credentials; it knows nothing of how they are derived, and no secret is part of it;
- both directions, relayed by the service: `RTC_OFFER`, `RTC_ANSWER`, `ICE_CANDIDATE`, `ICE_COMPLETE`, `RTC_RECOVERY_REQUEST`, `RTC_RECOVER`;
- peer → peer on `driftless-control`: `PEER_HELLO`, `PEER_READY`, `MEDIA_INFO`, `MEDIA_MATCH`, `MEDIA_MISMATCH`, `READY`, `NOT_READY`, `PLAY`, `PAUSE`, `SEEK`, and `SYNC`, bound to session, negotiation, sender, and recipient;
- room ID, invite secret, participant ID, negotiation ID, session ID, resume secret, resume challenge, and resume proof formats;
- the canonical resume proof input, `resumeProofInput` (76 bytes; see `src/resume.ts`). The package computes no hash: endpoints use their own platform cryptography over exactly these bytes;
- the bounds `MAX_SIGNALING_MESSAGE_BYTES` (32,768), `MAX_SDP_BYTES` (16,384), `MAX_ICE_CANDIDATE_BYTES` (1024), `MAX_SDP_MID_BYTES` (64), `MAX_SDP_MLINE_INDEX` (63), `MAX_USERNAME_FRAGMENT_BYTES` (256), `MAX_ICE_CANDIDATES_PER_NEGOTIATION` (32), `MAX_NEGOTIATIONS_WITHOUT_ESTABLISHMENT` (4, negotiations started in a row without mutual establishment), and `MAX_PEER_MESSAGE_BYTES` (1024). They are provisional implementation and security bounds, not WebRTC limits;
- the error codes `INVALID_MESSAGE`, `UNSUPPORTED_PROTOCOL`, `INVALID_STATE`, `ROOM_UNAVAILABLE`, `ROOM_FULL`, `RATE_LIMITED`, `SERVER_ERROR`, `SESSION_UNAVAILABLE`.

Social, transfer, connection diagnostics (which are browser-local and use no message), and binary framing are not part of this package. They remain conceptual in `docs/PROTOCOL.md`. Phase 3A setup is implemented as specified below.

## Phase 3A peer setup

`PeerMessage` now includes `MEDIA_INFO`, `MEDIA_MATCH`, `MEDIA_MISMATCH`, `READY`, and `NOT_READY` alongside the handshake. `ApplicationMessage` carries the full envelope/context; `ApplicationBody` omits context for PeerSession to inject. These types are excluded from signaling parsers.

Exports add `MediaSelectionId` and `MediaFingerprint` branded types/guards and byte/character constants (16/22 and 32/43), `MEDIA_FINGERPRINT_VERSION` (1), `MEDIA_FINGERPRINT_CHUNK_BYTES` (4 MiB), `MAX_MEDIA_FINGERPRINT_CHUNKS` (4096), `MAX_MEDIA_FINGERPRINT_BYTES` (16 GiB), `NOT_READY_REASONS`, and the identity/pair/message types. No new runtime dependency; no hashing or transport in this package. The unchanged peer limit is 1024 UTF-8 bytes. Exact payloads, canonical encodings, context, ordering, readiness invalidation and fresh-peer semantics are normative in [PROTOCOL.md](../../docs/PROTOCOL.md#implemented-through-phase-3a-local-sync-setup).

## API

```ts
import {
  parseClientMessage,
  parsePeerMessage,
  parseServerMessage,
  serializeMessage,
} from '@driftless/protocol';

const result = parseClientMessage(text);
if (result.ok) {
  // result.message is a fully typed ClientMessage built from validated values.
} else {
  // result.code: 'INVALID_MESSAGE' | 'UNSUPPORTED_PROTOCOL'
  // result.reason: a fixed token such as 'invalid_json' or 'unknown_field', safe to log.
}
```

- `parseClientMessage(text)`, `parseServerMessage(text)`, and `parsePeerMessage(text)` never throw. They return a typed success or a failure with a fixed reason token that never contains input.
- `serializeMessage(message)` writes exactly the five envelope fields.
- `isRoomId`, `isInviteSecret`, `isParticipantId`, `isNegotiationId`, `isSessionId`, `isResumeSecret`, `isResumeChallenge`, `isResumeProof`, `isSessionDescription`, and `isErrorCode` are type guards. `RoomId`, `InviteSecret`, `ParticipantId`, `NegotiationId`, `SessionId`, `ResumeSecret`, `ResumeChallenge`, and `ResumeProof` are branded strings, so an unchecked string cannot be used as one.
- `resumeProofInput(sessionId, participantId, challenge)` returns the exact bytes a resume proof authenticates, or undefined for a non-canonical value; `resumeSecretBytes(secret)` decodes a resume secret. `encodeBase64Url` and `decodeBase64Url` are the canonical unpadded codec, in pure arithmetic.
- `toIceCandidate(value)` validates an untrusted value as the four-field `IceCandidate` and returns a fresh plain object, or undefined.
- `toRtcIceServer(value)` does the same for one `RTC_CONFIG` ICE server entry, and `iceServerUrlKind(url)` says whether a URL is an acceptable STUN or TURN URL, or neither.
- `utf8ByteLength(text)` and `fitsUtf8Bytes(text, max)` count UTF-8 bytes exactly as `TextEncoder` and `WebSocket.send()` encode them, with pure arithmetic and no platform API.

## Validation strategy

Validation is hand-written and exhaustive rather than a schema library: the Phase 2A message set is small, and explicit code keeps every rule visible and every failure path tested. It:

- bounds the input in UTF-8 bytes before parsing (`MAX_SIGNALING_MESSAGE_BYTES` for signaling, `MAX_PEER_MESSAGE_BYTES` for peer messages). The count is of encoded bytes, not string length, so multi-byte text cannot exceed the bound, and it matches the signaling service's WebSocket payload limit;
- discards the JSON parser's error message;
- requires a plain object root, checks `protocolVersion` first so a future version is reported as `UNSUPPORTED_PROTOCOL` rather than malformed, and then requires exactly the five envelope fields;
- requires `sequence` and `sentAt` to be non-negative safe integers;
- selects one payload decoder by `type` and requires exactly that payload's fields, with no coercion;
- rejects unknown keys everywhere, including `__proto__` and `constructor`, which `JSON.parse` creates as ordinary own properties;
- constructs the result from validated values only; nothing parsed is merged or spread into it.

Identifier formats are canonical unpadded base64url with fixed lengths: room ID 16 bytes (22 characters), invite secret 32 bytes (43 characters), participant ID 12 bytes (16 characters), negotiation ID 18 bytes (24 characters), session ID 20 bytes (27 characters), resume secret 33 bytes (44 characters), and resume challenge 24 bytes (32 characters). A resume proof is a 32-byte HMAC-SHA-256 value (43 characters). Where a length does not fill the last character, its unused bits must be zero, so each accepted string has exactly one byte representation.

## Scripts

Run from this directory, or from the repository root with `-w @driftless/protocol`.

| Script                 | Purpose                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------ |
| `npm run build`        | Compile `src/` to `dist/` with declarations.                                         |
| `npm run typecheck`    | Type-check the sources and the tests.                                                |
| `npm run lint`         | ESLint with type-aware rules; any warning fails.                                     |
| `npm run format:check` | Prettier check.                                                                      |
| `npm test`             | Vitest unit tests against the sources.                                               |
| `npm run smoke:dist`   | Imports the built package by name through its `exports` map and checks its behavior. |
| `npm run check`        | `typecheck`, `lint`, `format:check`, `test`, `build`, and `smoke:dist` in sequence.  |

`npm test` runs **315 Vitest tests**, covering the versioned envelope, signaling and negotiation contracts, the establishment report and acknowledgement, ICE configuration, credentials and identifiers, UTF-8 size bounds, media identity/readiness, host playback and strict discriminated SYNC phases. The new `sync.test.ts` covers exact shapes, timestamp/estimate bounds, direction exclusion from signaling and maximal encoded sizes; [Phase 3C evidence](../../docs/PHASE3C_IMPLEMENTATION.md) records current results.

`dist/` is generated and not committed. Consumers import the built output through the `exports` map; the signaling service's TypeScript build references this project, so `tsc -b` there builds it first.

## Phase 3B peer playback

`PlaybackPayload` is exactly `{ localSelectionId, remoteSelectionId, localReadinessId, remoteReadinessId, revision, positionMs }`; `PlaybackMessage` adds the envelope and authenticated context, and `PlaybackBody` omits that context. Revision is a positive safe integer; positionMs is a nonnegative safe integer. PLAY/PAUSE/SEEK remain below 1024 UTF-8 bytes and are excluded from signaling parsers. PeerSession enforces host roles; sync-engine enforces active pair/revision rules. NOT_READY adds PLAYBACK_UNAVAILABLE, withdrawing readiness while preserving identity. Phase 3C SYNC contracts are implemented separately. Exact contracts are in [PROTOCOL.md](../../docs/PROTOCOL.md#implemented-through-phase-3b-host-authoritative-playback).

## Phase 3C peer synchronization

`SyncPayload` discriminates exact HEARTBEAT and OBSERVATION shapes under one SYNC type. `SyncBody` is context-free; `SyncMessage` adds the peer envelope/context. MAX_SYNC_CLOCK_MS = 1e12 is an arithmetic/resource bound for monotonic timestamps; estimates are paired nullable values. Parser tests cover exact shapes and largest legal envelopes (648/545 B). Direction is enforced by PeerSession, activation/revision by sync-engine/web adapters. Full contracts and timing sign are in [PROTOCOL.md](../../docs/PROTOCOL.md#implemented-through-phase-3c-heartbeat-clock-estimation-and-guest-correction).

Phase 4B adds canonical peer-only CHAT and REACTION. Both share the existing peer envelope and sequence. Signaling dispatch has no social body types. See the [current protocol](../../docs/PROTOCOL.md#social).
