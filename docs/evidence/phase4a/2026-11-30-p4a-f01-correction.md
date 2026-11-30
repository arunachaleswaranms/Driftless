# Phase 4A P4A-F01 correction verification

The independent review classified P4A-F01 as **HIGH** on candidate `0cdbe735de1718bb9af77d7e4ba8190b96c1b219` with tree `8a0b1dd9d71631565f0e0eadc044cf2b282bd596`. It requested isolation of the signaling and peer deadlines before closing the Phase 4A gate. Affected requirements are P4-LIFE-04, P4-LIFE-05 and P4-REG-02. This record supplements the [original local verification](2026-11-30-local-verification.md). Independent re-review is pending.

## Reproduction and correction

`roomReconnect.test.ts` drives the actual controller, PeerSession and Local Sync with fake WebSockets, native peers and media. The fixture establishes an authenticated peer, matches media, makes both participants Ready, activates playback at revision 2 and drops signaling. Separate wall and monotonic clocks advance without dispatching the retry timer. A captured timer or event handler drives the required callback order. Synthetic context is used throughout.

On the original candidate a host heartbeat entered the current Local Sync channel closure. `RoomController.#checkDeadlines` expired the resume attempt through `#attemptFailed` and returned false before `PeerSession.sendApplicationMessage`. No SYNC frame was written. The continuous-sync send wrapper treated the result as channel loss. It cleared Ready and playback activation, stopped the old heartbeat and safely paused an otherwise usable peer. The same deadline path skipped legal guest commands, a host heartbeat, a guest observation and Ready traffic.

Data-channel close and error disposed native objects, but the room callback returned before clearing Ready, pausing or counting the loss. Native failed and closed, the disconnect timer and a connected notification at grace equality were fenced before the terminal peer transition. Page return did not settle expired peer grace during a later retry. A retry timer dispatched before a due lease closed the attempt as abandoned before membership cleanup. Leave at retry equality was ignored on its first call. A queued canceled retry delay could also start an extra attempt after leave converted the schedule.

`RoomController.#checkRoomDeadlines` owns room lease, opening and local leave limits. `#checkSignaling` fences the current attempt and guards signaling receive, close, open and proof completion. Retry and setup callbacks verify ownership before acting, and the retry timeout gives the room deadline precedence. `#checkPeer` guards a current peer within its room. Native effects also check setup and the peer's own grace. Terminal peer state is handled under room and peer ownership. `PeerSession.#owns`, `#mayAct` and `checkDisconnectDeadline` guard current native effects and let the room settle due peer grace on lifecycle return. Leave converts the current schedule after local fencing and rejects a replaced delay's callback.

After correction the host writes the due SYNC frame and the next heartbeat on the same channel and negotiation. Media, both Ready tokens and authorized revision 2 remain current. Legitimate host commands advance guest authority to revision 3 without a guest command. A genuine peer failure disposes once, safely pauses once, resets Ready, cancels the old heartbeat, restores 1× on the guest and counts one loss. A replacement starts paused and needs explicit fresh Ready. The peer effect leaves an overdue signaling attempt for its own callback or other signaling work to settle.

The audit followed signaling and room expiry, setup/RTC waiting, async SDP and ICE, native and channel callbacks, Local Sync playback preparation and SYNC effects, disconnect timers, offer recovery, leave and page lifecycle. No production Local Sync, service, protocol, dependency or timing parameter changes were needed.

## Deterministic matrix

Run with `npm run test -w @driftless/web -- src/features/room/roomReconnect.test.ts -t P4A-F01`. The original candidate failed 19 and passed 11 of 30 tests. The corrected candidate passed all 30. The filter intentionally excluded the 55 existing cases from this run. All run in the broader regression.

| Regression test or parameterized group | Cases | Original candidate | Corrected candidate |
| -------------------------------------- | ----: | ------------------ | ------------------- |
| Sends the owned host heartbeat at retry deadline offset −1, 0 and +1 ms before its callback | 3 | −1 passed. At 0 and +1 no SYNC, Ready cleared, paused, zero heartbeat timers. | PASS |
| Handles host channel close, guest channel error, host native failed, guest native closed, host grace callback and guest connected at grace equality when their notification wins the retry deadline | 6 | All failed. Channel callbacks disposed native objects without the room loss transition. Native and grace callbacks also left the peer undisposed. | PASS |
| Accepts current host PLAY, PAUSE and SEEK at the wall-clock retry deadline | 3 | All failed. Authority stayed on revision 2. | PASS |
| Receives a host heartbeat and replies on the current guest channel at retry equality | 1 | Failed. No guest observation. | PASS |
| Keeps the host clock observation when peer observation, retry callback or lifecycle revalidation runs first and rejects a stale signaling callback | 3 | Peer-first failed. Retry and lifecycle first passed. | PASS |
| Completes pending guest Ready preparation at retry equality on the same peer | 1 | Failed. Local Ready did not complete. | PASS |
| Accepts renewed guest Ready at retry equality and publishes a paused host baseline | 1 | Failed. The new Ready token was not received. | PASS |
| Rejects a signaling challenge, proof completion and resume result at retry equality while keeping the current peer | 3 | Passed. Signaling already rejected these late effects. | PASS |
| Fences the local room when leave is the first event to observe retry equality | 1 | Failed. Room stayed active on the first leave action. | PASS |
| Ignores a queued retry delay cancelled by leave before the new attempt starts | 1 | Failed. The canceled callback opened an extra socket. | PASS |
| Handles connected, failed and closed during disconnect grace while a signaling retry is active | 3 | Passed. Events at 4,999 ms kept the recovered peer or terminated once as appropriate. | PASS |
| Settles grace on lifecycle return during the next retry and starts fresh playback only after new Ready | 1 | Failed. No terminal grace processing on lifecycle return. | PASS |
| Gives room expiry precedence when the peer effect, retry callback or terminal event observes the coincident deadlines | 3 | Peer effect and terminal event passed. Retry callback used abandonment before room cleanup. | PASS |

The terminal tests invoke a duplicate close and a late native event after disposal and assert one pause and loss. The room-expiry tests admit a valid peer command at 4,999 ms, observe expiry at 5,000 ms in each ordering, and exercise stale callbacks and commands after cleanup. The old peer cannot change playback or diagnostics in either case. The guest recovery test verifies a single recovery request, a fresh handshake, a new Ready token and an explicit paused baseline. Existing setup coverage fences native completion at 12 seconds, the guest offer at seven seconds and RTC fallback at the clipped limit. Existing recovery tests cover the finite schedule and negotiation exhaustion.

## Acceptance re-evaluation

These outcomes apply to local software evidence. Controls that use unchanged service paths retain the original offline evidence where indicated. Future integrated and physical prerequisites in the original record still apply.

| Requirement | Outcome | Evidence for this correction |
| ----------- | ------- | ---------------------------- |
| P4-LIFE-01 | PASS | Opening timeout and cancellation, independent room, signaling and peer state in controller and Chromium. |
| P4-LIFE-02 | PASS | Host and guest termination and bounded leave-only tests, including first leave at retry equality and a stale delay. Chromium covers guest replacement and invite revocation. |
| P4-LIFE-03 | PASS | Existing request anchors, clock movement and lifecycle tests, and new membership-over-retry precedence and stale callbacks. |
| P4-LIFE-04 | PASS | Both roles keep Ready and peer identity during signaling loss. Disconnect before grace recovers in place. At grace or native failure the peer is disposed once. |
| P4-LIFE-05 | PASS | Exact attempt deadline, stale retry/setup/native completion handling, finite reconnection and leave-only work, and page return during a later retry. Existing 12, seven and clipped three-second checks reran. |
| P4-INV-01 | PASS | Protocol and service strict inputs, distinct random credentials, digest storage and fixed denial. |
| P4-INV-02 | PASS | Masking, explicit copy, strict entry, guest reuse and host revocation in web/service suites and Chromium. |
| P4-INV-03 | PASS | Contested slot and fixed denial service tests, and Chromium wrong, occupied and revoked invite cases. |
| P4-AUTH-01 | PASS | Strict socket-bound challenge/proof, real WebSocket replay and wrong-proof cases, plus browser rejection at retry equality. |
| P4-AUTH-02 | PASS | Single binding, live takeover refusal, grace equality and fresh-service invalidation. |
| P4-AUTH-03 | PASS | Negotiation roles, IDs, ledger and establishment reports. Same peer on resume and fresh authenticated recovery after loss. |
| P4-ABUSE-01 | PASS | Fresh limiter and real-service tests. Original private shared-source trace retained. |
| P4-ABUSE-02 | PASS | Fresh registry ownership and real reservation/transport cap tests. Original pressure record retained. |
| P4-ABUSE-03 | PASS | Fresh direct/trusted source tests including AC-4A-001. Original distinct-UID, TLS stripping and quiet-trace evidence retained. |
| P4-ABUSE-04 | PASS | Fresh parser, frame, native send backlog and fixed-log tests. |
| P4-ABUSE-05 | PASS | Fresh trusted startup, configuration and pending HTTP acceptance tests. Original Linux extended-ACL and TLS evidence retained. |
| P4-RES-01 | PASS | Fresh resource cap, charge release and cleanup coverage. Original private pressure and allocator samples retained. |
| P4-REG-02 | PASS | Fresh Local Sync, playback, continuous-sync and Chromium regressions. Same media, Ready cycle, negotiation and heartbeat through retry. Fresh peer requires new Ready and paused activation. |

## Verification and limits

- The initial workspace run stopped at three web lint violations in the edited files. Brace-only fixes cleared them. The complete local gate ran again after those fixes.
- Three targeted commands ran the room controller, reconnect, room diagnostics, PeerSession and Local Sync tests, including playback and continuous sync. Each passed 351 tests.
- `npm run check` passed 315 protocol, 109 sync-engine, 247 signaling and 540 web tests, 1,211 workspace tests in total. All 14 qualification-tool tests passed in the same command. `npm run build` passed.
- `npm run test:e2e -- --project=chromium --workers=1 --retries=0` passed all 77 tests.
- Fresh `npm audit --omit=dev --json` reported zero vulnerabilities. Fresh `npm audit --json` reported nine known moderate development findings associated with `GHSA-g3hv-75wg-m249` and zero high or critical findings. The full audit returned 1 for the known findings.
- The clarified design SHA-256 is `84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461`, Git blob `3509bc840296aa733ad6db1c8aa6020569b9875a`. All 48 frozen acceptance rows and AC-4A-001 are preserved. ADR-0008 remains proposed.
- Chromium used headless desktop with private loopback fixtures. The controlled-source public TLS and ingress preflight, integrated Phase 4D cases, applicable physical debts and forced-relay T3/T4 remain pending. The existing stale-socket script reached an authenticated replacement at 11.75 simulated seconds against the 25-second software target. The adverse analytical envelope is 36 seconds and the future physical gate remains 30 seconds from validated restoration. Browser execution during suspension and contemporaneous remote membership cannot be observed from these deterministic tests. The prior offline Linux/TLS fixture and capacity measurements are inherited evidence for unchanged service code.
