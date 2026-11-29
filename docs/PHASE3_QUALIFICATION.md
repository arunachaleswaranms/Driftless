# Phase 3 Local Sync Qualification

3A, 3B, 3C — IMPLEMENTED / REVIEW PASS (user-approved independent reviews).
3D — QUALIFICATION PASS / INDEPENDENT FINAL REVIEW PASS.
Phase 3 — MERGED / CLOSED / PASS.
Phase 3 exit gate — PASSED at `dc439766ebaa8aa2cf337ffea1fc51e2a1209cce`.
Phase 3 software qualification — PASS. Phase 3 physical/network qualification — PASS.
[PR #5](https://github.com/arunachaleswaranms/Driftless/pull/5) merged into `main` on
2026-11-29 at 16:11:26 UTC, at `7bbcb9e62f368cf8b162430fe096679b60450c51`.
The merge tree matches the approved Phase 3 head
`fd521b7428aaf271eb33cb875c12af37779ea20f`. Physical qualification applies to
application candidate `dc439766ebaa8aa2cf337ffea1fc51e2a1209cce`.
Seven Markdown files and one evidence JSON changed between that candidate and the merge.
Phase 2 direct-path physical gate — PASSED. Public relay T3/T4 remain GAP / DEFERRED.

## Independent final review approval

The user confirmed **PASS — PHASE 3 PHYSICAL QUALIFICATION APPROVED** for
evidence commit `96af2f651e923f359ac7c38b236a590f74bb2ba2`. The independent
review examined committed source history, the frozen thresholds, the qualification
documents and the sanitized machine-readable evidence. The physical findings
remain tied to application revision `dc439766ebaa8aa2cf337ffea1fc51e2a1209cce`.
This review approved opening the milestone PR, which subsequently merged as recorded above.

The reviewed [recovery hardening](#post-qualification-recovery-hardening-implementation)
adds a five-second grace for transient WebRTC disconnects and immediate handling
of terminal failures. Mutual authenticated `RTC_ESTABLISHED` reports reset the
consecutive unestablished-negotiation budget, with idempotent acknowledgements and
a bounded negotiation-ID history. Signaling uses a five-second WebSocket heartbeat
and an extended finite mobile resume schedule with the existing authentication and
live-socket takeover protection. A signaling-only reconnect preserves healthy
Local Sync. Peer replacement requires fresh Ready and a fresh baseline, with
fixed-token diagnostics for recovery.

The accepted result is the [2026-11-29 USB cellular requalification](#final-usb-cellular-requalification--2026-11-29). The October findings below describe their original candidates and test conditions.

## Historical qualification setup

The initial qualification started from a clean local and origin revision
`03a19b0e22a13a37f6c4dba20aa7ba187ca134a0` (`feat: add heartbeat and drift correction`).

The historical qualification candidate was `778de3a839d468527ad4789ebdc24fda42b06453`
(`test: prepare Local Sync qualification`).
Thresholds and tooling were committed/pushed before gate measurement. No production,
test or tooling source changed during collection. The commit
containing the thresholds and tools is the code candidate; a later documentation-only
commit records its SHA and results, and is not the tested application revision.
Any product fix requires a new committed SHA, full regression and requalification
of the affected matrix. Milestone PR approval follows the independent final review.

## Final USB cellular requalification — 2026-11-29

Frozen candidate `dc439766ebaa8aa2cf337ffea1fc51e2a1209cce` is the reviewed
dependency-cleanup commit with recovery-hardening parent
`49bf5542c094d69261a03d830f30423d1f225399`. Local and origin matched.
The detached candidate was clean before and after execution.

**PHYSICAL REAL-DEVICE EVIDENCE / REAL CROSS-NETWORK EVIDENCE.** MacBook Pro
Mac17,2 with macOS 27.2 and installed Chrome 158.0.8127.88 used Wi-Fi.
OnePlus Nord 5 CPH2707 with Android 16 / SDK 36 and installed Chrome 158.0.8127.92
used validated cellular with Wi-Fi, hotspot, tethering and wireless debugging off.
ADB and Android Chrome CDP used USB. Both browsers displayed the exact build.
The temporary development qualification deployment used HTTPS/WSS, production-mode
signaling with a 5 s heartbeat, one exact allowed origin, loopback service and
runtime STUN. TURN was unconfigured.
The local copies were 11,976,311 bytes, SHA-256
`9947f859790ba110f37f0a02909d0fadaa99885fcda6bfa36c1f0a3c72853a67`, 2100 s,
H.264 High/AVC 320×180 at 30 fps, yuv420p, and AAC-LC stereo at 48 kHz. See the
[sanitized evidence and raw hashes](evidence/phase3/2026-11-29-final-usb-cellular-summary.json).

An initial Android CDP file-selection attempt produced one media error. The native
picker provided a renamed copy with matching full-file identity, size and metadata.
The qualifying playback window recorded zero additional media errors.

| Criterion | State | Observation |
| --- | --- | --- |
| Q4 | PASS | The Android-selected local fixture played. Copies on the two devices were independently SHA-256 verified. |
| Q5 | PASS | Two-device functionality reconfirmed over Wi-Fi/cellular. The dated same-LAN smoke is recorded below. |
| Q6 | PASS | Authenticated room membership and an open data channel on both real devices. |
| Q7 | PASS | DIRECT / DIRECT, UDP / UDP. |
| Q8 | PASS | Paused revision-1 baseline in 720.236 ms, 0.000 ms drift. |
| Q9 | PASS | Play 259.990 ms, Pause 81.055 ms, paused Seek 58.543 ms, playing Seek 74.835 ms. |
| Q10 | PASS | Drift and steady-state checks are recorded below. |
| Q11 | PASS | −350 ms converged in 10.846 s and stayed within 150 ms from 11.013 s. Guest reached 1.05× and returned to 1× by 13.038 s. |
| Q12 | PASS | +350 ms converged in 0.287 s and stayed within 150 ms. Guest stayed at 1×. |
| Q13 | PASS | Both offsets produced a local hard seek. −1.5 s reached 250 ms in 0.652 s and remained within it from 2.319 s. +1.5 s reached 250 ms in 0.828 s and remained within it from 2.181 s. Both first reached the threshold at 1×. The guest made subsequent fine-rate adjustments and settled at 1×. |
| Q14 | PASS | +500 ms converged to within 150 ms in 0.190 s. Both players stayed paused. |
| Q15 | PASS | The physical sampler and read-only connection observations are recorded below. |
| Q16 | PASS | Independent object-URL playback with transfer, peer protocol, request and storage counters in the summary. |
| Q17 | PASS | The same authenticated membership recovered a usable fresh peer 2.944 s after validated cellular restoration. Both pages kept the same navigation. |
| Q18 | PASS | Both participants explicitly re-readied and stayed paused until host Play. The first heartbeat was PAUSE revision 1, SYNC sequence 1, with null offset and RTT. Post-recovery playback aligned within about 295 ms of Play. |
| Q19 | NOT APPLICABLE | Optional signaling-only physical scenario outside this execution. |
| Q20 | PASS | On both devices, checked application storage, URL query and hash, and browser error counters. |

Both players played continuously for 1,800.014 s. The sampler recorded 1,800
valid observations, zero rejections, zero exclusions and one missing slot against
its 1,801-slot denominator (99.944475% coverage). Absolute p50/p95/p99/max drift was
43.640 / 47.646 / 48.963 / 53.532 ms. Counts above 250/500/750 ms were 0/0/0.
The maximum consecutive count above 500 ms was zero. Both peers reported zero
transient disconnect recoveries, lost sessions and fresh peer replacements.
Ready stayed active, and there were zero rate-limit events.

The host stayed at 1× during the sampled playback runs. The guest sent
0 authoritative playback commands.
Q16 and Q20 observations cover independent object-URL playback, peer message
counters, upload and cross-origin request counts, and both browsers' final storage
and error state. Seven guest browser log errors occurred during the induced
outage. Page exceptions, unhandled rejections and CSP/mixed-content errors were zero.

Both peers reported `disconnect_timeout` on the old DIRECT path 12.339 s after
the first observed drop in validated cellular. Both players paused at 1×,
Ready reset and the old heartbeat stopped. The recovery clock started at the
first observed validated cellular route, corroborated by Android Chrome's HTTPS
health check. Authenticated resume took 1.624 s and a fresh open channel with
matching media took 2.944 s. The service recorded zero early resume refusals and
one `INVALID_STATE` negotiation request before establishment. Both peers
reported Recovery Available and negotiation 1 of 4 after the channel opened.
Phase 2 G1–G5 passed on the tested direct path. Public TURN T3/T4 remain GAP / DEFERRED.

The frozen software baseline passed 315 protocol, 109 sync-engine, 222 signaling
and 500 web tests (1,146 workspace), plus 14 qualification-tool tests. These include
the disconnect grace, 20 controller and 100 store recoveries, the consecutive
negotiation bound, mutual establishment, ACK resend, the simulated 11.75 s
stale-socket recovery and live-socket protection. The post-physical regression
passed 1,146 workspace tests and 14 qualification-tool tests. Chromium
153.0.8010.12 passed all 76 tests with one worker, zero failures, zero skips and
zero retries. Both registry audits reported 9 moderate development findings
through minimatch and zero high or critical findings. Both production-only
audits reported zero vulnerabilities.

At the evidence handoff, independent final review was pending. Phase 3 software qualification — **PASS**.
Phase 3 physical/network qualification — **PASS**.
Phase 3 exit gate — **PASSED at `dc439766ebaa8aa2cf337ffea1fc51e2a1209cce`**.

## Post-qualification recovery-hardening implementation

Starting commit `e6fe18a2f9f3bce06c68f605fa984d340e7dc08c`. The USB cellular evidence
below exposed recovery defects, not a synchronization defect: the 30-minute window
measured 1800/1800 valid samples (p95 53.252 ms, p99 54.168 ms, max 57.569 ms), but
three spontaneous DIRECT transport failures each consumed one of the then four
lifetime negotiations, so the intentional cellular interruption had no recovery
left; and after validated restoration the phone's authenticated resume was refused
while the service still held its dead socket (detection up to two 15 s pings) until
the browser's 15.75 s retry schedule ran out. The evidence proves the DIRECT IPv6
path failed spontaneously; it does not show why, and nothing here claims a cause.

This commit implements fixes; it is not qualification evidence:

| Finding | Fix |
| --- | --- |
| Q10/Q15: unexpected fresh-peer recovery inside the long run | A `disconnected` peer connection gets a 5 s grace and continues in place if it returns; only a persistent disconnect, `failed`, `closed` or a channel close/error replaces the session. |
| Q13: large-ahead correction interrupted by a spontaneous peer failure | Same grace; and recovery no longer exhausts a lifetime budget. |
| Q17: membership not recovered after validated network restoration | Budget of 4 negotiations in a row without mutual establishment, reset by both participants' `RTC_ESTABLISHED`; 5 s default signaling ping (stale socket unbound within 10 s); 19-attempt, 59.75 s resume schedule treating `SESSION_UNAVAILABLE` as retryable; no live-socket takeover. |

Deterministic software evidence: a guest whose network returns at once against a
worst-phase stale binding is refused at 0, 0.25, 0.75, 1.75, 3.75 and 7.75 s, resumes
at 11.75 s, and has a fresh authenticated peer session at 11.75 s in the simulation
(fake transport, zero round-trip), inside a 25 s software target and the unchanged 30 s
gate. 20 controller and 100 store established-recovery cycles stay bounded; the fifth
consecutive unestablished negotiation is refused. Browser: Local Sync through six
established fresh-peer recoveries with explicit re-Ready and a fresh baseline each time.

Thresholds are unchanged. **Q10, Q13, Q15 and Q17 remain FAIL and Q18 remains GAP**
until a NEW frozen candidate is physically requalified; unit, controller, integration
and same-host browser tests do not convert any physical result.

## Pre-qualification dependency cleanup

Starting commit `49bf5542c094d69261a03d830f30423d1f225399` (`fix: harden peer and
signaling recovery`, independent review PASS). This is a development-dependency cleanup
before a new candidate is frozen; it is not that candidate and records no new
`QUALIFICATION_SHA`. No application, protocol, signaling, Local Sync or tooling source
changed.

Audit before (fresh `npm ci`): `npm audit` **16** (critical 0, high 3, moderate 13,
low 0); `npm audit --omit=dev` **0**. Every advisory was development/tooling only.

| Package | Before | After | Kind | Advisories addressed |
| --- | --- | --- | --- | --- |
| `vite` | 8.3.1 | 8.3.3 | direct dev (`apps/web` `^8.3.1` → `^8.3.3`) | GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw, GHSA-587h-7wmj-h5pm, GHSA-9jrq-w75r-8gcw, GHSA-rq7h-c2jc-7f22, GHSA-vfpm-58rq-9qcg (high) |
| `vitest` | 5.0.2 | 5.0.3 | direct dev (four workspaces `^5.0.2` → `^5.0.3`) | via `@vitest/mocker` (moderate) |
| `@vitest/mocker` | 5.0.2 | 5.0.3 | transitive, exact pin of vitest | GHSA-qxg6-89mg-rqv8, GHSA-xp26-3454-mjgp (moderate) |
| `@vitest/spy` | 5.0.2 | 5.0.3 | transitive, exact pin of `@vitest/mocker` | none; moves with it |
| `why-is-node-running` | 3.2.2 | 3.2.1 | transitive, exact pin of vitest 5.0.3 | none; required by vitest |
| `undici` | 8.11.2 | 8.12.3 | transitive (jsdom `^8.10.2`), lockfile only | eight undici advisories, GHSA-4qv8-2p9j-2685 et al. (high) |
| `zod` | 4.6.5 | 4.6.7 | transitive (eslint-plugin-react-hooks `^3.25.0 \|\| ^4.0.0`), lockfile only | GHSA-mrhx-c7xc-m3w5 (high) |

vite and vitest moved to the smallest patched release in their existing minor line.
The latest in-range patches (vite 8.3.5, vitest 5.0.5) were evaluated and rejected:
they cascaded through rolldown and its 16 platform bindings, postcss, chai and an
`obug` major. undici and zod are dependency-free leaves updated in range with
`npm update <pkg> --package-lock-only --ignore-scripts`. An incidental magic-string
re-resolution, tied to no advisory, was restored to the previously locked 1.4.2. npm
accepts the resulting lockfile without rewriting it. No override, force fix,
script-policy change, new production dependency or unrelated upgrade was made.

Audit after: `npm audit` **11** (critical 0, high 0, moderate 11, low 0);
`npm audit --omit=dev` **0**. All eleven entries are one advisory, minimatch
GHSA-g3hv-75wg-m249 (`<11.0.1`), reached through ESLint (`@eslint/config-array`
`^10.2.4`) and typescript-eslint (`@typescript-eslint/typescript-estree` `^10.2.2`).
The fix exists only in minimatch 11, a new major that no published ESLint 10 or
typescript-eslint 8 release accepts, so it would need an override that breaks those
packages' declared ranges or a lint-toolchain migration. It remains
**development-only debt**: the linter runs only on repository sources.

Regression from a fresh `npm ci`: `npm run check` PASS. Protocol 315, sync-engine 109,
signaling 222 and web 500 Vitest tests (**1146**), plus **14** tool tests, with 0
failures and 0 skips; the counts are unchanged. The named recovery regressions all pass
again: transient and persistent disconnect, 20-cycle controller, 100-cycle store,
consecutive bound, one- and two-sided `RTC_ESTABLISHED`, resend after a lost ACK,
stale-socket resume at 11.75 s, and no live takeover. Playwright 1.63.0, workers 1,
retries 0: focused recovery-hardening spec **10/10** in ten separate invocations;
full Chromium 153.0.8010.12 **76/76** ×3 consecutive; Chromium plus installed Chrome
156.0.8078.76 **152/152**. There were no failed, flaky or skipped browser runs.

Physical results are unchanged: **Q10, Q13, Q15 and Q17 remain FAIL and Q18 remains
GAP**. Phase 2 G1–G4 PASS, G5 FAIL. The historical `QUALIFICATION_SHA`
`778de3a839d468527ad4789ebdc24fda42b06453` is not modified. After independent review of
this cleanup, a new candidate is frozen and physically requalified.

## Physical USB cellular attempt — 2026-10-31

Candidate remains `778de3a839d468527ad4789ebdc24fda42b06453`; no source, tooling,
dependency, lockfile or threshold changed. Branch and origin were clean at
`ec240e2f6d244b7bc244fd6de155eea39e921ced`. The stale `/private/tmp` worktree had lost
its checkout; it was moved aside, pruned and recreated at the exact candidate. Earlier
summaries are preserved. See the [sanitized USB cellular summary](evidence/phase3/2026-10-31-usb-cellular-summary.json)
for exact values and raw-artifact hashes.

**PHYSICAL REAL-DEVICE EVIDENCE; REAL CROSS-NETWORK EVIDENCE.** MacBook Pro / Mac17,2,
macOS 26.6.2 (25G83), installed Chrome 156.0.8078.76 (dedicated profile), default route
Wi-Fi. OnePlus Nord 5 / CPH2707, Android 16 / SDK 36, active Chrome 156.0.8078.49.
Instrumentation was **USB ADB (`adb -d`) and USB Chrome CDP**; wireless debugging was
off. The default `chrome_devtools_remote` socket belonged to another installed
Chromium browser, so forwarding used the Chrome package's socket, verified by
`Android-Package`. Android Wi-Fi was disabled over USB; the validated default network
was CELLULAR; no tether upstream, tethered interface or soft AP. USB CDP survived
Wi-Fi OFF. Per-minute checks throughout the long run stayed Wi-Fi OFF / CELLULAR /
Chrome foreground / ADB device. Maximum 30-minute evaluation RTT: guest 23.1 ms,
host 15.6 ms (wireless 2026-10-11: 657.6 ms).

The fixture again matched 11,976,311 bytes, SHA-256
`9947f859790ba110f37f0a02909d0fadaa99885fcda6bfa36c1f0a3c72853a67`, 2100 s,
H.264 High / yuv420p / 320×180 / 30fps, AAC-LC / 48kHz / stereo (`ffprobe`). The phone
copy from 2026-10-11 was re-verified byte-identical over `adb -d` and not re-pushed.
The Android photo picker supplied a renamed media-store copy; size, duration and
dimensions matched and Driftless reported **Media matches**. Exact-revision build;
both pages showed the full candidate SHA. Development qualification deployment, not
production hosting: account-free quick tunnel, loopback preview with the deployment
headers, production signaling on loopback with exact origin and runtime STUN, no TURN.
Both pages: secure context, `{"status":"ok"}`, WSS, zero CSP violations and zero
cross-origin or plain-HTTP resources.

Setup failures retained: the first cellular room was abandoned before media because
phone Chrome was backgrounded and the guest left; one non-fixture personal video was
picked outside any room and cleared (nothing transmitted or recorded); the quick
tunnel returned intermittent 530s in its first minutes; one perturbation pass aborted
before injection because the runner's stability precondition (≤50 ms) was stricter
than this pair's steady state. The gate was set to ≤100 ms and rerun.

A fresh room then connected **Mac Wi-Fi ↔ Android cellular**, authenticated, data
channel open on both, **DIRECT / DIRECT** (UDP, nominated, global IPv6 on both ends,
no relay). Ready on both gave a paused baseline at **0 ms** difference 233 ms after
the second Ready: exactly one host PAUSE and heartbeat revision 1 / paused, observed
through the external probe.

| Host command (conservative click → first applied sample) | Result |
| --- | --- |
| Play / second Play | guest playing at 166.5 / 404.5 ms |
| Pause | both paused, 0.4 ms apart, 97.4 ms |
| Seek while paused (10:00) | both paused at 600.000 s, 127.9 ms |
| Seek while playing (0:01) | aligned within 3.2 ms, 93.4 ms |

144/144 control samples valid; host 1× throughout; guest authority sends 0.

| 1800-second cellular sampler | Observed |
| --- | --- |
| Frozen sampler summary | PASS (duration, coverage, percentiles, consecutive) |
| Valid / rejected / missing | 1800 / 0 / 0; coverage 100% |
| Absolute drift p50 / p95 / p99 / max | 49.858 / 53.252 / 54.168 / 57.569 ms |
| Samples >250 / >500 / >750; max consecutive >500 | 0 / 0 / 0; 0 |
| Host 1× / media-error samples | true / 0 |
| Continuously playing | **false** — both paused from second 1623 (177 samples) |

**Q10/Q15 FAIL.** About 1623 s into the window (about 30 minutes after negotiation)
the DIRECT transport failed spontaneously while signaling and validated cellular
stayed up. The host recovered a fresh peer, Ready reset as designed and both players
stayed paused. That is an unexpected peer recovery and Ready cycle inside the
eligible steady state. The drift statistics are retained unchanged; no threshold
changed, no sample was reclassified and the run was not repeated. Two more spontaneous
direct-path failures followed, at about 2459 s and 2476 s after negotiation. Each
recovered a fresh channel (12.0, 0.6 and 8.5 s). After each, media identity matched,
Ready reset, both paused with guest 1×, nothing auto-resumed, and explicit Ready
produced heartbeat sequence 1 / revision 1 / paused with a null initial clock estimate.
The cause was not identified from available evidence.

| Guest DevTools perturbation (not an application SEEK) | Result |
| --- | --- |
| −350 ms (Q11) | first ≤150 ms 9.30 s, last >150 ms 9.41 s; 1.05×; 1× at 12.06 s — PASS |
| +350 ms (Q12) | ≤150 ms at 0.27 s, sustained; guest stayed 1× (seek stall absorbed the offset; 0.95× not exercised) — PASS |
| −1.5 s (Q13) | ≤250 ms at 0.38 s, last >250 ms 1.82 s; one local hard-correction seek; playing; 1× at 5.88 s — PASS |
| +1.5 s (Q13) | no correction before a concurrent spontaneous peer failure at about 4.7 s — FAIL |
| +500 ms paused (Q14) | 0.4 ms at 0.26 s; both remained paused — PASS |

Host 1×, zero host seek events and unchanged host revision through every perturbation;
guest authority sends 0. End-of-session (Q16/Q20, cellular): both selected local files,
matching bytes, zero binary sends, signaling playback, private-metadata or invalid-control
counts; maximum control 566 / 506 B; zero upload-like or cross-origin requests; local
`blob:` playback. Application storage (localStorage, sessionStorage, IndexedDB, Cache
Storage, OPFS) was empty on both, with no URL query/hash and zero media/page errors,
unhandled rejections or CSP violations, both before and after the interruption test.

**Q17 FAIL.** With Wi-Fi OFF and USB connected, `svc data disable` removed the validated
default network in 376 ms. Both pages detected the old peer lost 6.4 s later: sync
deactivated, both paused, guest 1×, old heartbeat stopped, Ready reset, no reload.
Data was re-enabled 2.1 s after detection; **CONNECTIVITY_RESTORED** (validated
CELLULAR) followed 1.84 s after the enable command. No fresh usable peer appeared
within 180 s. The host showed the guest peer could not be recovered, consistent with
the four-negotiation membership bound already being used. The guest's resume attempts
after restoration were refused while the service still held the dead socket (the
known Phase 2C limitation, now observed on a real mobile network). Its resume schedule
ended the membership before the service's liveness timeout. **Q18 GAP**: no
post-interruption recovery to start a fresh cycle.

| Criterion | 2026-10-31 state |
| --- | --- |
| Q4 / Q5 | PASS (retained; fixture also played on the phone over cellular) |
| Q6 / Q7 / Q8 / Q9 | PASS / PASS (DIRECT/DIRECT) / PASS / PASS |
| Q10 | FAIL — unexpected peer recovery and Ready cycle in steady state |
| Q11 / Q12 | PASS / PASS |
| Q13 | FAIL — +1.5 s uncorrected within 3 s (−1.5 s PASS) |
| Q14 | PASS |
| Q15 | FAIL — 1800 s window measured but not continuously playing |
| Q16 | PASS |
| Q17 | FAIL — no fresh usable peer after restored cellular |
| Q18 | GAP — unreachable after Q17; spontaneous-recovery fresh cycles correct |
| Q19 | NOT APPLICABLE — optional; one incidental signaling-only resume kept the peer |
| Q20 | PASS |

Findings for future product work (no source changed here): F1, spontaneous DIRECT
Wi-Fi/cellular path loss; F2, negotiation-budget exhaustion by spontaneous recovery;
F3, stale-socket resume refusal stranding the guest after genuine loss.

Final exact-candidate regression: check PASS — protocol 305, sync-engine 109,
signaling 206, web 479 (**1099**) plus **14** tool tests; serial Chromium **76/76**,
zero failures/skips/retries. `npm audit --omit=dev`: **0 vulnerabilities**.
`npm audit`: **16** (13 moderate, 3 high), all dev/tooling (Vite dev server, Vitest
mocker, ESLint/minimatch, jsdom/undici, eslint-plugin-react-hooks/zod). These advisories
were published after the candidate freeze; the lockfile is unchanged. The user chose to
proceed at the frozen candidate and record this as dependency debt.

Phase 2: **G1–G4 PASS** (cross-network reachability, join, channel, DIRECT paths);
**G5 FAIL** (no recovery after genuine cellular interruption). T1/T2 PASS — software;
**T3/T4 GAP / DEFERRED**. Compatibility is unchanged.

```text
Phase 3A — IMPLEMENTED / REVIEW PASS
Phase 3B — IMPLEMENTED / REVIEW PASS
Phase 3C — IMPLEMENTED / REVIEW PASS
Phase 3D — QUALIFICATION NOT CLOSED

Phase 3 software qualification — PASS
Phase 3 physical/network qualification — NOT CLOSED
Phase 3 exit gate — NOT PASSED
```

Next: product work on F1–F3 in a new reviewed candidate (and dependency updates for
the dev advisories), then requalify the full cellular matrix on that candidate.
No milestone PR or merge.

## Physical same-LAN media attempt — 2026-10-11

Candidate remains `778de3a839d468527ad4789ebdc24fda42b06453`; no source,
qualification tooling, dependency or acceptance threshold changed. Starting branch
and origin were clean at `ba89e009032cc265bf40fd7f1114cb97a91b4332`, the earlier
documentation-only USB GAP commit after `160b53d`. The clean detached candidate
worktree was reused. Both 2026-10-08 summaries remain historical and unchanged.
See the [sanitized physical summary](evidence/phase3/2026-10-11-physical-summary.json)
for raw-artifact hashes and detailed observations.

The user requested wireless debugging and confirmed that only wireless debugging
was available. USB remained unavailable (`adb -d get-state`: exit 1,
`error: no devices found`). Wireless Android Chrome CDP and the unchanged external
probe supported the feasible same-LAN tests. This overrides the instrumentation
preference for this attempt; it does not waive cellular/Wi-Fi-OFF acceptance.
MacBook Pro / Mac17,2, macOS 26.6.2 (25G83), installed Chrome 154.0.8037.98;
physical OnePlus CPH2707, Android 16 / SDK 36, active Chrome 154.0.8037.126.
Both default Internet transports were Wi-Fi. No cellular, non-tethered or USB
instrumentation claim is made.

Both physical browsers loaded public HTTPS, secure context, exact candidate Build,
minimal `{"status":"ok"}` health, authenticated WSS and a bidirectional peer channel.
Selected paths were **DIRECT / DIRECT on the same LAN**. The development qualification
deployment used loopback signaling, exact-origin validation and runtime STUN, with
no public TURN. An initial preview hostname rejection was corrected in external
configuration; candidate source/tooling remained unchanged.

The independently inspected fixture was 11,976,311 bytes, 2100 s, H.264 High / AVC /
yuv420p / 320×180 / 30fps and AAC-LC / 48kHz / stereo, SHA-256
`9947f859790ba110f37f0a02909d0fadaa99885fcda6bfa36c1f0a3c72853a67`.
It was provisioned outside Driftless through wireless ADB; phone bytes matched.
After media indexing, the native chooser showed the blue 35:00 fixture. Initial
remote Done taps and an Android-local-path CDP selection did not complete valid
preparation; these setup failures are retained. Human Done and Ready actions then
completed selection and readiness. Both physical players prepared matching local
media and played without media errors.

**Q4 PASS; Q5 functional same-LAN smoke PASS.** Both explicitly Ready, paused
baseline at 0 ms difference, host Play/Pause/Seek while paused and playing, active
heartbeat and ten minutes of continuously playing media were observed. The baseline
revision-1 wire message was not directly captured. Supplemental conservative bounds
from before the host UI click to the first valid applied-state sample were Pause
102.4 ms, paused Seek 215.1 ms, Play 97.3 ms and playing Seek 96.0 ms. Guest authority
sends remained zero; host rate stayed 1.0. These are same-LAN observations only;
host isolation under guest perturbations remains untested.

| Ten-minute same-LAN sampler | Observed |
| --- | --- |
| Measured duration | 600 s (completed 600.014 s) |
| Valid / rejected | 519 / 81 |
| Coverage | 86.5% |
| Absolute drift p50 / p95 / p99 / maximum | 34.641 / 42.015 / 44.253 / 60.322 ms |
| Samples >250 / >500 / >750 ms | 0 / 0 / 0 |
| Maximum consecutive valid samples >500 ms | 0 |
| Both playing / host rate 1 / media-error samples | true / true / 0 |

**The frozen sampler summary is FAIL:** duration is below 1800 s and coverage below
95%. All 81 rejected samples exceeded the evaluation-RTT bound; five also exceeded
observation separation. Maximum guest evaluation RTT was 657.612 ms. This failed
quantitative result is retained, without rerunning for a lucky PASS or changing
thresholds. Functional smoke does not close Q10/Q15 or the mandatory cellular run.

During the physical same-LAN media session, both probes recorded zero binary sends,
invalid controls, private-metadata leakage, signaling playback, unhandled rejections
and media errors. Controls incurred zero non-GET requests; local media used one active
object URL per page. Final inspection found empty application localStorage,
sessionStorage, IndexedDB, Cache Storage and OPFS, and no URL query/hash. Both
players ended paused with unchanged Ready/channel counters. These actual observations
support same-LAN privacy/no-transfer evidence; Q16/Q20 remain GAP for the required
cellular session. No cellular interruption or fresh-cycle recovery was attempted.

| Criterion | Current state | Remaining boundary |
| --- | --- | --- |
| Q4 | PASS | Exact local bytes selected/prepared and played on the physical phone |
| Q5 | PASS | Functional same-LAN media/control/heartbeat smoke; sampler FAIL retained |
| Q6 | GAP | Cellular / Wi-Fi OFF / non-tethered topology not established |
| Q7 | GAP | Cross-network selected paths not observed |
| Q8 | GAP | Fresh cellular baseline/revision-1 observation absent |
| Q9 | GAP | Cellular authority/host-isolation exercise absent |
| Q10 | GAP | No mandatory cellular drift distribution; same-LAN duration/coverage FAIL |
| Q11 | GAP | No moderate-behind recovery measurement |
| Q12 | GAP | No moderate-ahead recovery measurement |
| Q13 | GAP | No large-drift recovery measurement |
| Q14 | GAP | No paused-drift recovery measurement |
| Q15 | GAP | No 1800-second physical cross-network run |
| Q16 | GAP | Required cellular media-session no-transfer check absent |
| Q17 | GAP | No genuine cellular interruption/restoration timing |
| Q18 | GAP | No fresh Ready/baseline/timing cycle or post-recovery sample |
| Q19 | NOT APPLICABLE | Optional signaling-only scenario not exercised |
| Q20 | GAP | Required cellular end-of-session privacy checks absent |

Post-physical exact-candidate regression: **1099 workspace tests + 14 qualification-tool
tests, Chromium 76/76**, zero failures/skips/browser retries. Both audits reported
**0 vulnerabilities**. Earlier sandbox loopback EPERM failures are retained as
resolved environmental failures. No candidate replacement or implementation change.

Phase 2: **G1/G3 PASS** for physical public reachability and authenticated same-LAN
channel; **G2/G4/G5 GAP** for different-network join/path and genuine recovery.
T1/T2 remain software PASS; **T3/T4 GAP / DEFERRED**. All seven deferred physical
debts remain OPEN; this one synthetic Local Sync fixture does not qualify the wider
Android media corpus/lifecycle/resources, transfer, OPFS, MSE or Progressive Watch.
Compatibility is unchanged. Phase 3 software qualification **PASS**;
physical/network **NOT CLOSED**; Phase 3D **QUALIFICATION NOT CLOSED**;
exit gate **NOT PASSED**.

Next: establish objective instrumentation that survives Android Wi-Fi OFF, then
create a fresh Mac Wi-Fi / Android cellular, non-tethered room and execute the frozen
baseline/authority, 1800-second run, perturbations, genuine cellular interruption and
fresh recovery, no-transfer and privacy checks. Wireless Wi-Fi debugging cannot
supply that measurement path. No milestone PR or merge.

## Historical USB physical qualification prerequisite attempt — 2026-10-08

This later attempt started from clean, synchronized documentation branch HEAD
`160b53df1d620e17e8f810185bb820b2f763593a`. A new clean detached worktree retained
the frozen candidate `778de3a839d468527ad4789ebdc24fda42b06453`; no source, tooling,
lockfile or threshold changed. The earlier [software/GAP summary](evidence/phase3/2026-10-08-summary.json)
is preserved. The new [prerequisite-attempt summary](evidence/phase3/2026-10-08-physical-summary.json)
records safe observations and hashes of raw artifacts kept outside Git.

**USB prerequisite — GAP; physical playback/network testing did not execute.**
After `adb kill-server` / `adb start-server`, `adb devices -l` initially listed
zero devices. Repeated `adb -d get-state` returned exit 1, `error: no devices found`.
At final inspection a wireless `CPH2707` entry was present, but `adb -d` still failed.
Wireless ADB was not used for qualification. USB cable/debugging/RSA authorization,
disabling Wireless debugging and opening phone Chrome were requested; authorized
USB transport was not established. No phone OS/browser inventory through `adb -d`,
USB Chrome CDP, phone fixture provisioning/hash verification or phone playback was
possible. This is an instrumentation/setup GAP, not an observed product FAIL.

Live Mac inventory: MacBook Pro / Mac17,2, macOS 26.6.2 (25G83), installed Chrome
154.0.8037.98; the default route was confirmed Wi-Fi. A dedicated installed-Chrome
profile exposed a usable desktop CDP endpoint. The existing fixture independently
matched **11,976,311 bytes**, SHA-256
`9947f859790ba110f37f0a02909d0fadaa99885fcda6bfa36c1f0a3c72853a67`.
Independent `ffprobe` confirmed **2100 s**, H.264 High/AVC/yuv420p/320×180/30fps
and AAC-LC/48kHz/stereo. Identical phone bytes remain unverified.

The software baseline reproduced: `npm ci`, root check, explicit qualification-tool
tests and exact-revision build PASS. Final verification: protocol **305**, sync-engine
**109**, signaling **206**, web **479** (**1099 workspace tests**), qualification tools
**14**, Chromium **76/76**, zero failures/skips and zero browser retries. Both complete
and production-only audits reported **0 vulnerabilities**. These are software results;
no new desktop soak or physical sample was collected in this attempt.

Public deployment and dual-device smoke were not executed because the phone USB
prerequisite remained unavailable. No cellular/Wi-Fi OFF/non-tethered topology,
physical peer, selected path, baseline/authority, long run, perturbation, genuine
cellular interruption/recovery or physical no-transfer/privacy inspection was observed.
Every mandatory criterion **Q4–Q18/Q20 remains GAP**; optional **Q19 remains
NOT APPLICABLE**. No statistics, recovery times or phone-session internals are inferred.
Phase 2 **G1–G5 remain GAP**, **T1/T2 PASS — software only**, **T3/T4 GAP / DEFERRED**;
`DEFERRED-PHYSICAL-001` through `007` remain OPEN. Compatibility is unchanged.

```text
Phase 3A — IMPLEMENTED / REVIEW PASS
Phase 3B — IMPLEMENTED / REVIEW PASS
Phase 3C — IMPLEMENTED / REVIEW PASS
Phase 3D — QUALIFICATION NOT CLOSED

Phase 3 software qualification — PASS
Phase 3 physical/network qualification — NOT CLOSED
Phase 3 exit gate — NOT PASSED
```

Next required physical action: establish authorized USB `adb -d` and phone Chrome
CDP, then execute the existing exact-candidate physical procedure: same-LAN smoke,
confirmed cellular/Wi-Fi OFF/no tethering, fresh cross-network room, 30-minute run,
authority/corrections, actual cellular disable/restore/fresh Ready cycle and
no-transfer/privacy checks. No milestone PR or merge.

## Phase 3 Local Sync acceptance thresholds

Frozen in the pre-qualification candidate **before qualification measurement**.
These product qualification thresholds are distinct from implementation correction
thresholds. Do not change them to convert a failure to PASS. A justified change
requires a new commit and complete requalification.

| Criterion | Fixed requirement |
| --- | --- |
| Steady playing | At least 30 continuous real minutes; approximately one sample/second |
| Valid measurement coverage | At least 95% of scheduled eligible slots |
| Absolute drift | p95 ≤250 ms; p99 ≤500 ms; maximum ≤750 ms |
| Consecutive drift | At most two consecutive valid steady-state samples >500 ms |
| Warm-up exclusions | 10 s after initial PLAY, host SEEK, fresh recovery/new Ready baseline |
| Drift injection exclusion | From injection only until its fixed recovery deadline; record explicitly |
| Pause / paused Seek | Both paused and difference ≤250 ms within 2 s |
| Paused guest perturbation | Approximately 500 ms; ≤150 ms within 2 s, still paused |
| Moderate guest perturbation | Separately −350 ms and +350 ms; ≤150 ms within 12 s; rate back to 1× within 15 s after convergence |
| Moderate correction | Only guest 1.05× / 0.95×; no guest authority; no Ready withdrawal |
| Large guest perturbation | Separately ±1.5 s; ≤250 ms within 3 s, guest 1× and authoritative playing mode |
| PLAY | Guest playing within 1 s of command receipt in normal connected conditions |
| Host isolation | Host rate always 1×; observations never change host position, revision, Ready or authority |
| Recovery | Fresh usable authenticated peer session within 30 s of genuinely restored connectivity, without reload |
| Recovery reset | Both pause, correction 1×, old heartbeat stops, identity reannounced, both explicitly Ready again, PAUSE revision 1, heartbeat sequence 1/null initial estimate, explicit host Play |
| No transfer | Matching independent local files; bounded control JSON only; no binary media channel, upload, signaling playback/SYNC or media persistence |

Implementation constants remain: heartbeat 500 ms; settled 75 ms; rate start
150 ms; hard seek 750 ms; paused seek 100 ms; guest rates 1.05/0.95;
pending timing probes ≤8; valid sample window ≤8; one heartbeat scheduler.

## Measurement method

`driftMs = guest projected position − host projected position`; negative is
behind, positive ahead. External sampler wraps each browser evaluation with one
sampler's monotonic before/after timestamps and uses their midpoint as observation
time. Read currentTime, paused, playbackRate and browser performance.now(); browser
clock origins are never directly compared. Project both positions to the later
midpoint using paused state and rate. The bounded midpoint uncertainty is recorded.

Reject individual evaluation RTT >100 ms or conservative effective observation
separation (latest after minus earliest before) >200 ms, or invalid/failed
observations. Rejections are retained with reasons and excluded only from drift
statistics. Missing/rejected slots reduce coverage; duplicates cannot increase it.
Exclusions are explicit half-open intervals with a reason, counted as a union;
only those intervals reduce the scheduled coverage denominator. Consecutive valid
high samples are not erased by measurement rejection. Percentiles use nearest rank.
Report valid/rejected/missing/excluded counts, coverage, p50/p95/p99/max,
counts >250/>500/>750 and maximum consecutive >500 ms. Rate observation counts
are not correction-event counts. Count local seek events separately from hard
corrections; do not infer hard corrections from unclassified seek events.

## Required environment and topology

- Device A: development Mac, installed Chrome, Wi-Fi; re-read model/OS/browser.
- Device B: physical OnePlus Nord 5 / CPH2707, installed Chrome; re-read Android/browser.
- Same-LAN smoke: approximately 10 minutes if practical, no cross-network claim.
- Mandatory Internet topology: Mac Wi-Fi + Android cellular, Wi-Fi OFF, no tethering.
  USB ADB/CDP is preferred. Wireless ADB is not proof of cellular topology. Loss of
  the measurement path is a GAP, not numerical physical evidence.
- Both devices confirm the same full `DRIFTLESS_BUILD_REVISION=QUALIFICATION_SHA`.
- Public HTTPS/WSS: established account-free development quick-tunnel procedure,
  exact production HTTPS origin restrictions; **development qualification deployment,
  not production hosting**. No ephemeral hostname/tunnel state in Git.
- Both peers record selected `DIRECT` or `TURN_RELAY`; unresolved `UNKNOWN` is a GAP.
- After initial warm-up, 30 continuous physical playing minutes with no induced
  perturbation in the initial segment, no refresh/reload rescue, then correction
  and command matrix. Network interruption disables Device B cellular long enough
  to observe actual old transport loss, restores it and times recovery. Separately
  exercise a genuine network switch if practical; unavailable switch is GAP.
- Forced public TURN T3/T4 remains separate release debt; DIRECT can satisfy Phase 3.

## Tooling and evidence policy

External-only tools: [tools README](../tools/qualification/phase3/README.md).
No product debug API or synchronization/authority changes. Deterministic fixture
≥35 minutes, MP4/H.264/AAC, low bitrate, independently selected identical bytes.
Generated media and large raw measurements stay outside Git/under ignored local
fixture directories. Evidence records filename, bytes, SHA-256, duration and codecs,
never a local path. Sanitized summaries omit addresses, serials, room IDs, secrets,
SDP/candidates, tunnel hostname and TURN credentials.

Software evidence uses **AUTOMATED SAME-HOST DEVELOPMENT BROWSER EVIDENCE**.
Only actual Mac + phone measurements use **PHYSICAL REAL-DEVICE EVIDENCE**;
only confirmed cellular/Wi-Fi-off uses **REAL CROSS-NETWORK EVIDENCE**.
Software and same-LAN evidence never substitute for the literal physical gate.

## Historical qualification matrix — 2026-10-08

PASS in Q1–Q3 is software evidence. Q4–Q18/Q20 are physical criteria; none is
replaced by the desktop supplement. Q19 is conditional and was not exercised.

| ID | Requirement | State | Evidence / exact gap |
| --- | --- | --- | --- |
| Q1 | Exact-build software regression | PASS | 1099 workspace tests + 14 qualification-tool tests; root Chromium 76; final verification below |
| Q2 | Full Chromium repeat stability / focused 3C ten-repeat | PASS | Three consecutive 76/76 runs; focused scenario 10/10; one worker, no retry |
| Q3 | Installed Chrome regression | PASS | Opt-in 152/152: Chromium 76 + installed Chrome 76 |
| Q4 | Physical Android local-file playback | GAP | Phone inventoried; fixture selection/preparation/playback and identical bytes not observed |
| Q5 | Two-real-device same-LAN smoke | GAP | No objective dual-device inspection path; phone Chrome CDP socket not exposed |
| Q6 | Two-real-device different-network establishment | GAP | No USB ADB; cellular/Wi-Fi-off/non-tethered topology not confirmed |
| Q7 | Selected ICE path on both physical devices | GAP | No physical peer session; no selected pair on either physical participant |
| Q8 | Physical paused baseline | GAP | No physical Ready pair; software baseline only |
| Q9 | Physical Play/Pause/Seek authority | GAP | No physical command-application timing; existing software authority regressions pass |
| Q10 | Continuous physical playing drift | GAP | No physical samples or distributions; same-host soak is separate |
| Q11 | Physical moderate behind recovery | GAP | No physical −350 ms recovery/deadline measurement |
| Q12 | Physical moderate ahead recovery | GAP | No physical +350 ms recovery/deadline measurement |
| Q13 | Physical large-drift recovery | GAP | No physical ±1.5 s recovery/deadline measurement |
| Q14 | Physical paused drift recovery | GAP | No physical ~500 ms recovery/deadline measurement |
| Q15 | 30-minute physical long run | GAP | No physical long run; 30-minute same-host run cannot substitute |
| Q16 | Physical no-media-transfer evidence | GAP | Source/software probes PASS; physical local selection/control/storage not observed |
| Q17 | Real network interruption/recovery | GAP | No cellular disruption/restoration or usable-session timing; no reload rescue attempted |
| Q18 | Fresh physical Ready/baseline after recovery | GAP | No physical fresh cycle; software reset regressions only |
| Q19 | Physical signaling-only behavior, if exercised | NOT APPLICABLE | Optional physical scenario not exercised because no physical peer session |
| Q20 | Physical privacy/storage/error checks | GAP | Software counters/storage PASS; no phone-session observation |

## Regression and resource procedure

Before candidate commit: npm ci; full root check; root E2E; both audits.
Three complete consecutive Chromium runs, installed Chrome opt-in and ten-repeat
3C scenario, workers=1/retries=0. Test external measurement math. Real same-host
30-minute installed-Chrome media soak supplements physical evidence; never replace
it with fake time. Record heartbeat/observation counts, rates, seek events, errors,
final state, channel/session/object-URL counts and labelled CDP runtime metrics.
Private pending/window/timer bounds are deterministic unit/source evidence unless
externally observable; do not invent physical runtime introspection.

After qualification: root check, root E2E, both audits; then documentation-only
results commit, full diff review, normal push. The code candidate is never amended.
Mandatory physical gaps keep 3D NOT CLOSED and the Phase 3 exit gate NOT PASSED.
Independent review precedes any milestone PR; no Phase 4/5 work.

## Environment, fixture and deployment results

Live inventory on 2026-10-08, without addresses or serial numbers:

| Participant | Environment | Qualification evidence |
| --- | --- | --- |
| Mac | MacBook Pro, Mac17,2, Apple M5; macOS 26.6.2 (25G83); installed Chrome 154.0.8037.98; default route confirmed Wi-Fi | Automated independent contexts on this one Mac; not a two-real-device run |
| Phone | Intended OnePlus Nord 5; ADB manufacturer OnePlus, model CPH2707; Android 16, SDK 36; active Chrome 154.0.8037.126 | Inventory only; wireless ADB, Wi-Fi ON at inspection; no USB transport; no exposed Chrome CDP socket, including after opening Chrome |

USB connection/debugging was requested during the task but not established. At final
inventory the phone was no longer visible to ADB. Mobile data being enabled is not
proof of cellular routing, Wi-Fi OFF or absence of tethering. No cellular/Wi-Fi-off
operation was attempted through a wireless ADB dependency. No phone playback failure
is inferred from unavailable measurement. Same-LAN smoke was GAP because objective
phone inspection was unavailable. No emulator or simulator was counted.

Fixture filename: **synthetic-320x180-35m-h264-aac.mp4**; **11,976,311 bytes**;
**2100 s / 35 minutes**, confirmed by FFmpeg inspection and both desktop video
metadata values. MP4, H.264 High/AVC, yuv420p, 320×180, 30fps; AAC-LC stereo,
48kHz, nominal 32kb/s audio. Encoded single-threaded/bitexact using FFmpeg **6.0**,
synthetic color + 440Hz tone; total inspected bitrate approximately 45kb/s.

```text
SHA-256 = 9947f859790ba110f37f0a02909d0fadaa99885fcda6bfa36c1f0a3c72853a67
```

The MP4 is uncommitted in an ignored local fixture directory. Both desktop contexts
independently select the same local bytes. Phone file delivery/selection and byte
verification were **not observed**. This fixture does not establish representative
large-file Android resource qualification.

Desktop deployment: loopback preview + loopback signaling, development-only, no
public service or ICE server; both diagnostics confirmed the full candidate SHA.
The detached candidate checkout isolated the soak from regression rebuilds. Installed
Chrome ran real media in headless mode, no fake time or artificial drift injection.
The complete browser repeat suite overlapped the early soak on the same Mac.

Physical public deployment: **GAP — not executed** because the phone measurement
prerequisite was unavailable. The established HTTPS/WSS account-free quick-tunnel
procedure remains the next deployment method: **development qualification deployment,
not production hosting**. Production HTTPS-origin restrictions are unchanged.
Physical selected ICE paths: **GAP / not observed** on both devices. The same-host
pair was **DIRECT / DIRECT** and is not real cross-network or TURN evidence.

## Real-duration desktop supplement

**AUTOMATED SAME-HOST DEVELOPMENT BROWSER EVIDENCE — PASS.**
Candidate `778de3a839d468527ad4789ebdc24fda42b06453`, installed Chrome
154.0.8037.98. Ten-second initial Play warm-up preceded the measured **1800-second
continuous playing interval**. Actual sampler completion duration **1800000.141 ms**.
No later transition/injection/recovery exclusion, no reload/refresh or manual rescue.
Warm-up lies before the measured interval and is not silently removed from its
coverage denominator.

| Measurement | Result |
| --- | ---: |
| Valid samples | 1800 |
| Rejected measurement samples | 0 |
| Scheduled eligible slots | 1800 |
| Covered slots | 1798 |
| Missing slots | 2 |
| Coverage | 99.888889% |
| Absolute drift p50 | 0.123666 ms |
| Absolute drift p95 | 0.439396 ms |
| Absolute drift p99 | 1.367625 ms |
| Maximum absolute drift | 8.944499 ms |
| Samples >250 / >500 / >750 ms | 0 / 0 / 0 |
| Maximum consecutive valid >500 ms | 0 |
| Guest 0.95× / 1.05× sample observations | 0 / 0 |
| Guest 1× sample observations | 1800 |
| Observed guest seek events during interval | 0 |
| Classified hard-correction count | Not instrumented; no invented count |

Two additional valid observations occurred in already-covered one-second slots;
all 1800 valid observations enter the percentiles, but duplicates never inflate
coverage. The two unoccupied slots remain visible. No rejected/inconvenient drift
sample was discarded. The sanitized [machine summary](evidence/phase3/2026-10-08-summary.json)
records the exact values and raw-artifact SHA-256. Raw JSON (1,561,815 bytes) remains
outside Git under filename `driftless-3d-soak-30m.json`; it contains no network
identifiers, invite data, filenames/paths from participants or SDP.

Host heartbeat count **3591** through final snapshot (including pre-interval
baseline/warm-up), **3571** during measurement; guest observations likewise **3571**
during measurement, about **1.984/s**. Last heartbeat sequence 3591, revision 2,
playing with a usable clock estimate. One peer connection and one open channel
per participant; no reconnection or Ready cycling during measurement, no guest
PLAY/PAUSE/SEEK, no page/console error, unhandled rejection, media error or
application-rate-limit failure. Both remained playing, host always 1× and guest 1×
at every sample and final snapshot. Both retained their single Ready choice;
host emitted only baseline PAUSE and initial PLAY. No playback command loop.

No runtime introspection of private pending/window/timer state was added.
Deterministic root tests/source verify pending≤8, valid window≤8, one scheduler,
reset cleanup/no history. Observed heartbeat rate is consistent with that scheduler;
it is not a direct count of private timers. One object URL per context, no replacement
or URL accumulation, no media transfer buffer/engine. CDP Performance metrics were
sampled at 30 one-minute checkpoints and are labelled browser/runtime observations,
not a complete memory measurement or an exact acceptance threshold:

| Metric | Host start / last / maximum | Guest start / last / maximum |
| --- | --- | --- |
| JSHeapUsedSize (bytes) | 5484284 / 4696084 / 5810676 | 5119984 / 4736144 / 5497556 |
| Nodes | 916 / 732 / 916 | 878 / 684 / 878 |
| Documents | 20 / 7 / 20 | 20 / 7 / 20 |

These checkpoints show no accumulating trend in those reported metrics. They do
not measure decoder/process/device RAM, CPU/battery or physical Android resources.

## Correction, authority and network outcomes

Existing full software tests reconfirm moderate behind/ahead rate correction, local
large seek, paused alignment, guest no authority, host isolation, command normalization,
fresh peer reset and signaling-only preservation. The required ten-repeat path is
Ready → baseline → Play → estimate → moderate behind drift → 1.05× → host Pause →1×.
These remain implementation regressions on the existing 8-second fixture. They do
not supply the missing physical ±350 ms/±1.5 s/~500 ms deadline measurements or certify
physical Play receipt/application timing. Each physical correction and command
acceptance criterion is explicitly GAP in Q8–Q14.

The physical long run has **zero observed samples**; physical sample coverage,
p50/p95/p99/max, correction counts and deadlines are **GAP / unavailable**, not the
desktop numbers above. Real cellular interruption/restoration, fresh usable-session
≤30 s, both explicit Ready choices, PAUSE revision 1/heartbeat sequence 1/null estimate,
and explicit Play after recovery are **GAP**. Genuine network-switch qualification
is **GAP**. No failure of those product behaviors was observed, and no PASS is inferred
from simulated transport closure or signaling loss. No browser reload rescued a run.

## Privacy and no-transfer outcome

**Software evidence — PASS; physical no-transfer gate — GAP.** Both desktop contexts
selected local copies and matched fingerprints; transfer-engine remains unused/empty.
External probe observed only text control, maximum sizes host **563 B**, guest **506 B**
(below 1024), no binary send, private filename/path/MIME/object URL/root/chunk digest,
playback/SYNC signaling or upload request. Full existing E2E probes additionally
validate strict peer JSON and complete signaling frames. No extra media channel.

Final storage in both contexts: localStorage 0, sessionStorage 0, IndexedDB databases 0,
Cache Storage 0, OPFS entries 0; URL query/hash absent. Source and root tests reconfirm
memory-only readiness IDs and clock samples, bounded timing state/no persisted timing
history, no invite/resume secret or TURN credential in logs/URLs/persistence, and fixed
sanitized browser-error categories. No production `window.*` debug hook was added;
qualification probes are external-only and retain fixed counters/latest safe state.
These observations do not attest a physical phone session that did not occur.

## Audit remediation and software regression

Initial diagnosis: `npm audit` reported exactly one high development advisory,
source-map-js 1.2.1 / GHSA-68fv-2mgg-jv7q; `npm audit --omit=dev` reported 0.
`npm explain` traced it through direct dev toolchains **jsdom 30.1.1** (css-tree 3.2.1)
and **Vite 8.3.1 / Vitest 5.0.2** (PostCSS 8.5.28). Both immediate consumers declare
`source-map-js: ^1.2.1`, accepting patched 1.2.2. `npm outdated` was inspected;
unrelated available updates, including a TypeScript major, were not taken.

`npm update source-map-js --package-lock-only --ignore-scripts` changed only that
package's version/resolved/integrity to 1.2.2. No direct dependency upgrade, override,
force fix, script-policy change or production behavior change. `npm ci` installed 235
packages; its existing optional fsevents script-policy warning is unchanged.
Both complete and production audits now report **0 vulnerabilities**.

| Verification | Passed | Failed | Skipped | Retries |
| --- | ---: | ---: | ---: | ---: |
| Protocol workspace | 305 | 0 | 0 | 0 |
| Sync-engine workspace | 109 | 0 | 0 | 0 |
| Signaling workspace | 206 | 0 | 0 | 0 |
| Web workspace | 479 | 0 | 0 | 0 |
| Workspace total | 1099 | 0 | 0 | 0 |
| Qualification math/probe tests | 14 | 0 | 0 | 0 |
| Pre-candidate root Chromium | 76 | 0 | 0 | 0 |
| Exact candidate Chromium consecutive 1 | 76 | 0 | 0 | 0 |
| Exact candidate Chromium consecutive 2 | 76 | 0 | 0 | 0 |
| Exact candidate Chromium consecutive 3 | 76 | 0 | 0 | 0 |
| Exact candidate Chrome opt-in (76 Chromium + 76 Chrome) | 152 | 0 | 0 | 0 |
| Exact candidate focused 3C ten-repeat | 10 | 0 | 0 | 0 |
| Post-soak exact candidate full root check | 1099 + 14 | 0 | 0 | 0 |
| Post-soak exact candidate Chromium | 76 | 0 | 0 | 0 |

Browser versions read live: Playwright 1.63.0, Chromium **153.0.8010.12**, installed
Chrome **154.0.8037.98**; Node 26.3.0/npm 11.16.0. All browser runs workers 1/retries 0,
no hidden retries. Three full Chromium runs were consecutive, 2.2 min each; Chrome
opt-in 4.3 min; ten-repeat 56.3 s. Root checks include typecheck/lint/format, unit/component/
integration tests, production builds and built-package/source-buffer-release smokes.
Tool tests cover common-epoch projection, paused/rate projection, delay rejection and
boundaries, nearest-rank percentiles, explicit exclusion union, consecutive violations
(including rejected samples), coverage/missing/duplicate slots, PASS/FAIL/GAP, and
idempotent external channel counting.

Pre-candidate instrumentation development caught the constant invite-button label
and repeated browser channel-open events; only tooling was corrected, with a probe
regression. Short five-second smokes are deliberately FAIL for the 30-minute duration
criterion and are not gate evidence. No code fix after the committed candidate and
no failed qualified browser run was hidden. Logs/traces remain outside Git.

## Historical Phase 2 debt and compatibility impact — 2026-10-08

G1–G5 **GAP**: no physical public HTTPS/WSS, authenticated cross-network join,
real-device channel/handshake, two-peer selected paths or genuine network recovery.
T1/T2 **PASS** for software issuance/credential boundaries only; T3/T4 **GAP /
DEFERRED**, no supplied/configured/verified publicly reachable TURN infrastructure.
No paid service/account provisioned and no local TURN result reused as public relay.
These remain **OPEN release-level debt**. See the new dated section in
[PHASE2_QUALIFICATION.md](PHASE2_QUALIFICATION.md); the 2026-10-04 attempt is retained.

`DEFERRED-PHYSICAL-001` **GAP / OPEN**: no physical local selection/playback, pause/
resume/seeks/lifecycle/error coverage or representative large-file resource evidence.
`002` and `003`–`007` remain OPEN. Local Sync cannot qualify OPFS, MSE, transfer or
Progressive Watch. No compatibility status changes: all existing Local Sync/product
statuses remain unchanged, including Chrome desktop/Android NOT TESTED. Edge,
Firefox, Safari/iOS and Progressive Watch were not qualified.

## Historical verdict and remaining physical actions — 2026-10-08

**Phase 3 implementation — COMPLETE / REVIEW PASS.**
**Phase 3 software qualification — PASS.**
**Phase 3 physical/network qualification — NOT CLOSED.**
**Phase 3 exit gate — NOT PASSED.**

Mandatory missing evidence: two real participants selecting identical bytes on the
same exact build; confirmed Mac Wi-Fi + Android cellular/Wi-Fi OFF/non-tethered
establishment and both selected paths; measured 30-minute physical drift and correction/
command acceptance; real cellular interruption and fresh Ready/baseline recovery;
physical privacy/no-transfer observation. Inventory and desktop playback never satisfy
those requirements. No physical product FAIL is claimed where execution was unavailable.

1. Establish USB ADB and Chrome CDP inspection on the physical phone; confirm live
   device versions and independently verify the fixture bytes. Run physical same-LAN
   smoke, then the established public HTTPS/WSS development qualification deployment.
2. Freeze/reconfirm one exact committed candidate, display its SHA on both devices,
   confirm cellular/Wi-Fi OFF/no tethering and run Q4–Q18/Q20 using the frozen thresholds.
3. Measure ≥30 continuous physical playing minutes, corrections/commands and actual
   cellular disable/restore recovery without reload; collect sanitized path/storage/
   no-transfer evidence. Exercise signaling-only/network switching when practical.
4. Separately supply publicly reachable compatible TURN infrastructure for T3/T4
   forced relay. This remains release debt even if a future DIRECT Phase 3 gate passes.

No milestone PR or merge. Independent qualification review precedes any milestone PR.
The evidence commit changes only docs/sanitized summaries; it is not the application
revision measured above and does not amend `QUALIFICATION_SHA`.

Post-soak full root check, Chromium 76/76 (2.1 min), `npm audit` and
`npm audit --omit=dev` all PASS, with both audits 0 vulnerabilities. Total browser
executions across the required pre-candidate/repeat/opt-in/focused/final runs: **542
passed / 0 failed / 0 skipped / 0 retries**. The separate soak is not included in that
E2E total. Both final commands used the exact candidate build revision.
