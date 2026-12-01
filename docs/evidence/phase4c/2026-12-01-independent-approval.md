# Phase 4C independent approval

**Date** — 1 December 2026

**PHASE 4C INDEPENDENT REVIEW PASS — P4C-F01 CLOSED — 9/9 SOFTWARE REQUIREMENTS ACCEPTED — DOCUMENTATION CLOSURE AUTHORIZED**

**PHASE 4C — INDEPENDENT SOFTWARE IMPLEMENTATION REVIEW PASS / 9 OF 9 REQUIREMENTS ACCEPTED**

## Reviewed candidates

| Candidate                     | Commit                                     | Tree                                       | Tracked blobs |
| ----------------------------- | ------------------------------------------ | ------------------------------------------ | ------------: |
| Original Phase 4C application | `6328f93c63fc3af05d373cc51890334629453810` | `1ffa82fab465a27654803c348396b2db590a33b7` |           341 |
| Approved P4C-F01 correction   | `cc7b9aae86a946b2ecffba845de89528a08f5a91` | `e1ecc6ea8b29225daf4a95485a5181429282cf01` |           342 |

The independent reviewer verified GitHub publication on `phase/4-room-reliability-ux`, the exact commit and tree identities, and sole-parent ancestry. The original application is the corrective commit's sole parent. The original application's sole parent is the approved Phase 4B closure at `a278181f754d6dafadb43664b7dbab0459674b47`, descended from the approved Phase 4A closure at `20fe6a3cdfcc058d33268b3c3668d2a3abbbf67f`. Both Phase 4C commits have Arunachaleswaran M S (`arunachaleswaranms@gmail.com`) as author and committer. The GitHub account is `arunachaleswaranms`.

The closure preflight matched the fetched and live feature refs to the approved corrective candidate, with 0/0 divergence and a clean worktree and index. Live `main` was `d00bb3ec4749135b996bb0a9db468629168fb72b` and live `phase/3-local-sync` was `fd521b7428aaf271eb33cb875c12af37779ea20f`. There was no Phase 4 pull request.

The complete recursive comparison across the original and corrective trees found all 333 protected existing entries identical by path, mode and blob. Eight existing paths changed and one was added, for nine changed paths, 490 insertions and 25 deletions. The authorized correction covered the social presentation adapter, the expiry-settlement boundary, reaction announcement ownership, regression tests and documentation. Protocol, transport, dependencies and recovery thresholds retained their baseline behavior and blobs where applicable.

The frozen design retains Git blob `3509bc840296aa733ad6db1c8aa6020569b9875a` and SHA-256 `84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461`. All 48 acceptance rows and AC-4A-001 retain their frozen bytes. ADR-0008 and ADR-0009 retain their accepted status and approved blobs. Historical evidence, the original Phase 4C verification record and screenshots, and the P4C-F01 correction evidence retain their recorded versions. [Frozen design and clarification](../../PHASE4_DESIGN.md#36-approved-implementation-clarification-ac-4a-001) · [ADR-0008](../../adr/0008-trusted-signaling-ingress.md) · [ADR-0009](../../adr/0009-protocol-v2-and-social-transport.md) · [Committed correction evidence](2026-12-01-p4c-f01-correction.md)

## Independent disposition

| Requirement | Result |
| ----------- | ------ |
| P4-CHAT-02  | PASS   |
| P4-CHAT-05  | PASS   |
| P4-REACT-02 | PASS   |
| P4-RES-03   | PASS   |
| P4-UX-01    | PASS   |
| P4-UX-02    | PASS   |
| P4-PRIV-01  | PASS   |
| P4-PRIV-02  | PASS   |
| P4-DIAG-01  | PASS   |

**P4C-F01 — MEDIUM — CLOSED.** The finding concerned reaction presentation expiry and announcement ownership under P4-REACT-02 and P4-RES-03. Both previously held requirements are now accepted. No blocking finding remains within the reviewed scope. The disposition covers the reviewed software implementation. Integrated qualification, physical qualification, and any broader security certification have separate scopes.

### A. Expired reaction publication

The original React projection read `peekSnapshot`, which could return a stored reaction after its logical deadline while the controller's expiry callback was still pending. A queued frame could publish that unchecked reaction.

`RoomController.settleSocialView` now invokes the existing `SocialController` expiry settlement outside React rendering. The React snapshot getter stays pure and initially suppresses unchecked reactions. The subscribed view settles before publishing. A reentrancy guard absorbs synchronous expiry notification during settlement, and a queued animation frame must still match the outstanding frame identity before publishing. The controller retains one earliest-expiry timer, a maximum of three reactions and a logical lifetime of 1,500 ms. The view uses its existing one-frame scheduling limit, without adding an expiry timer, polling or an animation loop.

| Time     | Original visible reactions | Corrected visible reactions |
| -------- | -------------------------: | --------------------------: |
| 1,499 ms |                          1 |                           1 |
| 1,500 ms |                          1 |                           0 |
| 1,501 ms |                          1 |                           0 |

The held-frame test advances the monotonic clock independently of the expiry callback. The observed guarantee applies when execution resumes and the view evaluates its current projection. The browser cannot paint while execution is frozen. [Social view](../../../apps/web/src/features/room/socialView.ts) · [Social controller](../../../apps/web/src/features/room/socialController.ts) · [Room controller](../../../apps/web/src/features/room/roomController.ts)

### B. Stale announcement restoration

The original hook hid a published reaction announcement while disabled but retained it under the same draft generation. Restoring the same peer could reinsert the old live-region text without a new reaction. The original reproduced reinsertion at both 500 ms and 1,100 ms. The correction leaves the region empty on both restorations until an eligible current arrival.

The reaction generation advances at transient interruption entry, terminal peer detach and conversation clearance. Draft ownership remains current during temporary interruption. Cleanup invalidates pending callback identity before cancelling its timer. Even a dequeued callback must match both the pending identity and the authoritative generation before publishing. Last-announcement time remains independent of ownership and preserves the one-second rate guard through interruption. The new eligible announcement is absent at 999 ms and publishes at 1,000 ms. Incoming authorized CHAT remains eligible during RTC interruption through current draft ownership.

The observed result is live-region DOM ownership and timing. Speech behavior can vary by assistive technology. [Social panel](../../../apps/web/src/features/room/SocialPanel.tsx) · [Announcement hook](../../../apps/web/src/features/room/socialView.ts)

## Deterministic and browser evidence

The same expanded suite produced 10 PASS and seven expected FAIL on the original application, then 17 PASS and zero FAIL on the corrective candidate. The clock and callback ordering were controlled independently.

| Regression group                        | Cases |
| --------------------------------------- | ----: |
| Held-frame expiry boundaries            |     3 |
| In-place announcement restoration       |     2 |
| Competing callbacks at expiry           |     4 |
| Staggered deadlines and capacity        |     1 |
| Already-dequeued stale callback fencing |     6 |
| Rate guard and incoming chat            |     1 |
| Total                                   |    17 |

The tests establish one social React subscription, one pending visual frame, one controller expiry timer, and bounded independent announcement work for chat and reactions. The settlement guard prevents recursive publication. Stale callbacks have no effect on current presentation or announcements. Chat and reaction state remain bounded, and draft and history ownership follow the existing room and peer lifecycle. [Component tests](../../../apps/web/src/features/room/RoomPanel.test.tsx)

The private Chromium host and guest cases use the final UI and the production typed send boundary. Both observe the original reaction announcement, its clearance during transient RTC interruption, an empty reaction region after restoration, authorized incoming CHAT during interruption, and display and announcement of a new eligible reaction. They verify the same peer and negotiation, the same Ready state, both videos still playing, unchanged playback command authority and no additional signaling frames during in-place recovery. Controlled RTC callbacks are software fixtures. Actual network interruption and physical recovery remain Phase 4D evidence. [Final-UI Chromium tests](../../../apps/web/e2e/phase4c-ui.spec.ts)

## Recorded local verification

The independent reviewer inspected GitHub metadata, complete repository trees, committed evidence, the corrective production source and the regression tests. The results below come from the local pre-commit and exact-commit verification of the correction. No GitHub Actions runs were associated with the corrective commit. Suite execution, independent reproduction of the external report checksum and physical qualification were outside the independent review.

| Check                                              | Recorded result                                                                                       |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Protocol                                           | 356 passed                                                                                            |
| Sync engine                                        | 109 passed                                                                                            |
| Signaling                                          | 248 passed                                                                                            |
| Web                                                | 671 passed                                                                                            |
| Workspace total                                    | 1,384 passed                                                                                          |
| Qualification-tool unit tests                      | 14 passed                                                                                             |
| Full Chromium on the exact commit                  | 97 passed, one worker, zero failures, unexpected skips or retries                                     |
| Focused deterministic correction                   | 17/17 passed                                                                                          |
| Repeated targeted regression                       | Three passes of 108 tests each                                                                        |
| Repeated final-UI Chromium                         | 21/21 passed across three repetitions                                                                 |
| Original P4A-F01                                   | 30/30 passed                                                                                          |
| Loaded retry equality                              | 4/4 passed                                                                                            |
| Fractional-clock admission                         | 4/4 passed                                                                                            |
| P4B-F01 loaded recovery                            | 8/8 passed                                                                                            |
| Formatting, lint and types                         | PASS                                                                                                  |
| Production build and distribution smoke            | PASS                                                                                                  |
| Private trusted ingress                            | PASS                                                                                                  |
| v1/v2 cutover and paired rollback                  | PASS                                                                                                  |
| Combined privacy, responsive UI and reduced motion | PASS                                                                                                  |
| Production audit                                   | Zero vulnerabilities                                                                                  |
| Full audit                                         | Nine known moderate development findings under `GHSA-g3hv-75wg-m249`. Zero high or critical findings. |

Initial fixture lint rejected dynamically captured timer callbacks typed as `Function`. Checking the timer value and invoking it with `Reflect.apply` resolved the fixture lint issue. The final deterministic fixture completes a fresh peer handshake before invoking obsolete work. The initial sandboxed remote lookup could not resolve GitHub. Scoped network access verified the live refs and account. The original local verification and correction records retain the execution detail. [Original local verification](2026-12-01-local-verification.md) · [P4C-F01 correction evidence](2026-12-01-p4c-f01-correction.md)

The external sanitized `driftless-phase4c-verification-report-r2.txt` has 21,964 bytes and 161 lines. Its locally reported SHA-256 is `bfd43f06458f59ef384a0b41404304d0595317dbc915b54c4b1b63abc9be056c`.

## Deferred qualification compatibility

**P4C-N01 — NON-BLOCKING / DEFERRED TO SEPARATELY AUTHORIZED PHASE 4D QUALIFICATION INTEGRATION**

The original Phase 3 soak wrapper expects `Peer data channel is connected.` at line 120. The approved current UI uses `Connected to the other participant.` The 14 qualification-tool unit tests cover tool logic. Current end-to-end soak-wrapper compatibility remains open. A separately reviewed Phase 4D qualification integration must account for current UI readiness and strict protocol v2. Historical qualification tooling and evidence retain their original bytes. [Historical soak wrapper](../../../tools/qualification/phase3/soak.mjs#L120)

## Remaining qualification

**PHASE 4C — CLOSED / INDEPENDENT SOFTWARE IMPLEMENTATION REVIEW PASS.** Phase 4A (18/18), Phase 4B (15/15) and Phase 4C (9/9) account for **42 of 47 mandatory requirements independently accepted**. Phase 4 remains **IN PROGRESS**. Phase 4D, Phase 5 and Phase 6 are **NOT STARTED**. Independent GitHub verification of the documentation-only closure and separate authorization precede Phase 4D qualification-readiness planning.

- Phase 4D retains six frozen rows. P4-QUAL-01 and P4-PHY-01 through P4-PHY-04 are mandatory. P4-PHY-05 is optional. Integrated software qualification runs on one exact candidate, including three consecutive full one-worker Chromium passes with zero retries, ten focused integrated repetitions, the installed Chrome matrix, and private abuse and resource qualification.
- The physical prerequisite is verified trusted public TLS ingress with deployed source attribution and deployment-specific Unix socket isolation and ACL evidence. USB ADB/CDP instrumentation requires separate authorization and review. The qualification integration must address P4C-N01 and use the exact current candidate.
- Physical qualification uses Mac Wi-Fi and Android validated cellular, a comparable tested direct topology and matched unloaded and maximum-social windows of at least 1,800 continuous seconds each. Keep the frozen per-second offsets of host CHAT/REACTION at 100/600 ms and guest CHAT/REACTION at 350/850 ms. Each family and direction requires 1,800 scheduled slots and at least 1,782 handoffs. Valid receipt and dispatch must each equal handoffs by the fixed five-second observation drain cutoff, with zero nominal receive-quota drops.
- Both windows require at least 95% valid sample coverage, p95 absolute drift at most 250 ms, p99 at most 500 ms, maximum at most 750 ms and at most two consecutive valid observations above 500 ms. Loaded drift increases are limited to 50 ms at p95 and 100 ms at p99. Applicable Phase 3 functional thresholds remain in force. Native buffer observation at 32 KiB remains evidence-only.
- The scripted software recovery target remains 25 seconds, the adverse analytical envelope remains 36 seconds, and the physical recovery gate remains 30 seconds from validated restoration. Existing physical debt retains its recorded disposition. Public forced-relay T3/T4 remain **GAP / DEFERRED**. Progressive Watch remains **NOT TESTED**.

[Frozen Phase 4D contract](../../PHASE4_DESIGN.md#24-phase-4d-qualification-contract) · [Acceptance matrix](../../PHASE4_DESIGN.md#25-complete-acceptance-matrix) · [Physical qualification plan](../../PHASE4_DESIGN.md#27-physical-qualification-plan) · [Physical qualification debt](../../../PROJECT_STATE.md#physical-qualification-debt)
