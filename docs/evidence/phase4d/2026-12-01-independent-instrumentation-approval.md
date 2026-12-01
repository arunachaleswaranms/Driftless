# Phase 4D.1 independent instrumentation approval

**Independent approval date** — 1 December 2026

**Closure execution date** — 1 December 2026 (Asia/Kolkata)

**PHASE 4D.1 INDEPENDENT REVIEW PASS — ALL SIX INSTRUMENTATION FINDINGS CLOSED — P4C-N01 CLOSED — DOCUMENTATION CLOSURE AUTHORIZED**

**PHASE 4D.1 — CLOSED / INDEPENDENT QUALIFICATION INSTRUMENTATION READINESS REVIEW PASS**

## Independent GitHub verification

| Candidate           | Commit                                     | Tree                                       | Tracked entries |
| ------------------- | ------------------------------------------ | ------------------------------------------ | --------------: |
| Original published  | `c14f0bd77f01424a9a4efdbc3190fcb1324f0f06` | `42ffac0e837a36cc8b24dcc6ae6eb83246c01a29` |             365 |
| Approved corrective | `d8a8597a3b19ccc4a06374cfbd88e70f4f62bc57` | `cb0daa35fc70930331faacc72b0bccb9c2c5a24c` |             367 |

The independent reviewer verified GitHub publication on `phase/4-room-reliability-ux`. The corrective commit's sole parent is the original candidate, whose sole parent is the approved Phase 4C closure `9bb63ebe6a5acd7870b62ee381fafa30cb1d8e66`. Both candidates have Arunachaleswaran M S <arunachaleswaranms@gmail.com> as author and committer. The GitHub account is `arunachaleswaranms`. The complete corrective commit message is `fix: harden qualification continuity and external CDP readiness`. It is unsigned, which is non-blocking under existing project policy. The independent reviewer performed zero repository writes.

Both complete recursive GitHub repository trees were retrieved without truncation. The comparison found 16 changed paths, with 14 existing files modified and two added, 1,052 insertions and 172 deletions. All 351 protected existing entries matched by path, mode, type and object ID. Production source, the corrected `package-lock.json` blob `263b611284a6facaf59104d6cc2bf31cf80615ca`, historical tooling and evidence, earlier Phase 4D.1 evidence, the ingress plan, master plan and roadmap gates were preserved.

The frozen design retains Git blob `3509bc840296aa733ad6db1c8aa6020569b9875a` and SHA-256 `84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461`. All 48 acceptance rows and AC-4A-001 retain the approved bytes. ADR-0008 and ADR-0009 retain their approved blobs and accepted status. [Frozen acceptance matrix](../../PHASE4_DESIGN.md#25-complete-acceptance-matrix) · [AC-4A-001](../../PHASE4_DESIGN.md#36-approved-implementation-clarification-ac-4a-001) · [ADR-0008](../../adr/0008-trusted-signaling-ingress.md) · [ADR-0009](../../adr/0009-protocol-v2-and-social-transport.md)

Closure preflight matched local, upstream and live feature refs to the approved corrective candidate, with 0/0 divergence and a clean worktree and index. Live `main` remained at `d00bb3ec4749135b996bb0a9db468629168fb72b`. Live `phase/3-local-sync` remained at `fd521b7428aaf271eb33cb875c12af37779ea20f`. No Phase 4 pull request existed. [Original candidate](https://github.com/arunachaleswaranms/Driftless/commit/c14f0bd77f01424a9a4efdbc3190fcb1324f0f06) · [Corrective candidate](https://github.com/arunachaleswaranms/Driftless/commit/d8a8597a3b19ccc4a06374cfbd88e70f4f62bc57)

## Independent finding dispositions

### P4D1-F01 — CLOSED

The existing ESLint development dependency `cross-spawn` moved from 7.0.6 to the patched 7.1.0 for GHSA-ghv9-86vm-4v8m / CVE-2026-137199. The minimal lockfile change covers the version, tarball URL and integrity fields. Package manifests and unrelated dependencies retained their existing versions. The latest candidate preserves the corrected lockfile. Fresh local audits recorded zero production, high or critical findings. The critical vulnerability was remediated with no waiver. [Recovery evidence](2026-12-01-instrumentation-recovery.md) · [GitHub advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)

### P4D1-F02 — CLOSED

Real typed sender handoffs are correlated with separate valid receipt, social-quota refusal, aggregate refusal and actual state dispatch. In the controlled compression cases each direction recorded five handoffs, three state dispatches and two expected defensive social-quota drops. A separate fixture recorded actual aggregate refusal independently of both social-quota drops and successful dispatch. The transient case attributed reaction suppression to the current receiver state. The observer uses current social-state mutation for exact dispatch totals. The production path has no acknowledgement mechanism for this measurement and DOM history counts do not enter the totals.

Defensive drops are expected evidence in the deliberate pressure tests. Nominal physical workload requires zero receive-quota drops. [Receiver attribution evidence](2026-12-01-instrumentation-recovery.md#p4d1-f02--receiver-attribution)

### P4D1-F03 — CLOSED

Narrow native pass-through wrappers provide synchronous qualification-only witnesses for pause, seek and host rate operations. The witnesses retain conservative occurrence-time bounds when matching native events arrive later. Visibility events remain evidence even when delivery follows restoration. A bounded 100 ms page heartbeat detects observation gaps at the 500 ms threshold. The seal checks unresolved adverse states. Timing that remains ambiguous is GAP. The correction preserves product playback behavior, historical drift scoring and the social cutoff.

| Reported observation                     | Pause occurrence upper bound vs. T2 | Event creation lower bound vs. T2 | Native callback lower bound vs. T2 |
| ---------------------------------------- | ----------------------------------: | --------------------------------: | ---------------------------------: |
| Committed correction evidence            |                         −108.447 ms |                       −129.512 ms |                         +66.688 ms |
| Separately supplied exact-commit handoff |         At least 107.1 ms before T2 |                                 — |          At least 68.2 ms after T2 |

The independent reviewer accepted the delayed-event correction for private instrumentation readiness. Browser-native transition coverage remains bounded by observable operations and timing evidence. [Committed delayed-event evidence](2026-12-01-final-instrumentation-hardening.md#f03--delayed-continuity-events)

### P4D1-F04 — CLOSED

T2 remains fixed at T1 plus a five-second drain. Both receipt and resolution require conservative attribution on or before T2. Finalized accounting is immutable. Late or ambiguous events retain separate classifications and cannot improve the scored result. Following a 50 ms retrieval margin, the accepted post-T2 read retrieves only cutoff-qualified evidence within the absolute 250 ms deadline. The deadline allows neither retry nor extension of the drain. [Cutoff and retrieval evidence](2026-12-01-instrumentation-recovery.md#p4d1-f04--logical-seal-and-bounded-retrieval)

### P4D1-F05 — CLOSED

The combined private external CDP fixture starts two dedicated browser processes with separate temporary profiles and distinct loopback CDP endpoints. It requires exactly one qualifying page per endpoint and rejects duplicate endpoints and ambiguous pages. It verifies the executed artifact and installs observers before room creation or join. Opposite roles use actual product setup and independently loaded media, explicit Ready and host-authorized Play. An ephemeral challenge verifies that both observers belong to the same authenticated pair. The output excludes the challenge, proof and protocol correlation identifier.

The fixture reuses the existing scheduler, sampler, collector and seal. Reload or navigation invalidates the acquisition. Evaluation and abort handling are bounded. The fixture removes observers, detaches CDP, verifies that both original browsers and pages survive detach, and then cleans up only its own processes. The approval covers same-host private software integration. Operator-directed physical USB acquisition requires separate authorization and actual Android attachment validation. [External CDP correction evidence](2026-12-01-final-instrumentation-hardening.md#f05--combined-external-cdp-measurement)

### P4D1-F06 — CLOSED

Manifest format 2 derives the private readiness verdict. The original all-missed fixture serialized PASS with 240 scheduled slots and zero handoffs. The corrected validator returns FAIL. For a nominal 60-second private loaded rehearsal each family/direction row independently requires at least 59 of 60 handoffs, and 58 of 60 fails. Shortened fixtures require meaningful workload completion with a successful handoff in every scheduled slot. This private floor is an independent-review testing convention. The frozen physical floor remains 1,782 of 1,800 per family and direction.

Validation checks exact matched duration, run profile order, provenance-derived match keys, drift-slot accounting, coverage arithmetic, rejection and miss reason identities, handoff/receipt/dispatch correspondence, continuity, the fixed retrieval bound and cleanup. A measured FAIL takes precedence over an unrelated GAP while both remain visible. Inconsistent supplied PASS is rejected. Physical qualification remains GAP. [Private verdict correction evidence](2026-12-01-final-instrumentation-hardening.md#f06--non-vacuous-private-readiness-verdict)

## P4C-N01 — CLOSED / CURRENT-CANDIDATE COMPATIBILITY ADAPTER ACCEPTED

The unchanged historical Phase 3 wrapper expects `Peer data channel is connected.` The approved current UI uses `Connected to the other participant.` The separate Phase 4 adapter establishes readiness through the verified executed artifact and actual application state, including the authenticated current peer, matched independent media, explicit Ready and host-authorized playback. The historical wrapper remains at its original blob. [Current-candidate adapter](../../../tools/qualification/phase4/readiness.mjs) · [Historical qualification tooling](../../../tools/qualification/phase3/README.md)

## Trusted ingress readiness plan — accepted as planning only

**TRUSTED INGRESS READINESS PLAN — ACCEPTED AS PLANNING ONLY**

The plan retains a dedicated directly reachable TLS edge, actual TCP peer attribution, stripping of untrusted source headers and exactly one trusted source assertion. Signaling uses an isolated Unix-domain socket with dedicated UID/GID, mode 0660, verified ACLs and no TCP fallback. Exact Origin and strict v2 apply with coordinated cutover and rollback. The planned edge has 128 incomplete connection slots, an absolute five-second pending deadline, an 8 KiB request-header limit and a separate upgraded-transport budget.

Public ingress remains **NOT PROVISIONED / NOT VERIFIED**. All implementation feasibility gaps remain for separately authorized Phase 4D.2 work. Public provisioning and deployment have their own explicit operator authorization. [Trusted ingress readiness plan](../../PHASE4D_INGRESS_READINESS_PLAN.md)

## Recorded private rehearsals

These are the exact committed same-host software observations.

| Mode                                | Valid samples unloaded/loaded | Loaded handoffs | p95 unloaded/loaded (ms) | Retrieval unloaded/loaded (ms) |
| ----------------------------------- | ----------------------------: | --------------: | -----------------------: | -----------------------------: |
| External CDP Chromium 153.0.8010.12 |                         60/60 |             239 |              0.458/0.647 |                  56.210/56.477 |
| Launched Chromium 153.0.8010.12     |                         60/60 |             240 |              0.388/0.479 |                  55.678/55.276 |
| Installed Chrome 158.0.8127.88      |                         60/60 |             240 |              0.495/0.314 |                  54.089/55.192 |

External CDP loaded counts were host CHAT 59, guest CHAT 60, host REACTION 60 and guest REACTION 60. Across three independent rehearsals 719 of 720 scheduled loaded handoffs succeeded. One expected local busy rejection accounted for the remaining slot. Each successful handoff reconciled to one valid receipt and actual dispatch. There were zero nominal receiver quota drops. All six windows recorded complete private continuity and cleanup PASS.

The initial external CDP artifact check exposed the previous parsed script owner alongside the verified reload. The check was scoped to the freshly verified document. A later setup retry permitted private mDNS discovery while retaining loopback ingress and loading separate inputs from the verified media fixture. The expired disposable private certificate was regenerated for the isolated fixture. The rehearsals supply private evidence only. [Committed rehearsal evidence](2026-12-01-final-instrumentation-hardening.md#local-execution)

## Recorded software verification

The independent reviewer inspected the actual corrective source, regression cases, committed evidence, complete repository trees and GitHub metadata. The suites below were executed locally. The independent reviewer performed source and evidence review without rerunning the suites. GitHub reported zero Actions runs associated with the corrective candidate.

| Check                                               | Recorded local result                                                                                             |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Protocol, sync engine, signaling and web            | 356, 109, 248 and 671 passed, respectively. Workspace total 1,384.                                                |
| Historical qualification tools                      | 14 passed.                                                                                                        |
| Application Chromium                                | 97 passed.                                                                                                        |
| Private measurement browser cases                   | 13 passed.                                                                                                        |
| Focused deterministic instrumentation               | Three passes of 51 tests.                                                                                         |
| Browser execution                                   | One worker, zero unexpected skips, retries or failures.                                                           |
| Formatting, lint and types                          | PASS.                                                                                                             |
| Build and distribution smoke                        | PASS.                                                                                                             |
| Accepted Phase 4A, 4B and 4C correction regressions | Preserved and passed.                                                                                             |
| Private ingress and v1/v2 cutover and rollback      | PASS.                                                                                                             |
| External CDP abort and cleanup                      | PASS.                                                                                                             |
| Production artifact isolation                       | PASS.                                                                                                             |
| Production audit                                    | Zero findings.                                                                                                    |
| Full audit                                          | Nine previously accepted moderate development findings under GHSA-g3hv-75wg-m249. Zero high or critical findings. |

[Committed software verification](2026-12-01-final-instrumentation-hardening.md#local-execution) · [Moderate advisory disposition](2026-12-01-instrumentation-recovery.md#p4d1-f01--development-dependency-security)

The locally reported `driftless-phase4d1-verification-report-r3.txt` has 36,925 bytes, 666 lines and SHA-256 `4cc708ade82bea98905e303a0836cf7624ae8139af69e30887e019e9532648ce`. The previous reports and recovery archive are preserved. Independent review excluded reproduction of the external report checksum and inspection of the archive.

## Remaining qualification

Phase 4A closed at **18/18**, Phase 4B at **15/15** and Phase 4C at **9/9**. Phase 4D.1 accepted private instrumentation readiness. Phase 4 remains **IN PROGRESS** at **42 of 47 mandatory requirements accepted**. Instrumentation readiness adds no frozen row passes. Phases 4D.2, 4D.3, 4D.4, 5 and 6 remain **NOT STARTED**.

| Row        | State                                  |
| ---------- | -------------------------------------- |
| P4-QUAL-01 | PENDING FINAL INTEGRATED QUALIFICATION |
| P4-PHY-01  | NOT EXECUTED / GAP                     |
| P4-PHY-02  | NOT EXECUTED / GAP                     |
| P4-PHY-03  | NOT EXECUTED / GAP                     |
| P4-PHY-04  | NOT EXECUTED / GAP                     |
| P4-PHY-05  | NOT EXECUTED / OPTIONAL                |

- **4D.2.** Complete separately authorized trusted ingress implementation and private security verification. Physical work requires compliant trusted public TLS ingress, verified deployed source attribution, and deployment-specific Unix socket and ACL isolation. Public provisioning and deployment require explicit operator authorization.
- **4D.3.** Qualify the exact final integrated candidate. Execute three consecutive full one-worker Chromium passes, ten focused integrated repetitions, installed Chrome verification, private abuse and resource qualification, and fresh audits.
- **4D.4.** Obtain separate authorization for physical acquisition and validate the actual USB ADB/CDP path. Qualify a genuine Mac Wi-Fi and Android cellular pair with matched unloaded and loaded 1,800-second windows. Use all frozen workload and clock-calibration parameters. Each family/direction independently requires at least 1,782 handoffs, with handoff = valid receipt = dispatch, zero nominal receive-quota drops and the fixed five-second drain.

Physical drift gates remain at least 95% valid sample coverage, p95 at most 250 ms, p99 at most 500 ms, maximum at most 750 ms and at most two consecutive valid observations above 500 ms. Loaded increases are at most 50 ms for p95 and 100 ms for p99. All frozen functional thresholds remain applicable. Native 32 KiB observation remains evidence-only. The scripted 25-second software recovery target, adverse analytical 36-second envelope and physical 30-second recovery gate retain their separate roles.

All existing deferred physical debt is preserved. Public forced-relay T3/T4 remain **GAP / DEFERRED**. Progressive Watch remains **NOT TESTED**. [Frozen qualification contract](../../PHASE4_DESIGN.md#24-phase-4d-qualification-contract) · [Qualification readiness and procedures](../../PHASE4D_QUALIFICATION_READINESS.md) · [Project state](../../../PROJECT_STATE.md)

## Next exact step

Independently verify the Phase 4D.1 documentation-only closure commit. After successful verification and separate authorization, proceed to Phase 4D.2 trusted ingress implementation and private security verification. Public provisioning and deployment require explicit operator authorization.
