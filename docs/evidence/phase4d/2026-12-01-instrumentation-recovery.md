# Phase 4D.1 instrumentation recovery — 2026-12-01

**Scope.** Local software readiness on the existing Phase 4 branch. This record preserves the original blocked evidence and adds results for dependency remediation, receiver attribution, continuity and the fixed cutoff. Independent review of the tool source and security evidence is pending. [Original verification](2026-12-01-instrumentation-verification.md)

## Baseline and preservation

- Repository branch `phase/4-room-reliability-ux`, approved HEAD and live ref `9bb63ebe6a5acd7870b62ee381fafa30cb1d8e66`, tree `dd7bfe57cabfebe6f4831a3fb34501d1a84b8a89`, 343 tracked blobs. Fetched and live main and Phase 3 refs matched `d00bb3ec4749135b996bb0a9db468629168fb72b` and `fd521b7428aaf271eb33cb875c12af37779ea20f`. Divergence was 0/0 with no Phase 4 pull request. The verified GitHub account was `arunachaleswaranms`. The effective author and committer were Arunachaleswaran M S with the configured identity.
- The existing implementation intentionally had one modified tracked file and 17 new files. The index was empty. Before edits, the complete allowlisted 18-file inventory was archived outside the repository and each entry's SHA-256 was verified from the archive. The recovery archive SHA-256 is `2b8c04998b1ca60d70a4732cccb661b10a5ff29f42322b509e491702f0984d9d`.
- The original `driftless-phase4d1-verification-report.txt` is 83,075 bytes, 744 lines and SHA-256 `1d7b87abccf58998a553ef401f505699c4664721640faf1817d8376ad3ac9703`. The original local verification and historical repository evidence retain their results.
- The frozen architecture retained Git blob `3509bc840296aa733ad6db1c8aa6020569b9875a` and SHA-256 `84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461`, all 48 rows and AC-4A-001. The accepted ADRs, production source, historical qualification tools and evidence, roadmap gates, manifests and master plan retain their approved versions. [Frozen design](../../PHASE4_DESIGN.md)

## P4D1-F01 — development dependency security

The approved baseline lockfile blob `2498bb986b700ad2b85ab538f54555b80081a9da` locked a single development-only `cross-spawn@7.0.6` through `eslint@10.11.0`. Both `npm explain` and the lockfile establish the parent's `^7.0.6` range and development classification. Node was 26.3.0 and npm was 11.16.0.

The original full audit reproduced nine known moderate development findings and one critical development finding. The production audit found zero. GitHub reviewed GHSA-ghv9-86vm-4v8m on 1 December 2026. The advisory identifies CVE-2026-137199, CVSS 9.2, initial publication 28 November 2026, Windows batch-file command injection and patched 7.x release 7.1.0. Remediation uses the published release. [GitHub advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) · [Official registry metadata](https://registry.npmjs.org/cross-spawn/7.1.0)

An isolated targeted npm update selected 7.1.2 and was rejected because the authorization names exactly 7.1.0. An isolated npm lockfile-only exact resolution retained 7.1.0 after the scratch manifest was restored and npm reconciled the existing compatible transitive graph. The repository diff has three changed fields in the one `node_modules/cross-spawn` object. The release, tarball URL and integrity match npm metadata. The release dependencies remain `which ^2.0.1`, `path-key ^3.1.0` and `shebang-command ^2.0.0`. Every other lock object and all production resolutions remain identical. The repository requires no manifest change, direct cross-spawn dependency or override.

A fresh `npm ci` installed one `cross-spawn@7.1.0` and no 7.0.6 copy. The fresh production audit exited 0 with zero findings. The full audit exited 1 for the nine known moderate development findings under GHSA-g3hv-75wg-m249. High, critical and new advisories were zero. [Previously disposed advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249)

## P4D1-F02 — receiver attribution

The observer records native callback entry and resolution with a current owner. Schema, context and sequence refusal is distinct from aggregate exhaustion, social-specific quota refusal, transient reaction suppression and synchronous authorized social-state mutation. The observer brackets the unchanged PeerSession callback with current controller snapshots and checks the production recovery reason for aggregate refusal. It records an otherwise eligible social receipt only when aggregate admission and the resulting social disposition can be established. Aggregate refusal stays outside the valid-receipt count. An unclassifiable native callback yields a gap in evidence.

A new remote entry object establishes actual authoritative social mutation, including repeated text or reaction and FIFO replacement. Presentation publication and DOM history do not supply dispatch evidence. The observer retains only ephemeral family/sequence/role association in bounded memory. Invalid input, stale context, repeated sequence, native throws, busy, missing receipt, interruption suppression and fresh replacement stay distinct in the tests. The nominal identity remains handoff = valid receipt = dispatch with zero quota drops and zero unexpected aggregate or other dispositions. [PeerSession](../../../apps/web/src/features/room/peerSession.ts) · [Room ownership](../../../apps/web/src/features/room/roomController.ts) · [Social admission](../../../apps/web/src/features/room/socialAdmission.ts) · [Social state](../../../apps/web/src/features/room/socialController.ts) · [Observer](../../../tools/qualification/phase4/browser.mjs)

Each direction produced five typed handoffs and five matching eligible arrivals, with three state dispatches, two social-quota drops and zero unexplained dispositions. The original peer, Ready and playback authority survived. The separate controlled aggregate test recorded 34 typed handoffs and one aggregate refusal of family CHAT. Before that refusal it observed 3 social dispatches and 13 defensive social-quota drops. The refusing callback produced neither a dispatch nor a social-quota charge. The product safely recovered on a fresh paused peer with explicit Ready required. The private transient case attributed one authorized chat dispatch and one separately suppressed reaction on the current peer.

## P4D1-F03 — continuous playback

The collector combines the historical periodic reader with bounded, timestamped media events and subscribed current peer, Ready and playback-authority transitions. The host pass-through playback-rate setter records a non-1× assignment even when it is restored before the next native event. A periodic healthy snapshot cannot erase evidence of an earlier pause, seek, rate change, media error, hidden-page transition or peer/Ready change. Signaling-only interruption is not treated as a pause. Current pair health is checked separately from media playback.

Missing required observations, an incomplete duration, an observation stall or a missing final barrier produce GAP. An attributed product violation produces FAIL even alongside missing evidence. The fixture directly exercises intersample pause and resume, seek, brief host rate change, a controlled hidden-page event, a real media error, controlled RTC state callbacks, a terminal fresh peer and the next Ready cycle. The continuous nominal case maintains both videos and the host's 1× rate. The controlled callbacks provide private software evidence. [Continuity classifier](../../../tools/qualification/phase4/continuity.mjs) · [Browser regressions](../../../tools/qualification/phase4/measurement.spec.mjs)

## P4D1-F04 — logical seal and bounded retrieval

The collector wall-independent `performance.now()` fixes T0, the half-open workload end T1 and T2 before the run. T2 is T1 plus 5,000 ms. The observer selects an applicable overlapping calibration bracket at the event boundary and attaches its identity before a later read or recalibration. The collector reconstructs conservative occurrence and resolution bounds using that bracket and 10 ms headroom per side. The observer retains at most two locally applicable brackets, and the collector holds the run's bounded calibration set. A refresh during warm-up and refresh through the end of the drain preserve the 40 ms bracket width and ten-second freshness rule.

At T2 the collector stops accepting workload settlements. After a fixed 50 ms retrieval margin to prove that each read occurs at or after T2, it requests a final immutable observer record per page. The whole retrieval budget ends at T2 + 250 ms on the collector clock. A late timer or response does not restart it. The final read contributes no live playback state and cannot repair earlier missing continuity. Both receipt and resolved disposition must be proved on or before T2. Conclusively late resolution is excluded, spanning bounds or missing calibration are GAP, and an unobserved or unfinished required delivery cannot become a PASS. Duplicate seal calls return the identical page snapshot. Manifest finalization uses a private staged write and an exclusive link. A partial staged write is removed.

Tests cover T2 equality, before, after, before-arrival/after-dispatch, straddling uncertainty, post-cutoff live changes, expired calibration, delayed collector and browser callbacks, unresolved evaluations, late responses, duplicate sealing, timeout, abort and partial artifact output. The initial short loaded check found two continuity gaps when the warm-up calibration could expire just before the first refresh. Refresh moved earlier while the original bracket still covers the transition. The corrected short run passed both profiles. Review also fenced replacement of the last pre-cutoff continuity read by a delayed poll and excluded samples that finished outside their own slot from continuity evidence. [Collector](../../../tools/qualification/phase4/collector.mjs) · [Timing](../../../tools/qualification/phase4/timing.mjs) · [Retrieval bound](../../../tools/qualification/phase4/seal.mjs) · [Manifest](../../../tools/qualification/phase4/manifest.mjs)

## Private compatibility and rehearsal

P4C-N01 is **locally verified, awaiting independent acceptance**. The separate adapter checks the approved current status, expected source and executed artifact, strict v2 authenticated usable peer, correct roles, matched independent local media, explicit Ready, authorized host Play and actual playback. The historical Phase 3 wrapper and scorer retain their original source. Normal production output contains no qualification bridge. The standalone observer is evaluated only on disposable test pages. Its pass-through wrappers and the React-fiber owner lookup are recorded instrument differences. This owner lookup is build-sensitive and fails when the current controller cannot be established. No arbitrary transport-send interface is exposed. [Readiness adapter](../../../tools/qualification/phase4/readiness.mjs) · [Artifact provenance](../../../tools/qualification/phase4/provenance.mjs)

| Engine and profile              | Elapsed from T0 / T2 retrieval | Accepted/rejected brackets, max RTT and age | Valid samples / historical p95–p99–max | Peak native bytes (host / guest) | Max dispatch jitter |
| ------------------------------- | ------------------------------ | ------------------------------------------- | -------------------------------------- | -------------------------------- | ------------------- |
| Chromium 153.0.8010.12 unloaded | 65055.503 ms / 55.503 ms       | 18/0, 7.775 ms, 9030.333 ms                 | 60/60 / 0.505–2.142–2.142 ms           | 558/500                          | 0.000 ms            |
| Chromium 153.0.8010.12 loaded   | 65056.919 ms / 56.919 ms       | 18/0, 3.906 ms, 9017.519 ms                 | 60/60 / 0.484–0.816–0.816 ms           | 883/883                          | 6.031 ms            |
| Chrome 158.0.8127.88 unloaded   | 65054.668 ms / 54.668 ms       | 18/0, 3.320 ms, 9403.904 ms                 | 60/60 / 0.348–0.408–0.408 ms           | 557/500                          | 0.000 ms            |
| Chrome 158.0.8127.88 loaded     | 65057.576 ms / 57.576 ms       | 18/0, 3.361 ms, 9113.701 ms                 | 60/60 / 0.752–1.892–1.892 ms           | 883/883                          | 4.537 ms            |

| Loaded profile and row  | Scheduled / missed / attempted | Rejected | Handoff / valid / dispatch | Quota / aggregate / suppressed |
| ----------------------- | ------------------------------ | -------- | -------------------------- | ------------------------------ |
| Chromium host:CHAT      | 60 / 0 / 60                    | 0        | 60 / 60 / 60               | 0 / 0 / 0                      |
| Chromium guest:CHAT     | 60 / 0 / 60                    | 0        | 60 / 60 / 60               | 0 / 0 / 0                      |
| Chromium host:REACTION  | 60 / 0 / 60                    | 0        | 60 / 60 / 60               | 0 / 0 / 0                      |
| Chromium guest:REACTION | 60 / 0 / 60                    | 0        | 60 / 60 / 60               | 0 / 0 / 0                      |
| Chrome host:CHAT        | 60 / 0 / 60                    | 0        | 60 / 60 / 60               | 0 / 0 / 0                      |
| Chrome guest:CHAT       | 60 / 0 / 60                    | 0        | 60 / 60 / 60               | 0 / 0 / 0                      |
| Chrome host:REACTION    | 60 / 0 / 60                    | 0        | 60 / 60 / 60               | 0 / 0 / 0                      |
| Chrome guest:REACTION   | 60 / 0 / 60                    | 0        | 60 / 60 / 60               | 0 / 0 / 0                      |

Each profile used T1 at 60,000 ms and T2 at 65,000 ms relative to T0. Both videos stayed playing with the host at 1×, complete continuity, zero anomalies and successful observer and storage cleanup. Unloaded profiles scheduled zero social work. The native 32 KiB sentinel remains evidence only.

Chromium manifest SHA-256 `f13a050c3bf281d5d951191f473d953a889813c00453b99417c9147f88f75218`.

Chrome manifest SHA-256 `968ff7f9fd9f9eafa8ba4987612e5a11468c9b995efb0e38858923c888997abd`.

The unchanged historical scorer reports a duration failure for the private 60-second windows. This is expected. The physical qualification field remains GAP. The original Chromium and Chrome 240 and 239 handoffs are historical comparison.

## Local checkpoint evidence

Fresh execution passed workspace formatting, lint, type checks, build and distribution smoke, and standalone tests (356 protocol, 109 sync engine, 248 signaling, 671 web). Historical qualification tools passed 14/14. Instrumentation unit/VM passed 28/28 in each of three runs. Existing Chromium passed 97/97, one worker, zero retries or unexpected skips. The private measurement Chromium suite passed 8/8 in 47.3 s with one worker and zero retries, unexpected skips, failures or flakes. The 30 original P4A-F01, four loaded retry-equality, four fractional-clock, eight P4B-F01 and 17 P4C-F01 cases passed. Private ingress, v1/v2 cutover and rollback, and local CDP detachment and browser survival passed. Controlled warm-up cancellation wrote a sanitized aborted GAP manifest.

|   # | Readiness item                          | Status     | Evidence                                                                                                |
| --: | --------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------- |
|   1 | Approved Git baseline                   | PASS       | Fetched and live refs, exact committed baseline, intentional local inventory and recorded identity.     |
|   2 | Historical tooling and evidence         | PASS       | Protected files and original evidence retained. Historical qualification tools 14/14.                   |
|   3 | Current-candidate adapter               | PASS       | Two bundled/installed browser profiles, ordinary executed artifacts and current authenticated playback. |
|   4 | P4C-N01 compatibility                   | PASS       | Current status, strict v2 and explicit Ready and host Play. Independent acceptance pending.             |
|   5 | Exact schedule                          | PASS       | All 7,200 deterministic slots, four 1,800-slot rows and frozen offsets.                                 |
|   6 | Clock calibration                       | PASS       | Bracket width, headroom, overlap, freshness and drain coverage.                                         |
|   7 | Page-side safe interval                 | PASS       | Exact endpoints, stale generation, and expiry in a delayed private browser evaluation.                  |
|   8 | One unresolved evaluation per direction | PASS       | Deterministic and private browser evidence. Other role continued, current role did not queue.           |
|   9 | No retries or catch-up                  | PASS       | Expired slot stayed missed. Recovery does not replay work.                                              |
|  10 | Typed intent integration                | PASS       | Current production controller and real reliable ordered channel.                                        |
|  11 | Native handoff                          | PASS       | Actual handoffs, throwing native path and zero-handoff busy are distinct.                               |
|  12 | Valid receipt                           | PASS       | Current boundary and correlated outcome, including the actual private pressure cases.                   |
|  13 | Quota and aggregate dispositions        | PASS       | Two real directional quota cases, real aggregate refusal and separate transient suppression.            |
|  14 | Social-state dispatch                   | PASS       | Actual object mutation, repeated content, expiry and FIFO cases.                                        |
|  15 | Bounded correlation                     | PASS       | Four fixed rows and phase-fenced data. Duplicate and unknown events cannot inflate counts.              |
|  16 | Historical drift score                  | PASS       | Unchanged score and sample rules, including the 60-second historical duration failure.                  |
|  17 | Continuity validation                   | PASS       | Real intersample observations and deterministic coverage-loss checks.                                   |
|  18 | Fixed drain and seal                    | PASS       | Inclusive logical T2, immutable read, conservative calibration and hard retrieval deadline.             |
|  19 | PASS/FAIL/GAP                           | PASS       | Rejected or unknown evidence cannot be counted as accepted and measured failures retain precedence.     |
|  20 | Sanitized manifest                      | PASS       | Allowlist, exclusive write, private mode, no partial published file, and abort coverage.                |
|  21 | Production fixture isolation            | PASS       | Normal bundle bytes and no bridge before or after the private observer.                                 |
|  22 | Private rehearsal                       | PASS       | Both matched windows, controlled receiver/continuity/late timing cases and local CDP detach.            |
|  23 | Ingress readiness plan                  | PASS       | Reviewed §11 boundaries and private Unix/TLS fixture. Deployed ingress is unverified.                   |
|  24 | Future integrated software runbook      | PASS       | Exact candidate and later 4D.3 repeat counts preserved.                                                 |
|  25 | Future physical operator runbook        | PASS       | Frozen devices, counters, thresholds, route and cleanup. USB acquisition still later.                   |
|  26 | Accepted 4A–4C regression               | PASS       | 1,384 workspace, 14 tools, 97 Chromium and all focused acceptance regressions.                          |
|  27 | Fresh audits                            | PASS       | Zero production, high or critical findings. Only nine accepted moderate development entries.            |
|  28 | Exact candidate publication             | LOCAL PASS | Pre-publication evidence complete. Exact-commit and live Git checks form the external handoff.          |
|  29 | Preservation of later gates             | PASS       | Final integrated and all physical gates remain pending or unexecuted as applicable.                     |

## Later gates

Phase 4A–4C remain closed, with 42 of 47 mandatory requirements independently accepted. P4-QUAL-01 awaits final integrated qualification. P4-PHY-01 through P4-PHY-04 are unexecuted and GAP, and optional P4-PHY-05 is unexecuted. Trusted public ingress is **NOT PROVISIONED / NOT VERIFIED**. The isolated private TLS/Unix regression does not establish deployed source attribution or a provisioned edge. Phase 4D.2, 4D.3 and 4D.4 remain not started. Public forced-relay T3/T4 remain GAP / DEFERRED and Progressive Watch remains NOT TESTED. [Ingress readiness plan](../../PHASE4D_INGRESS_READINESS_PLAN.md) · [Frozen qualification gates](../../PHASE4_DESIGN.md#24-phase-4d-qualification-contract)
