# Phase 4C room UX and diagnostics

**PHASE 4C — CLOSED / INDEPENDENT SOFTWARE IMPLEMENTATION REVIEW PASS.** Independent re-review accepted 9/9 requirements on `cc7b9aae86a946b2ecffba845de89528a08f5a91`. Phase 4 remains **IN PROGRESS**. Phase 4D, Phase 5 and Phase 6 are **NOT STARTED**. [Independent approval](evidence/phase4c/2026-12-01-independent-approval.md) · [Original local verification](evidence/phase4c/2026-12-01-local-verification.md)

## Independent review correction

The initial independent review verified publication of `6328f93c63fc3af05d373cc51890334629453810` and accepted seven of nine requirements. P4C-F01 (Medium) held final approval for P4-REACT-02 and P4-RES-03. The independent re-review verified the corrective candidate and accepted both held requirements. **P4C-F01 is CLOSED.**

SocialView now settles the existing SocialController expiry before each publication, outside React's snapshot getter. It absorbs the synchronous expiry notification while settling and fences dequeued animation frames against the outstanding frame identity. A separate reaction generation invalidates published and pending announcements as soon as RTC interruption starts. Chat continues to use the draft generation. Each live region keeps its existing last-announcement time through temporary interruption, and late callbacks check both pending ownership and the current controller generation. [P4C-F01 correction evidence](evidence/phase4c/2026-12-01-p4c-f01-correction.md)

**P4C-N01 — NON-BLOCKING / DEFERRED TO SEPARATELY AUTHORIZED PHASE 4D QUALIFICATION INTEGRATION.** The historical Phase 3 soak wrapper expects `Peer data channel is connected.` at line 120. The approved current status is `Connected to the other participant.` The qualification-tool unit tests cover tool logic. Current soak-wrapper compatibility with the production UI and strict protocol v2 remains a Phase 4D gate. [Historical soak source](../tools/qualification/phase3/soak.mjs#L120)

## Baseline and design

| Item                                         | Verified identity                                                                                          |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Implementation branch                        | phase/4-room-reliability-ux                                                                                |
| Baseline commit                              | a278181f754d6dafadb43664b7dbab0459674b47                                                                   |
| Baseline tree and tracked blobs              | 81e2e7ae01f229e6c0f1ef43ec9554d05b07c97b, 329                                                              |
| Baseline subject                             | docs: record Phase 4B independent approval                                                                 |
| Baseline sole parent, approved 4B correction | 0d1e71f68987dfa762c1ac6d9528451a4121ea91                                                                   |
| 4B correction tree                           | 78fdc49c6bda27166fc6ca84c3e5746b5c69bb39                                                                   |
| Original 4B implementation and tree          | 5352d0222450bee46f449973f0a4afe018168d60, 4170ae769bd790f4aa3155271a55f7ec8a86f53a                         |
| Approved 4A closure and correction           | 20fe6a3cdfcc058d33268b3c3668d2a3abbbf67f, 48efe7825e3ecfde1052e7556a39120c127dcf80                         |
| Main and Phase 3                             | d00bb3ec4749135b996bb0a9db468629168fb72b, fd521b7428aaf271eb33cb875c12af37779ea20f                         |
| Frozen design blob and SHA-256               | 3509bc840296aa733ad6db1c8aa6020569b9875a, 84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461 |

The closure diff contains documentation only. All 48 acceptance rows and AC-4A-001 retain their frozen bytes. Phase 4A (18/18), Phase 4B (15/15) and Phase 4C (9/9) are closed for software review, for 42 of 47 mandatory requirements independently accepted. P4A-F01 and P4B-F01 remain closed. ADR-0008 and ADR-0009 remain accepted. [Frozen design](PHASE4_DESIGN.md) · [Phase 4A approval](evidence/phase4a/2026-11-30-independent-approval.md) · [Phase 4B approval](evidence/phase4b/2026-11-30-independent-approval.md) · [ADR-0008](adr/0008-trusted-signaling-ingress.md) · [ADR-0009](adr/0009-protocol-v2-and-social-transport.md)

## Room presentation and focus

RoomController publishes a narrow room view. The only identity in that view is the room ID for the host's invite. Invite secret reveal and copy each read the current eligible host invite at the explicit action. The guest enters the secret in a masked field with no reflected value attribute. Entry uses the existing controller's 128 UTF-16 unit raw-input checks, boundary trim, strict credential formats and generic target-specific denial. On submit or reset, the secret field is cleared. The host sees an occupied slot or suspended invite when applicable. A hidden document, signaling change, guest or peer change, room exit or shutdown invalidates the reveal. The visual mask carries a fixed accessible label. [RoomPanel](../apps/web/src/features/room/RoomPanel.tsx) · [RoomController](../apps/web/src/features/room/roomController.ts)

| Trusted state                                               | Room status or action                                           |
| ----------------------------------------------------------- | --------------------------------------------------------------- |
| Creating                                                    | Creating room…                                                  |
| Joining                                                     | Joining room…                                                   |
| Opening                                                     | Cancel                                                          |
| Host waiting                                                | Waiting for a guest.                                            |
| Negotiating or handshaking                                  | Connecting to the other participant…                            |
| Usable                                                      | Connected to the other participant.                             |
| Healthy RTC while either participant's signaling reconnects | Signaling is reconnecting. The peer connection is active.       |
| Signaling unavailable without a usable peer                 | Signaling is reconnecting.                                      |
| Current RTC interrupted                                     | Peer connection interrupted.                                    |
| Fresh-peer recovery                                         | Recovering the peer connection…                                 |
| In-place RTC restoration                                    | Peer connection restored.                                       |
| Fresh usable peer after a previous usable peer was lost     | Peer reconnected. Both participants need to select Ready again. |
| No matching files                                           | Select matching files, then choose Ready.                       |
| Matching files and waiting for readiness                    | Waiting for both participants to choose Ready.                  |
| Explicit departure in progress                              | Leaving the room…                                               |
| Completed local leave                                       | You left the room.                                              |
| Cancelled opening                                           | Room request cancelled.                                         |
| Absent room                                                 | Not in a room.                                                  |

The host and guest roles come from trusted membership. Host closure ends the guest room. A departing or timed-out guest frees the slot for the host. The room heading receives focus if the previously focused room control disappears during a transition. Ordinary social activity, refresh and clipboard completion preserve the focused control. Local Sync owns file selection, readiness and host playback authority. The room view uses a presentation marker to distinguish in-place restoration from a fresh peer. After the first Ready choice, the room status shows the current connection and the separate Ready guidance remains visible. Create and Join remain explicit retry actions after failure. [Status and failure text](../apps/web/src/features/room/roomText.ts) · [Local Sync presentation](../apps/web/src/features/local-sync/LocalSyncPanel.tsx)

## Fixed errors

| Diagnostic token   | User text                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------- |
| ENTRY_FORMAT       | Check the room ID and invite secret format.                                                  |
| JOIN_UNAVAILABLE   | Could not join this room. Check the invite or ask the host for a current one.                |
| SERVICE_BUSY       | Room service is busy. Try again later.                                                       |
| CONFIG_UNAVAILABLE | Room connections are unavailable here.                                                       |
| CONNECT_FAILED     | Could not connect to the room service. Try again.                                            |
| RESUME_ENDED       | Could not restore the room. Ask the host for a new invite or create a room.                  |
| EXPIRED            | The room expired.                                                                            |
| HOST_LEFT          | The host left. This room is closed.                                                          |
| GUEST_LEFT         | The guest left. Waiting for a guest.                                                         |
| HOST_TIMEOUT       | The host did not reconnect. This room is closed.                                             |
| GUEST_TIMEOUT      | The guest did not reconnect. Waiting for a guest.                                            |
| PEER_RECOVERING    | Recovering the peer connection…                                                              |
| PEER_ENDED         | Could not reconnect to the other participant. Leave and join a room again.                   |
| PROTOCOL           | The room connection received invalid data.                                                   |
| VERSION            | This version cannot connect. Reload Driftless and try again.                                 |
| POLICY_END         | The room connection ended after repeated connection errors.                                  |
| SOCIAL_INPUT       | Enter a message using up to 320 UTF-8 bytes. / This message contains unsupported characters. |
| SOCIAL_BUSY        | Connection busy. Try sending again.                                                          |
| SOCIAL_LIMIT       | Give it a moment before sending again.                                                       |
| SOCIAL_OFF         | Chat is unavailable while the peer reconnects.                                               |
| MEDIA_MISMATCH     | These files do not match.                                                                    |
| MEDIA_ERROR        | This browser could not play the selected media.                                              |
| PLAYBACK_ACTION    | Playback needs your action. Check the media and choose Ready again.                          |
| COPY_FAILED        | Could not copy the invite. Reveal it to copy it manually. / Could not copy the diagnostics.  |

Native handoff failure routes to the existing peer-loss path. Confirmed protocol VERSION and terminal pair policy use the terminal lifecycle. Opaque signaling upgrade failure uses CONNECT_FAILED. Fixed text comes from local maps. [Frozen error taxonomy](PHASE4_DESIGN.md#16-error-taxonomy) · [Status and failure text](../apps/web/src/features/room/roomText.ts)

## Composer, scrolling and reactions

The labeled textarea holds one draft of at most 1,024 UTF-16 units. The complete oversized edit is refused and the prior bounded draft stays editable. A valid correction is required before sending. Advisory validation uses the shared CHAT validator and its character predicate. The typed intent owns local CRLF/CR-to-LF normalization and authoritative validation of up to 320 decoded UTF-8 bytes. The view preserves Unicode composition and allowed whitespace, and refuses unsupported controls, bidi controls and unpaired surrogates. Enter invokes one typed intent, Shift+Enter inserts a newline, and the visible Send button has native activation. Explicit composition events, native composing metadata and the legacy IME key cover candidate-confirmation orderings. A 50 ms post-composition window suppresses the immediate confirmation Enter. A subsequent deliberate Send button activation is available after composition ends. [Composer](../apps/web/src/features/room/SocialPanel.tsx) · [Shared validator](../packages/protocol/src/socialText.ts)

| Boundary                                                              | Draft and history                                                                                             |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Successful local handoff                                              | Clear draft, append through SocialController and show “Handed to connection.”                                 |
| Invalid, busy or limited                                              | Keep editable draft, fixed feedback and explicit retry                                                        |
| Healthy signaling-only loss                                           | Keep draft, history and current peer usability                                                                |
| Transient RTC interruption                                            | Keep editable draft and history, suspend sends, keep valid inbound CHAT, clear and suppress reactions         |
| Same-pair fresh peer                                                  | Clear old draft, feedback, picker and reactions. Keep the verified pair's read-only history through recovery. |
| Departure, replacement, exhaustion, expiry, leave, reload or shutdown | Discard obsolete draft, content and announcements                                                             |

History uses the existing FIFO of 50 messages and 16,000 decoded UTF-8 bytes. React escapes text into ordinary text nodes inside bidi-isolated, wrapping elements. The scrollable region follows live messages when already at the end. A reader above the end retains the first surviving anchor, including during FIFO eviction and viewport resizing. Jump to latest changes the log's scroll position. Opaque keys are tied to current records through weak references. [Social view](../apps/web/src/features/room/SocialPanel.tsx) · [Social ownership](../apps/web/src/features/room/socialController.ts)

The picker uses native 44 × 44 CSS px targets for Thumbs up, Heart, Laugh and Surprise. Tab, Enter, Space and Escape operate through the DOM, and Escape restores the opener. The existing controller owns up to three active reactions, one earliest-deadline timer and a 1,500 ms logical lifetime. Reduced motion uses static symbols in the same document flow. One social subscription coalesces content through one pending animation frame. Ownership and usability changes fence the old view synchronously. Chat and reaction live regions each coalesce into a single timer with at most one batch per second and never reread prior content. [Social view subscription](../apps/web/src/features/room/socialView.ts) · [Application CSS](../apps/web/src/app/app.css)

## Diagnostics and clipboard

The adapter observes the current room, peer and sanitized counters. The existing selected-path classifier projects the current native report and discards raw statistics. It performs a read when a peer establishes and when the user explicitly refreshes. There is one native read in flight across owners and one coalesced current-generation refresh flag. Disposing a peer clears its projection and flag. A still-pending native operation retains the slot until settlement. Its old result is discarded before a current follow-up can read. [Read ownership](../apps/web/src/features/room/roomController.ts) · [Path classifier](../apps/web/src/features/room/connectionStats.ts)

The pure serializer produces 24 fixed LF-terminated records in the order shown below. The build comes from the Vite-defined revision. Lowercase 40-hex values are accepted, and absent, abbreviated or malformed revisions produce unversioned. Enums are validated per field. Unowned fields use none, and unobserved fields for a current owner use unknown where applicable. Counters are integers in 0–9,999, negotiations are 0–4, and duration buckets use monotonic elapsed membership time. send_limits counts quota-refused outbound intents. receive_drops counts valid frames rejected by the receiver social quotas. aggregate_failures counts exhausted receiver aggregate admission. Busy, unavailable and native failures have no social-quota charge. A known room end retains a single public reason until a fresh open or shutdown. The classifier and serializer expose the approved path categories and detail. The report size ceiling is 1,024 UTF-8 bytes. The LF-terminated fallback is report_unavailable. [Serializer and projection](../apps/web/src/features/room/diagnosticReport.ts)

Synthetic example

```text
format=1
build=unversioned
membership=host
own_signaling=bound
remote_signaling=bound
peer=usable
ice=connected
channel=open
path=DIRECT
path_detail=udp
turn=not_configured
ice_policy=all
negotiations=1
in_place_recoveries=0
peer_losses=0
last_cause=none
recovery_exhausted=no
invite=occupied
social=usable
send_limits=0
receive_drops=0
aggregate_failures=0
duration=under_1m
last_failure=none
```

Invite and diagnostics have independent single-flight clipboard owners. Copy builds the latest snapshot at the explicit click and hands only the selected invite field or the report to the clipboard. An old handed-off platform write can finish. Its completion cannot publish success or failure on a newer peer or room, and it retains its slot until settled. Denial uses the fixed message. Invite reveal remains a separate action during eligibility. [Clipboard ownership](../apps/web/src/features/room/useClipboardAction.ts)

## Local evidence and independent review

The [verification record](evidence/phase4c/2026-12-01-local-verification.md) records all nine outcomes, combined privacy sinks, resource measurements, the final-UI loaded recovery cases, screenshot coverage and executed commands. The Phase 4B loopback harness remains available to exercise the reviewed controlled timing and transport cases. Production browser tests drive the actual composer, reactions, diagnostics and Local Sync controls.

The independent re-review covered GitHub publication, exact repository trees, corrective source, committed regression tests and local evidence. The browser and workspace runs remain locally executed software evidence. Independent GitHub verification of this documentation-only closure precedes any separately authorized Phase 4D planning. Integrated qualification still requires the separate exact-candidate gate, trusted public TLS ingress, verified deployed source attribution, deployment-specific Unix socket isolation and ACL evidence, separately authorized USB ADB/CDP instrumentation, and the frozen physical matrix and existing deferred physical debt. [Independent approval](evidence/phase4c/2026-12-01-independent-approval.md) · [Phase 4D contract](PHASE4_DESIGN.md#24-phase-4d-qualification-contract) · [Physical qualification](PHASE4_DESIGN.md#27-physical-qualification-plan) · [Deferred debt](PHASE4_DESIGN.md#28-qualification-debt)
