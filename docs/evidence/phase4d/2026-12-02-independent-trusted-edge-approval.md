# Phase 4D.2A–B independent trusted edge approval

**Independent review date** — 2 December 2026

**Closure execution date** — 3 December 2026 (Asia/Kolkata)

**PHASE 4D.2B INDEPENDENT REVIEW PASS — P4D2A-F01 THROUGH F05 CLOSED — PRIVATE TRUSTED TLS EDGE ACCEPTED — DOCUMENTATION CLOSURE AUTHORIZED**

## Independently reviewed candidate

| Field                   | Value                                                   |
| ----------------------- | ------------------------------------------------------- |
| Branch                  | `phase/4-room-reliability-ux`                           |
| Candidate               | `544496e584180188fdbc1bfc21ae0ce05d2ec43a`              |
| Tree                    | `f0251b348ae6518080d7410a0314ed36eee69cfe`              |
| Sole parent             | `333abe108e9bef3b54fecb689343e05addf984fd`              |
| Parent tree             | `64816a47a04540355fc114518bc667c61b57a220`              |
| Complete commit message | `feat: implement trusted TLS edge with bounded ingress` |
| Author and committer    | Arunachaleswaran M S <arunachaleswaranms@gmail.com>     |
| GitHub account          | `arunachaleswaranms`                                    |
| Candidate timestamp     | 2 December 2026, 17:50:19 UTC                           |
| Signature               | Unsigned, non-blocking under existing project policy    |

The independent reviewer retrieved both complete recursive trees without truncation. The candidate increased tracked entries from 368 to 394. It changed 30 paths, with four existing files modified, 26 additions, 4,540 insertions and seven deletions. All 364 protected entries matched by path, mode, type and object ID, including existing production source and application tests, historical tooling and evidence, and accepted Phase 4D.1 instrumentation. Live `main` remained at `d00bb3ec4749135b996bb0a9db468629168fb72b` and live `phase/3-local-sync` remained at `fd521b7428aaf271eb33cb875c12af37779ea20f`. The feature ref matched the candidate. There was no Phase 4 PR, and the reviewer performed no repository writes. [Candidate on GitHub](https://github.com/arunachaleswaranms/Driftless/commit/544496e584180188fdbc1bfc21ae0ce05d2ec43a)

The frozen architecture retains blob `3509bc840296aa733ad6db1c8aa6020569b9875a` and SHA-256 `84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461`. All 48 acceptance rows and AC-4A-001 retain the approved bytes. AC-4D2A-001 and accepted ADR-0008 and ADR-0009 are preserved. The approved lockfile blob is `5ed3b7f420478ea2c6f557b5632241d7afeb5fa2`. [Frozen design](../../PHASE4_DESIGN.md#25-complete-acceptance-matrix) · [AC-4D2A-001](../../PHASE4D_TRUSTED_EDGE_IMPLEMENTATION.md#ac-4d2a-001) · [ADR-0008](../../adr/0008-trusted-signaling-ingress.md) · [ADR-0009](../../adr/0009-protocol-v2-and-social-transport.md)

## Independent finding dispositions

### P4D2A-F01 — closed

**CLOSED — PRODUCTION DEPENDENCY REMEDIATION ACCEPTED.** The exact production manifest pin replaced ws 8.22.0 with 8.23.0 for GHSA-37g9-w4hg-h9qr / CVE-2026-140009. The four corresponding lockfile values are the workspace dependency pin, resolved version, tarball URL and integrity value. Unrelated dependency resolutions and cross-spawn 7.1.0 are preserved. The existing production server inherits the patched default ceiling of 60 pending automatic Pong responses. Normal Ping/Pong, the seeded-counter bounded termination fixture and existing signaling heartbeat and recovery tests passed locally. The seeded-counter fixture uses one ordinary input at the configured ceiling and provides bounded termination evidence without a traffic-driven backlog. The local production audit reported zero findings, and the full audit reported zero high or critical findings. [ws advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) · [Bounded regression](../../../services/edge/test/ws-patch.test.mjs)

### P4D2A-F02 — closed

**CLOSED — AC-4D2A-001 ACCEPTED.** The incoming request and reconstructed upstream request each have an inclusive exact serialized limit of 8,192 bytes. The edge retains a fixed 8,192-byte header buffer and a bounded 16 KiB tail. It checks strict framing, validates with an independent Node parser, compares the raw parsed fields and reconstructs the request from a fixed allowlist. Real TLS admitted size-eligible 8,191 and 8,192-byte cases and refused 8,193 bytes, including fragmented request lines, fields and the terminal CRLF. Direct serializer guard tests exercise the upstream boundaries. Ordinary reconstruction remains below 1 KiB under the valid field limits.

The origin retains Node’s parser-accounted `maxHeaderSize: 8192`. Original macOS and Linux probes accepted 8,193 serialized bytes, with first closures at 8,221 and 8,281 bytes for the two layouts. These are origin parser observations. The edge supplies the complete serialized-byte limits. [Implementation clarification](../../PHASE4D_TRUSTED_EDGE_IMPLEMENTATION.md#ac-4d2a-001) · [Targeted recovery](2026-12-02-trusted-edge-targeted-recovery.md)

### P4D2A-F03 — closed

**CLOSED — PRIVATE BROWSER ENVIRONMENT RECOVERY ACCEPTED.** Standalone Chromium observed zero candidates in the network-disabled namespace and zero on the internal bridge without a default route. The same internal bridge with a link-only route and no gateway gathered host candidates and established bidirectional WebRTC. Non-root Chromium ran with its own sandbox under the supported default-deny seccomp profile. The disposable internal Docker network had no published ports. The route setup was confined to the fixture namespace. A bounded non-local egress probe was refused, private mDNS discovery worked, and the standalone control had zero ICE servers. Private TLS trust was scoped to the disposable leaf. Production RTC behavior was preserved.

Standalone Chromium and installed Chrome both passed. The installed Chrome result covers the standalone control. Bundled Chromium passed native host-to-host UDP and both application comparisons using identical verified artifacts. It exercised direct-loopback and the complete HTTPS/WSS product flow through the trusted Unix edge, including matching media, explicit Ready, authorized Play, chat, reactions, recovery and diagnostic copy. A healthy authenticated pair remained usable when the pending pool was full. [Private browser evidence](2026-12-02-trusted-edge-targeted-recovery.md#p4d2a-f03--browser-environment-and-product-verification)

### P4D2A-F04 — closed

**CLOSED — ABSOLUTE DEADLINES, OWNERSHIP AND FRAMING ACCEPTED.** Raw TCP acceptance records monotonic `acceptedAt` and charges the shared 128-slot pending pool before TLS. The five-second deadline is absolute and expires at equality. No activity extends it. Deterministic boundaries cover 4,999, 5,000 and 5,001 ms. The separate 256-slot upgraded pool uses atomic reservation. During commitment both charges coexist. Origin 101 alone leaves the pending charge in place. The downstream local write callback rechecks current ownership and expiry before activation. Closing charges remain held through observed teardown and release exactly once.

Private verification exercised real partial TLS and HTTP, stalled and late origin responses, controlled delayed callbacks, actual transport failure and shutdown, and strict request and response framing. A locally detected edge defect deferred EOF observation while both streams were paused during downstream commitment. The correction temporarily observes native EOF on both transports without consuming buffered bridge data. A submitted downstream 101 may already be in the operating system. The ownership and deadline fence governs local commitment and bridge activation. Remote observation timing is outside the local callback evidence. [Deadline and framing evidence](2026-12-02-trusted-edge-targeted-recovery.md#p4d2a-f04--ownership-framing-and-deadlines)

### P4D2A-F05 — closed

**CLOSED — PRIVATE BOUNDED BRIDGE AND LIFECYCLE ACCEPTED.** The edge forwards the WebSocket byte stream with writes of at most 16 KiB per pump and no application frame queue. Native backpressure stops reads into the blocked destination. The policy bounds sustained observed blockage at five seconds, half-close drain at 500 ms and shutdown observation at two seconds. Cleanup couples both transports, with no automatic origin reconnection or fallback. Native high-water marks are backpressure thresholds. Total process memory includes separate runtime, kernel and TLS allocations.

The temporary blocked-reader fixture verified 6,291,456 bytes with no reported duplication, corruption or truncation, plus reverse delivery. Peak blocked native writable and upstream readable queues were each 16,384 bytes. The local verification record reports sustained blockage cleanup of 5,058–5,085 ms and blocked-write shutdown release in 1–2 ms. Tests observed zero residual owned records before fixture retirement. [Bridge and lifecycle evidence](2026-12-02-trusted-edge-targeted-recovery.md#p4d2a-f05--bounded-backpressure-and-lifecycle)

## Trusted source and Unix isolation

The accepted implementation uses the actual accepted TCP peer and strict literal validation. It strips external source assertions, preserves the exact browser Origin and reconstructs exactly one trusted source assertion through the fixed allowlist. Existing IPv4/mapped IPv6 normalization and IPv6 /64 grouping are preserved. Six real private attribution handshakes formed the four expected groups.

The private Linux fixture verified distinct non-root edge and service identities, the restricted socket GID, runtime directory mode 0710, socket mode 0660, actual ACL checks, unrelated UID denial and pinned Unix socket path identity. Signaling has no TCP listener or fallback on this path. The fixture refused 26 unsafe startup cases and a bind collision and verified an actual paired restart. The timed shared-source trace recorded eight pre-unbind takeover refusals and two same-role resumes after unbind, with unrelated memberships preserved. Deployed public source provenance and deployment-specific isolation remain open. [Private Linux and browser evidence](2026-12-02-trusted-edge-targeted-recovery.md)

## P4D2A-N01 — additional moderate development advisory

**NON-BLOCKING DEVELOPMENT DEPENDENCY DEBT — DEFERRED PENDING COMPATIBLE UPSTREAM RESOLUTION AND PRODUCTION-ARTIFACT ISOLATION VERIFICATION.**

The R3 full audit names two advisory IDs across nine affected moderate development entries. GHSA-g3hv-75wg-m249 was previously accepted. GHSA-c859-jr93-m5j4 is additional and receives the disposition above. It tracks CVE-2026-140006, moderate CVSS 5.4, for incorrect literal escaping by `minimatch.escape()`. The installed and locked version is 10.2.6, and the advisory identifies 11.0.8 as patched. [GitHub advisory](https://github.com/advisories/GHSA-c859-jr93-m5j4)

Read-only inspection of the installed manifests and lockfile confirmed the following direct parent constraints. The patched release is outside all three current major-version ranges.

| Development parent                     | Installed version | minimatch range |
| -------------------------------------- | ----------------- | --------------- |
| `@eslint/config-array`                 | 0.23.5            | `^10.2.4`       |
| `@typescript-eslint/typescript-estree` | 8.70.1            | `^10.2.2`       |
| `eslint`                               | 10.11.0           | `^10.2.5`       |

The sole locked minimatch entry is development-only and was absent from the local production-filtered dependency graph. The new edge uses Node built-ins, and the existing lint configurations use repository-defined glob patterns. The local graph inspection verifies classification. The future release must provide actual production-artifact isolation evidence, an exact production dependency inventory and a fresh production audit. Both moderate advisories require reassessment before final release qualification. [Operator runbook](../../PHASE4D_TRUSTED_INGRESS_RUNBOOK.md#production-dependency-inventory)

## Recorded software verification and publication

The independent reviewer inspected the exact candidate, published metadata, source, tests and committed evidence. The following are the recorded local execution results. The independent reviewer did not rerun the suites. GitHub reported zero Actions runs associated with the candidate.

| Check                                                                                                                           | Recorded local result                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Protocol, sync engine, signaling, web                                                                                           | 356, 109, 248, 671 PASS respectively. Workspace total 1,384 PASS.                                                                |
| Historical qualification                                                                                                        | 14 PASS                                                                                                                          |
| Application Chromium                                                                                                            | 97 PASS                                                                                                                          |
| Private measurement Chromium                                                                                                    | 13 PASS                                                                                                                          |
| Instrumentation                                                                                                                 | 51 PASS                                                                                                                          |
| Edge security                                                                                                                   | 36 PASS on each of three focused repetitions                                                                                     |
| Applicable recorded suites                                                                                                      | Zero unexpected failures, cancellations, skips or retries. Chromium used one worker and zero retries.                            |
| Private Linux isolation, source attribution, complete browser-over-edge smoke, quiet shared-source recovery and paired rollback | PASS                                                                                                                             |
| Audits                                                                                                                          | Zero production, high or critical findings. Nine moderate development entries under GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4. |

The concurrent mixed-transport run measured **128 pending and 256 upgraded**. A separate concurrent run measured **16 static and one health**. Both fixtures reached zero residual ownership after cleanup. These pairings preserve the scope of the observed capacity measurements. [Committed recovery record](2026-12-02-trusted-edge-targeted-recovery.md#regression-and-remaining-gates)

Readiness item 41 is **PASS**. The independent reviewer verified the exact live SHA, sole parent, tree, full nontruncated comparison, human identity and protected scope, with main and Phase 3 preserved and no PR. All 42 private readiness items are complete within the accepted local and independent review scope. The committed recovery record retains the pending-on-publication state it documented at that point. [Historical 42-item inventory](2026-12-02-trusted-edge-targeted-recovery.md#exact-readiness-inventory)

The user-reported external `driftless-phase4d2a-verification-report-r3.txt` has 55,876 bytes, 246 lines and SHA-256 `72f693c8178f95e43b77157b76df46299808e196687d538d1adf87449cf39c3c`. The closure preflight rechecked that metadata and preserved the earlier reports and archive. Independent review did not inspect the external report, reproduce its checksum or inspect the local recovery archive.

## Project status and remaining gates

Phases 4A, 4B and 4C are closed at 18/18, 15/15 and 9/9 respectively. Phase 4D.1 is closed. **Phase 4D.2A private implementation and verification is accepted. Phase 4D.2B passed independent infrastructure security review.** Phase 4 remains **IN PROGRESS** at **42 of 47 mandatory frozen requirements accepted**. This approval adds zero frozen row passes. Phases 4D.2C, 4D.2D, 4D.3, 4D.4, 5 and 6 are **NOT STARTED**. Public ingress is **NOT PROVISIONED / NOT VERIFIED**.

- **P4-QUAL-01** is pending final integrated qualification of the exact candidate, including three consecutive full Chromium passes, ten focused integrated repetitions and installed Chrome verification.
- **P4-PHY-01 through P4-PHY-04** are **NOT EXECUTED / GAP**. **P4-PHY-05** is optional and unexecuted. Prerequisites include actual deployed source provenance and deployment-specific Unix socket and ACL verification, separately authorized actual USB ADB/CDP acquisition and genuine Mac Wi-Fi and Android cellular qualification.
- Physical measurement requires matched unloaded and loaded 1,800-second windows, at least 1,782 handoffs independently per family and direction, handoff = valid receipt = dispatch, zero nominal quota drops, a fixed five-second drain and at least 95 percent valid sample coverage. All frozen workload and clock settings apply. The native 32 KiB observation remains evidence-only. Drift gates retain p95 ≤250 ms, p99 ≤500 ms, max ≤750 ms, at most two consecutive valid observations above 500 ms, loaded p95 increase ≤50 ms and loaded p99 increase ≤100 ms. The scripted 25-second software recovery target, adverse analytical 36-second envelope and physical 30-second recovery gate remain in force.
- Existing deferred physical debt remains. Public forced-relay T3/T4 are **GAP / DEFERRED**. Progressive Watch is **NOT TESTED**. [Frozen contract](../../PHASE4_DESIGN.md#24-phase-4d-qualification-contract) · [Qualification readiness](../../PHASE4D_QUALIFICATION_READINESS.md#remaining-gates-and-independent-review)

## Next exact step

Independently verify the Phase 4D.2A–B documentation closure commit. Then obtain explicit operator decisions and separate authorization for Phase 4D.2C public infrastructure provisioning and deployment preparation.
