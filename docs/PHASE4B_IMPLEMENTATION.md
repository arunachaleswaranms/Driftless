# Phase 4B peer protocol and social state

**PHASE 4B — CLOSED / INDEPENDENT SOFTWARE IMPLEMENTATION REVIEW PASS**

## Baseline

Phase 4B starts from `20fe6a3cdfcc058d33268b3c3668d2a3abbbf67f`, tree `4df290b6028f862934dca0b3028a51f158a18152`, with 314 tracked blobs. The starting closure commit carries the independently accepted Phase 4A application and test blobs from `48efe7825e3ecfde1052e7556a39120c127dcf80`, tree `2ff266ebd3711a04148323ad104a1c765526683a`. Its implementation ancestor is `0cdbe735de1718bb9af77d7e4ba8190b96c1b219`. Main starts at `d00bb3ec4749135b996bb0a9db468629168fb72b`. Phase 3 starts at `fd521b7428aaf271eb33cb875c12af37779ea20f`.

The clarified architecture containing AC-4A-001 has SHA-256 `84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461` and Git blob `3509bc840296aa733ad6db1c8aa6020569b9875a`. The architecture, its 48 acceptance rows, the accepted ADRs and the historical qualification artifacts retain their baseline bytes. See the [frozen design](PHASE4_DESIGN.md) and [Phase 4A approval](evidence/phase4a/2026-11-30-independent-approval.md).

## Protocol and version ownership

`packages/protocol/src/messages.ts` defines the shared version, route and narrow social bodies. `parsePeerMessage` validates size, decoded shape and context identifier types. The canonical reconstruction compares the input against compact ECMAScript JSON serialization for CHAT and REACTION. The order is `protocolVersion`, `type`, `sequence`, `sentAt`, `payload`. The payload begins with `sessionId`, `negotiationId`, `senderId`, `recipientId`, then the content field. `socialText.ts` checks UTF-8, Unicode scalar values and control characters. `SocialController.sendChat` normalizes CRLF and CR to LF before validation and preserves allowed text.

The service, browser and Vite use `/v2/signaling`. An exact retired-route upgrade receives HTTP 426 before allocating upgraded transport, source or membership state. The service retains one fixed v2 error and terminal close for typed incompatible envelopes on an open socket. SignalingClient discriminates typed mismatch, sequenced structured mismatch, malformed data and ordinary transport failure. A browser-legal private close code 4002 represents terminal client protocol rejection. The service retains non-resumable treatment of 1002 and applies the same classification to 4002. The original resume-proof bytes, crypto domain and authentication remain the same.

Roster and negotiation state still come from authenticated signaling. The peer validates current session, negotiation, sender, recipient, handshake and role before increasing its shared sequence watermark. That watermark advances before rate admission. The typed channel projects only CHAT text or a REACTION ID to the social controller. Media, Ready, correction and playback dispatch use the original Local Sync handler.

## Admission and ownership

`PeerSession.sendSocialMessage` validates one compact frame, observes the channel buffer, jointly admits shared and family quota and hands the frame directly to the native channel. Preflight rejection preserves sequence and history. Native failure returns the fixed failed-handoff outcome and follows ordinary channel teardown. The send and receive clocks use local monotonic time. Social budgets are 3/2 shared and 2/1 per family. Accounting is scaled in millitokens and retains fractional values from the browser monotonic clock. Receiver admission charges the existing 32/8 aggregate first. Soft drops charge aggregate and advance sequence while preserving Ready and authority. Pair policy is one recovery allowance for non-version faults. A repeated same-pair fault runs the existing bounded terminal leave. Confirmed peer VERSION uses terminal leave, and confirmed signaling VERSION immediately cancels both its incompatible socket and pending retries.

`SocialController` owns a current immutable view and a FIFO capped at 50 rows and 16,000 UTF-8 bytes. Each entry stores only direction and text. Reactions expire at 1,500 ms, evict oldest at three, and share one earliest-deadline timer. RoomController establishes the pair from the session and both participant IDs and advances its generation on pair changes. Peer callbacks carry the current PeerSession reference and match it again after deadline checks. Signaling-only loss keeps the working peer and social history. RTC interruption disables handoff, clears reactions, and admits current valid inbound chat. A fresh peer in the verified pair resets sequence, buckets and Ready, and keeps local history without replay. Replacement, room termination, leave, expiry and reload clear the pair. Peer setup or negotiation exhaustion clears content even when the pre-existing host room stays available for a future guest.

## Verification routes

The private Playwright harness mounts the production RoomPanel with the actual browser RoomController, SignalingClient, PeerSession and Local Sync controllers. Its separate test entry publishes typed intents only inside its loopback fixture. The production preview has no harness entry. Controlled arrival tests retain the original transport order and put queued callbacks back through PeerSession. Software profiles exercise typical and maximum social sends without a catch-up queue.

The compatibility script uses an archive of the exact v1 baseline and the current v2 build. It checks matching deployments, mixed-client opening behavior, incompatible native peer traffic and paired rollback. The active Unix fixture checks both routes through a private TLS edge in a network-disabled container. It retains the distinct-UID, ACL, source assertion, source normalization, pending and shutdown checks from Phase 4A's local test paths.

## Verification results

The [original local verification](evidence/phase4b/2026-11-30-local-verification.md) is preserved. Independent review accepted 14 of 15 requirements on `5352d0222450bee46f449973f0a4afe018168d60` and withheld final approval for the medium P4B-F01 evidence gap in P4-REG-04. The correction verifies all eight loaded interruption combinations and the fractional-clock boundaries without production source changes. All 15 local rows pass on the corrected candidate. See the [P4B-F01 correction record](evidence/phase4b/2026-11-30-p4b-f01-correction.md).

## Independent approval

The independent re-review accepted all 15 mandatory software requirements on `0d1e71f68987dfa762c1ac6d9528451a4121ea91`. P4B-F01 is **CLOSED**, P4-REG-04 is **PASS**, and the fractional-clock observation is **RESOLVED**. ADR-0009 is **ACCEPTED**. The reviewer verified GitHub publication, source and the committed correction evidence. The application suites and exported report checksum are recorded local evidence. See the [independent approval](evidence/phase4b/2026-11-30-independent-approval.md) and [accepted ADR-0009](adr/0009-protocol-v2-and-social-transport.md).

Phase 4A remains closed and Phase 4 remains **IN PROGRESS**. Phase 4C, Phase 4D, Phase 5 and Phase 6 are **NOT STARTED**. Phase 4C retains the final composer and social presentation, draft and focus lifecycle, accessible reaction controls, reduced motion, bounded diagnostic views, and combined privacy and diagnostics acceptance. Phase 4D retains the exact-candidate integrated and physical gates and their deployment and instrumentation prerequisites. See the [remaining qualification](evidence/phase4b/2026-11-30-independent-approval.md#remaining-qualification).
