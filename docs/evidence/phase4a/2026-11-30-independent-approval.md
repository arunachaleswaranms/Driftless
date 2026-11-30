# Phase 4A independent approval

**Date** — 30 November 2026

**PHASE 4A INDEPENDENT REVIEW PASS — P4A-F01 CLOSED — ADR-0008 APPROVED — SOFTWARE IMPLEMENTATION GATE ACCEPTED**

## Reviewed candidates

| Candidate                   | Commit                                     | Tree                                       |
| --------------------------- | ------------------------------------------ | ------------------------------------------ |
| Original implementation     | `0cdbe735de1718bb9af77d7e4ba8190b96c1b219` | `8a0b1dd9d71631565f0e0eadc044cf2b282bd596` |
| Approved P4A-F01 correction | `48efe7825e3ecfde1052e7556a39120c127dcf80` | `2ff266ebd3711a04148323ad104a1c765526683a` |

The independent reviewer verified publication on GitHub, the complete trees, both commit identities, and sole-parent ancestry. Both commits name Arunachaleswaran M S `<arunachaleswaranms@gmail.com>` as author and committer. The approved correction had 313 tracked blobs and the original implementation as its sole parent. Its live ref was `phase/4-room-reliability-ux`. The original implementation's sole parent was `main` at `d00bb3ec4749135b996bb0a9db468629168fb72b`, and the live Phase 3 branch was `fd521b7428aaf271eb33cb875c12af37779ea20f`.

The reviewer verified the correction scope against the actual production diff, committed regression-test source and correction evidence. The clarified design retains AC-4A-001 and all 48 frozen acceptance rows. Its Git blob is `3509bc840296aa733ad6db1c8aa6020569b9875a` and its SHA-256 is `84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461`. See the [approved clarification](../../PHASE4_DESIGN.md#36-approved-implementation-clarification-ac-4a-001).

## Disposition

**P4A-F01 — HIGH — CLOSED.** The original shared deadline guard expired a signaling attempt and returned a failure to peer work. At retry equality this could invalidate Ready and playback on an otherwise usable connection or keep the room controller from settling a terminal peer event. The correction confines retry expiry to its signaling client and attempt. Room expiry takes precedence. The room controller owns the setup deadline, and the current peer owns disconnect grace. Terminal notifications settle only for the current peer within its room. A healthy peer keeps its Ready cycle and playback authority. Real peer loss releases the peer and resets Ready once. The reviewer found no remaining blocker within the correction scope. See the [reproduction and correction record](2026-11-30-p4a-f01-correction.md#reproduction-and-correction).

The reviewer accepted all 18 mandatory Phase 4A software requirements.

| Requirements                                                    | Count | Software disposition |
| --------------------------------------------------------------- | ----: | -------------------- |
| P4-LIFE-01, P4-LIFE-02, P4-LIFE-03, P4-LIFE-04, P4-LIFE-05      |     5 | Accepted             |
| P4-INV-01, P4-INV-02, P4-INV-03                                 |     3 | Accepted             |
| P4-AUTH-01, P4-AUTH-02, P4-AUTH-03                              |     3 | Accepted             |
| P4-ABUSE-01, P4-ABUSE-02, P4-ABUSE-03, P4-ABUSE-04, P4-ABUSE-05 |     5 | Accepted             |
| P4-RES-01                                                       |     1 | Accepted             |
| P4-REG-02                                                       |     1 | Accepted             |

**ADR-0008 — ACCEPTED — INDEPENDENT PHASE 4A IMPLEMENTATION REVIEW PASS.** The approved contract retains development-only direct-loopback, trusted Unix ingress, strict source validation, restricted UID/GID and ACL requirements, system GNU `ls` on Linux, pending-resource budgets, and the public deployment prerequisites. Shared NAT and saturation remain residual risks. See [ADR-0008](../../adr/0008-trusted-signaling-ingress.md) and the [deployment contract](../../DEPLOYMENT.md#reverse-proxy-and-tls).

## Local execution evidence

| Check                         | Recorded local result                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| Original deterministic cases  | 19 failed, 11 passed                                                                             |
| Corrected deterministic cases | 30 passed                                                                                        |
| Protocol                      | 315 passed                                                                                       |
| Sync engine                   | 109 passed                                                                                       |
| Signaling                     | 247 passed                                                                                       |
| Web                           | 540 passed                                                                                       |
| Workspace total               | 1,211 passed                                                                                     |
| Qualification tools           | 14 passed                                                                                        |
| Chromium                      | 77 passed, one worker, zero retries                                                              |
| Targeted regression           | Three runs of 351 passed each                                                                    |
| Production build              | Passed                                                                                           |
| Production audit              | Zero vulnerabilities                                                                             |
| Full audit                    | Nine known moderate development findings, zero high or critical. Advisory `GHSA-g3hv-75wg-m249`. |

The initial pre-commit workspace run stopped on three web lint violations. Brace-only fixes cleared them, and the complete gate passed before commit and again on the exact approved commit. The [original local verification](2026-11-30-local-verification.md) and [correction evidence](2026-11-30-p4a-f01-correction.md) remain historical records.

The independent review covered GitHub publication and source. Application test execution and report checksum verification are local evidence. The exported `driftless-phase4a-verification-report-r3.txt` was checked locally at 18,899 bytes and 219 lines, with SHA-256 `349cf082d8a8bee16c3c738cda455cc5afd2baa69d2325b870297ece43fb7873`.

## Qualification still required

Phase 4A is closed for software implementation. Phase 4 remains in progress, with Phase 4B, Phase 4C and Phase 4D **NOT STARTED**. Mandatory integrated and physical qualification remains in Phase 4D.

- Deploy the compliant public trusted TLS edge and verify client-source attribution on the deployed path. Record deployment-specific Unix socket isolation, restricted group and ACL evidence.
- Obtain separate authorization for the external USB/CDP workload instrumentation. Run the mandatory integrated and physical qualification on the exact Phase 4D candidate.
- Retain the 25-second scripted software recovery target, the 36-second adverse analytical envelope and the 30-second physical recovery gate from validated restoration.
- Retain public forced-relay T3/T4 as **GAP / DEFERRED**. `DEFERRED-PHYSICAL-002` retains **PASS on the tested direct path**. Items 001 and 003–007 remain open. Progressive Watch remains **NOT TESTED**.

See the [frozen physical qualification plan](../../PHASE4_DESIGN.md#27-physical-qualification-plan) and the [project's physical qualification debt](../../../PROJECT_STATE.md#physical-qualification-debt).
