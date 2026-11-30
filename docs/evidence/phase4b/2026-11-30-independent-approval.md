# Phase 4B independent approval

**Date** — 30 November 2026

**PHASE 4B INDEPENDENT REVIEW PASS — P4B-F01 CLOSED — 15/15 SOFTWARE REQUIREMENTS ACCEPTED — ADR-0009 APPROVED**

## Reviewed candidates

| Candidate                        | Commit                                     | Tree                                       | Tracked blobs |
| -------------------------------- | ------------------------------------------ | ------------------------------------------ | ------------: |
| Original Phase 4B implementation | `5352d0222450bee46f449973f0a4afe018168d60` | `4170ae769bd790f4aa3155271a55f7ec8a86f53a` |           325 |
| Approved P4B-F01 correction      | `0d1e71f68987dfa762c1ac6d9528451a4121ea91` | `78fdc49c6bda27166fc6ca84c3e5746b5c69bb39` |           328 |

The independent reviewer verified live GitHub publication on `phase/4-room-reliability-ux`, the exact commit identities, complete repository trees and sole-parent ancestry. Both commits have Arunachaleswaran M S `<arunachaleswaranms@gmail.com>` as author and committer, with GitHub identity `arunachaleswaranms`. The original implementation is the correction's sole parent. The original implementation's sole parent is the approved Phase 4A closure at `20fe6a3cdfcc058d33268b3c3668d2a3abbbf67f`. Live `main` was `d00bb3ec4749135b996bb0a9db468629168fb72b` and `phase/3-local-sync` was `fd521b7428aaf271eb33cb875c12af37779ea20f`.

The complete path, mode and blob comparison found 320 identical existing entries. The correction modified five paths and added three, with 834 insertions and 31 deletions across five test or fixture files and three documentation files. The correction had zero production source changes. The clarified architecture retains all 48 frozen acceptance rows and AC-4A-001, with Git blob `3509bc840296aa733ad6db1c8aa6020569b9875a` and SHA-256 `84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461`. See the [frozen design and clarification](../../PHASE4_DESIGN.md#36-approved-implementation-clarification-ac-4a-001) and the [committed correction evidence](2026-11-30-p4b-f01-correction.md).

## Disposition

**P4B-F01 — MEDIUM — CLOSED.** The original review identified a mandatory verification evidence gap in P4-REG-04. The original implementation evidence did not explicitly establish the prescribed typical and maximum social load during current transient RTC interruption in each role or attribute individual scheduled intents to observed signaling interruption windows. The independent review established no production defect in the correction scope. The corrective tests supplied the missing evidence with the original production blobs. **P4-REG-04 is PASS.** The fractional millitoken observation is **RESOLVED**. No blocking finding remains within the reviewed correction scope. [Original local verification](2026-11-30-local-verification.md) · [Correction evidence](2026-11-30-p4b-f01-correction.md)

The reviewer accepted all 15 mandatory Phase 4B software requirements.

| Requirements                       | Count | Software disposition |
| ---------------------------------- | ----: | -------------------- |
| P4-PEER-01, P4-PEER-02, P4-PEER-03 |     3 | Accepted             |
| P4-COMP-01                         |     1 | Accepted             |
| P4-CHAT-01, P4-CHAT-03, P4-CHAT-04 |     3 | Accepted             |
| P4-REACT-01                        |     1 | Accepted             |
| P4-RATE-01, P4-RATE-02, P4-RATE-03 |     3 | Accepted             |
| P4-RES-02                          |     1 | Accepted             |
| P4-REG-01, P4-REG-03, P4-REG-04    |     3 | Accepted             |

**ADR-0009 — APPROVED.** The ADR records coordinated strict protocol v2 and the single reliable ordered control channel for the accepted software implementation. Integrated qualification, physical performance and public deployment readiness retain their separate gates. [Accepted ADR-0009](../../adr/0009-protocol-v2-and-social-transport.md)

## Independent recovery assessment

The reviewer inspected the committed observer and browser matrix, including the typed application intent path, actual attempts and receive callbacks, and the authority and lifecycle assertions. All eight private software fixture cases were accepted.

| Profile | Host signaling | Guest signaling | Host transient RTC | Guest transient RTC |
| ------- | -------------- | --------------- | ------------------ | ------------------- |
| Typical | Accepted       | Accepted        | Accepted           | Accepted            |
| Maximum | Accepted       | Accepted        | Accepted           | Accepted            |

- The profile runs for 7,300 ms with a bounded 200 ms observation drain. Per direction, typical CHAT runs every five seconds and REACTION every two seconds. Maximum sends both families each second, using the frozen host CHAT/REACTION offsets of 100/600 ms and guest offsets of 350/850 ms. Maximum CHAT uses the 320-byte legal fixture and reactions cycle through the approved IDs.
- With independent browser monotonic clocks, the fixture samples five brackets per page before the load and five after, selects brackets at most 25 ms wide, and checks pre/post agreement within 2 ms. The conservative uncertainty envelope attributes actual invocation and receive times before, during or after the observed interruption. An ambiguous boundary fails the test. Missed slots are never carried forward.
- Signaling uses a real replacement socket with its application open callback held by the fixture. The production retry attempt expires, closes that socket with code 4000, and a subsequent socket completes authenticated `SESSION_RESUMED`.
- The RTC fixture drives controlled browser connection-state callbacks. A duplicate disconnected callback leaves one owned five-second grace timer. Recovery cancels that timer strictly before expiry and continues on the current peer. The timing and recovery results are private software fixture evidence.

[Committed observer](../../../apps/web/e2e/fixtures/loaded-social-recovery.ts) · [Committed browser matrix](../../../apps/web/e2e/social.spec.ts)

The reviewer independently recalculated the workload overlap and reconciled handoff and receipt accounting for the observed interruption windows.

| Profile | Interruption          | Attempts | Handoffs | Unavailable | Dispatched | Suppressed reactions |
| ------- | --------------------- | -------: | -------: | ----------: | ---------: | -------------------: |
| Maximum | Signaling, both roles |       42 |       42 |           0 |         42 |                    0 |
| Typical | Signaling, both roles |       14 |       14 |           0 |         14 |                    0 |
| Maximum | RTC, both roles       |       20 |       10 |          10 |          6 |                    4 |
| Typical | RTC, both roles       |        8 |        4 |           4 |          2 |                    2 |
| Total   | All eight cases       |       84 |       70 |          14 |         64 |                    6 |

All 70 handoffs were accounted for at the receiver. The 14 unavailable intents and six suppressed reaction projections were expected. Unavailable intents consumed no transport sequence and appended no local chat. The receiver accepted valid incoming CHAT during RTC interruption and suppressed the applicable REACTION projections. Unexpected receive-quota drops, aggregate failures, pauses and peer replacements were zero.

Each case preserved the current authenticated peer, negotiation, pair generation, media selection, both Ready identifiers, authorized playback revision and active playback. The host retained heartbeat ownership, current-pair history was retained, and active reactions cleared on RTC interruption. Wire sequence remained consecutive, with zero replay, missed-slot catch-up or unauthorized authority mutation. [Correction evidence](2026-11-30-p4b-f01-correction.md#eight-case-overlap)

## Fractional clock and Phase 4A preservation

Four fractional-clock tests establish the exact 500 ms shared and 1,000 ms family boundaries, including rejection just before equality and admission at equality. They cover repeated timestamps, backward time and catch-up, and atomic joint admission when either bucket is short. The implementation uses millitoken-scaled balances that can be fractional. The correction established no numerical defect and required zero production changes. [Fractional-clock tests](../../../apps/web/src/features/room/socialAdmission.test.ts)

Local execution passed all 30 original P4A-F01 cases and four loaded retry-equality cases spanning host and guest and both event orderings. The latter exercise active CHAT and REACTION, the same peer and Ready cycle, and signaling attempt expiry without shared deadline coupling. The accepted Phase 4A controls, including ADR-0008, retain their acceptance. [Deadline tests](../../../apps/web/src/features/room/roomReconnect.test.ts) · [Phase 4A independent approval](../phase4a/2026-11-30-independent-approval.md)

## Recorded local execution

The following results are recorded local runs from the correction. The independent review covered GitHub, source and committed evidence. Independent execution of the application suites and independent reproduction of the report checksum were outside that review.

| Check                                            | Recorded result                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Protocol                                         | 356 passed                                                                                                          |
| Sync engine                                      | 109 passed                                                                                                          |
| Signaling                                        | 248 passed                                                                                                          |
| Web                                              | 584 passed                                                                                                          |
| Workspace total                                  | 1,297 passed                                                                                                        |
| Qualification tools                              | 14 passed                                                                                                           |
| Full Chromium                                    | 90 passed with one worker, zero failures, skips or retries. The exact-commit run included all eight recovery cases. |
| Focused recovery matrix                          | Initial 8/8 and three repetitions of 8/8 each                                                                       |
| Original P4A-F01                                 | 30/30                                                                                                               |
| Loaded retry-equality cases                      | 4/4                                                                                                                 |
| Fractional-clock cases                           | 4/4                                                                                                                 |
| Private v1/v2 compatibility and matched rollback | PASS                                                                                                                |
| Private trusted ingress regression               | PASS                                                                                                                |
| Formatting, lint, types and production build     | PASS                                                                                                                |
| Production audit                                 | Zero vulnerabilities                                                                                                |
| Full audit                                       | Nine known moderate development findings under `GHSA-g3hv-75wg-m249`. Zero high or critical findings.               |

Initial fixture bring-up exposed timer-wrapper and Playwright callback type and lint issues. DOM-safe wrappers and test callback typing resolved them. The first signaling route hook missed the real replacement socket and failed the hold assertion while the RTC case passed. The final observer holds the real replacement WebSocket's application open callback and observes expiry and authenticated resume. Subsequent focused and complete regression runs passed. The original and corrective historical evidence remain separate records. [Original local verification](2026-11-30-local-verification.md) · [Correction evidence](2026-11-30-p4b-f01-correction.md#executed-checks)

The locally reported sanitized `driftless-phase4b-verification-report-r2.txt` has 41,050 bytes and 427 lines. Its locally reported SHA-256 is `a19f8ee2f8d3e237097fa319a110e174d4f7e9170eb997274e41a5f157c4c2e7`.

## Remaining qualification

**PHASE 4B — CLOSED / INDEPENDENT SOFTWARE IMPLEMENTATION REVIEW PASS.** Phase 4A remains closed and Phase 4 remains **IN PROGRESS**. Phase 4C, Phase 4D, Phase 5 and Phase 6 are **NOT STARTED**.

- Phase 4C retains the final composer and social presentation, draft and focus lifecycle, accessible reaction controls, reduced motion, bounded diagnostic views and combined privacy and diagnostics acceptance.
- Verify the public trusted TLS ingress prerequisite, deployed source attribution, deployment-specific Unix socket isolation and ACL evidence. Obtain separate authorization for external USB/CDP instrumentation. Phase 4D requires integrated and physical qualification on the exact candidate.
- Physical qualification retains two matched 1,800-second windows, unloaded and under maximum social load. Each family and direction has 1,800 scheduled slots and requires at least 1,782 handoffs, equal valid receipts and dispatches by the fixed five-second observation drain cutoff, with zero nominal receive-quota drops. Preserve continuous playback, at least 95% valid slots, p95 at most 250 ms, p99 at most 500 ms, maximum at most 750 ms, and at most two consecutive valid observations above 500 ms. Loaded minus unloaded drift must stay within 50 ms at p95 and 100 ms at p99. The 32 KiB native buffer observation remains evidence-only.
- Retain the 25-second scripted software recovery target, the 36-second adverse analytical envelope and the 30-second physical recovery gate from validated restoration.
- Public forced-relay T3/T4 remain **GAP / DEFERRED**. Existing deferred physical qualification debt retains its recorded disposition, including PASS on the tested direct path for `DEFERRED-PHYSICAL-002` and OPEN for items 001 and 003–007. Progressive Watch remains **NOT TESTED**.

[Frozen physical qualification plan](../../PHASE4_DESIGN.md#27-physical-qualification-plan) · [Project physical qualification debt](../../../PROJECT_STATE.md#physical-qualification-debt)
