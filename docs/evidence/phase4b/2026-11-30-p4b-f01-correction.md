# Phase 4B P4B-F01 correction verification

The independent review on `5352d0222450bee46f449973f0a4afe018168d60` (tree `4170ae769bd790f4aa3155271a55f7ec8a86f53a`) accepted 14 of 15 requirements and withheld final approval. It classified P4B-F01 as a **medium mandatory verification evidence gap** for P4-REG-04. The original run proved useful transient behavior with individual handoffs. It did not prove the defined typical and maximum profiles overlapped each role's RTC interruption, or attribute signaling interruptions to actual scheduled attempts. This record supplements the [original Phase 4B verification](2026-11-30-local-verification.md). Local correction verification ran on 2026-11-30. Independent re-review is pending.

## Fixture and timing

The private harness drives the production typed social intents, actual RoomController and Local Sync state, the authenticated control channel, and the real private signaling service. It runs each of the eight cases for a 7,300 ms profile plus a bounded 200 ms observation drain. Each role schedules CHAT every five seconds and REACTION every two seconds in the typical profile. In the maximum profile both run every second at the nominal host 100/600 ms and guest 350/850 ms offsets. The CHAT fixture is 320 decoded bytes and reaction IDs cycle in frozen order. The existing separate 60-second typical exercise remains in the complete suite.

The Node monotonic clock supplies a common planned origin. Before and after each test the harness brackets a page monotonic read with Node timestamps, takes the narrowest of five brackets per page, requires a width of at most 25 ms, checks pre/post agreement within 2 ms, and widens the observed envelope by 2 ms. Slots on the interrupted page are compared directly with that page's observed start and recovery. The other page's slot and receipt timestamps are projected across the full clock bounds. A timestamp that straddles a boundary fails the case. The planned start uses the bracket midpoint. Actual observed times and bounds determine overlap. More than 100 ms late forfeits a slot. No missed slot carries forward.

For signaling the old live socket closes through the browser at the planned offset of 725 ms. A test-only listener holds the next actual WebSocket's open callback. The socket upgrades and remains unbound until the production resume attempt expires and closes it with code 4000. The next socket completes real authenticated resume. The harness records the actual reconnecting state, abandoned close and resumed connected state. For RTC, controlled native state callbacks run at offsets 3,975 and 6,475 ms with the real data channel still carrying native frames. A duplicate disconnected callback leaves one 5 s grace timer, which is cancelled on recovery strictly before expiry. This is controlled software behavior.

The fixture captures actual canonical native sends and their sequences, matches one validated reverse-direction peer envelope per handoff, and observes dispatch, quota drop or interruption suppression at the real receive callback. It checks peer object and negotiation equality, pair generation, both selection and Ready identifiers, authorized playback revision and position, no player pause and stable heartbeat ownership. Unavailable preflight emits no frame and appends no local chat. The shared wire sequence remains consecutive, and total handoffs reconcile to native sends and receipts. Preserved history, cleared reactions and no replay follow the same ownership assertions. The renderer and instrumentation exist only in the private test entry.

## Eight-case overlap

| Profile | Interrupted role | kind      | Validated interval from profile start (ms) | Host overlap C/R | Guest overlap C/R | During handoff / unavailable / busy | During received / dispatched / suppressed |
| ------- | ---------------- | --------- | ------------------------------------------ | ---------------- | ----------------- | ----------------------------------- | ----------------------------------------- |
| maximum | guest            | rtc       | 3981.87–6477.37                            | 3/2              | 3/2               | 5 / 5 / 0                           | 5 / 3 / 2                                 |
| maximum | guest            | signaling | 733.39–6002.99                             | 5/5              | 5/6               | 21 / 0 / 0                          | 21 / 21 / 0                               |
| maximum | host             | rtc       | 3978.34–6478.14                            | 3/2              | 3/2               | 5 / 5 / 0                           | 5 / 3 / 2                                 |
| maximum | host             | signaling | 733.59–5998.59                             | 5/5              | 5/6               | 21 / 0 / 0                          | 21 / 21 / 0                               |
| typical | guest            | rtc       | 3978.80–6482.20                            | 1/1              | 1/1               | 2 / 2 / 0                           | 2 / 1 / 1                                 |
| typical | guest            | signaling | 734.41–6002.41                             | 1/2              | 1/3               | 7 / 0 / 0                           | 7 / 7 / 0                                 |
| typical | host             | rtc       | 3980.92–6482.02                            | 1/1              | 1/1               | 2 / 2 / 0                           | 2 / 1 / 1                                 |
| typical | host             | signaling | 733.58–5997.28                             | 1/2              | 1/3               | 7 / 0 / 0                           | 7 / 7 / 0                                 |

Each direction had both CHAT and REACTION overlap. The signaling cases preserved both directions' social dispatch. The RTC cases withheld the interrupted role's sends, admitted current inbound CHAT, suppressed current inbound REACTION projection, and recovered in place. All cases kept native peer generation 1, the same negotiation and pair, both Ready identifiers, the same media and active playback revision 2. Unexpected replacements, aggregate failures, pauses and quota drops were zero. The sanitized external review package includes each scheduled slot, measured invocation, phase, local outcome, sequence and matching disposition from the exact committed candidate.

## Fractional clocks and deadline regression

`socialAdmission.test.ts` verifies the 500 ms shared and 1,000 ms family boundaries from a fractional origin, including 0.125 ms before the boundary, equality, repeated samples, rollback and catch-up. Atomic debit assertions cover family denial with shared capacity and shared denial with family capacity. The production implementation uses millitoken-scaled accounting with fractional milliseconds from `performance.now()`. The balances can be fractional. No numerical defect or production change was established.

All 30 original P4A-F01 cases ran. Four focused combinations exercise both host and guest and both event orderings at signaling retry equality with active CHAT and REACTION handoff, the same native peer, preserved Ready and revision, and abandoned signaling code 4000. Existing PeerSession negative cases cover grace equality and expiry, late connected callbacks, native terminal failure during grace and stale callbacks after teardown.

## All 15 local acceptance outcomes

| Requirement | Outcome | Current review basis                                                                                                                        |
| ----------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| P4-PEER-01  | PASS    | Reran the strict parser and defensive dispatch cases. No production change.                                                                 |
| P4-PEER-02  | PASS    | Reran authenticated context, sequence and single-channel tests. The matrix checks the same peer and negotiation with consecutive sequences. |
| P4-PEER-03  | PASS    | Reran authority and stale/guest dispatch checks. The matrix compares actual authority state and revision.                                   |
| P4-COMP-01  | PASS    | Reran the isolated v1/v2 compatibility and paired rollback matrix and retired-route ingress check.                                          |
| P4-CHAT-01  | PASS    | Reran the seven frozen wire examples, canonicality, Unicode and UTF-8 boundaries.                                                           |
| P4-CHAT-03  | PASS    | Reran typed preflight and native handoffs. The matrix reconciles handoff outcomes and local history deltas.                                 |
| P4-CHAT-04  | PASS    | Reran FIFO, identity, reconnect, replacement and reload cases. The matrix proves old history survives all in-place cases.                   |
| P4-REACT-01 | PASS    | Reran reaction ID, capacity, expiry, timer and interruption cleanup tests.                                                                  |
| P4-RATE-01  | PASS    | Reran independent clocks and social debit plus four fractional boundary tests.                                                              |
| P4-RATE-02  | PASS    | Reran aggregate charging, overflow and pair-policy termination. The matrix detects no aggregate failure.                                    |
| P4-RATE-03  | PASS    | Reran exact closed-interval compression, busy and actual browser congestion fixtures.                                                       |
| P4-RES-02   | PASS    | Reran bounds and privacy checks. The correction's observer has an explicit bounded receive trace and no production bridge.                  |
| P4-REG-01   | PASS    | Reran all Local Sync regression and loaded legal host command tests.                                                                        |
| P4-REG-03   | PASS    | Reran loaded and unloaded fresh-peer recovery, explicit re-Ready and PAUSE revision 1/SYNC 1.                                               |
| P4-REG-04   | PASS    | Executed all eight combinations with actual per-slot overlap, in-place recovery and current Ready/authority assertion.                      |

## Executed checks

- `npm run test:e2e -- --project=chromium --workers=1 --retries=0 --reporter=list,json --grep 'P4B-F01'` passed the complete initial matrix, then three repetitions.
  - Initial matrix 8/8, 80.2 s, zero skips, failures, retries or flaky outcomes.
  - Repetition 1 8/8, 81.5 s, zero skips, failures, retries or flaky outcomes.
  - Repetition 2 8/8, 81.1 s, zero skips, failures, retries or flaky outcomes.
  - Repetition 3 8/8, 79.3 s, zero skips, failures, retries or flaky outcomes.
- `npm run check` and `npm run test` both exited 0. Workspace counts were protocol 356, sync-engine 109, signaling 248 and web 584, for 1,297. The check includes formatting, lint, types, package builds and built-distribution smoke.
- `npm run test -w @driftless/web -- socialAdmission roomReconnect -t 'fractional social admission|P4A-F01'` exited 0. It selected 38 tests, including all 30 original deadline cases, four equality cases across both roles, and four fractional tests.
- `npm run build` and `npm run test:qualification` exited 0. All 14 qualification-tool tests passed.
- `npm run test:e2e -- --project=chromium --workers=1 --retries=0 --reporter=list,json` exited 0. 90 passed with zero failures, skips, retries or flaky outcomes. Elapsed 332.3 s.
- `node apps/web/scripts/verify-protocol-cutover.mjs` exited 0. Matched pairs upgraded with 101, mixed upgrade status was 426/404, the browser reported generic CONNECT_FAILED, mixed pairing allocated zero membership, and matched rollback passed.
- The existing private `unix-isolation.mjs` fixture exited 0 in a cached network-disabled `python:3.11-slim` container with the Linux Node runtime. It checked distinct UID/ACL, trusted assertion and Origin, source-header stripping, retired route and pending edge limits.
- `npm audit --omit=dev --json` exited 0 with zero production vulnerabilities. `npm audit --json` exited 1 with nine known moderate development entries under GHSA-g3hv-75wg-m249 and zero high or critical findings. The manifests and lockfile retain their baseline bytes.

The initial bring-up caught two test harness issues. Timer wrappers and Playwright callback types needed DOM-safe type/lint handling, and the initial signaling route hook did not intercept the replacement socket. The latter failed the hold assertion while the concurrent RTC case passed. The corrected observer measures the actual native socket and its timeout. No production change addressed either fixture issue.

## Preserved scope and remaining work

The frozen design retains blob `3509bc840296aa733ad6db1c8aa6020569b9875a` and SHA-256 `84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461`, including all 48 acceptance rows and AC-4A-001. Accepted ADRs, the original Phase 4B evidence, historical qualification/tooling, roadmap gates and master DOCX retain their baseline bytes. ADR-0009 remains proposed. This is private software evidence with controlled RTC callbacks and bounded browser clock alignment. The physical outage model, native buffer behavior on real links, external USB/CDP workload, deployed ingress and full Phase 4D verification remain separate gates. Phase 4C presentation and the combined privacy/diagnostics gate remain pending.
