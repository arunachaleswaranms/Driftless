# Phase 4D.2A private verification — 2 December 2026

**Private security gate open. Local working-tree candidate.**

The tracked baseline is 333abe108e9bef3b54fecb689343e05addf984fd, tree
64816a47a04540355fc114518bc667c61b57a220, with 368 tracked entries. Its sole
parent is the approved 4D.1 correction d8a8597a3b19ccc4a06374cfbd88e70f4f62bc57.
This run leaves an unstaged candidate on the existing feature branch.
The original blocked report was verified at 17,189 bytes and 305 lines,
with SHA-256 2b0ec92cc60da828bee91c743e58967a4cbb1aa2841c6ec558e74f9fb3a5d05f.

## Blocker dispositions

- **P4D2A-F01 — LOCALLY REMEDIATED / VERIFIED / AWAITING INDEPENDENT REVIEW.**
  Both original audits reported GHSA-37g9-w4hg-h9qr in ws 8.22.0. Node v26.3.0
  and npm 11.16.0 verified npm registry metadata, resolved the exact authorized
  ws 8.23.0, and installed it using clean npm ci. No other resolution changed.
  The installed implementation uses the patched default of 60 pending
  automatic Pongs. In a patched-library regression, one ordinary Ping/Pong
  passed. The fixture then set the counter to its configured ceiling and
  used one empty Ping to exercise termination. It observed one termination
  and zero buffered response bytes after close. That evidence covers the
  library guard. The unchanged signaling tests cover application heartbeat,
  release and recovery separately.
- **P4D2A-F02 / AC-4D2A-001 — LOCALLY REMEDIATED / VERIFIED / AWAITING
  INDEPENDENT REVIEW.** Real TLS tests admitted size-eligible 8,191 and
  8,192-byte health/static header layouts and refused 8,193 bytes with
  HTTP 431. Both the single-field and sixteen-field layouts behaved the same
  when the request line and terminator were fragmented. A serializer test
  exercised exactly 8,192 and 8,193 upstream bytes including the assertion.
  Its long synthetic field exceeds ordinary configured-host constraints.
  The origin parser remained independent. Fresh loopback probes on Darwin
  Node v26.3.0 / llhttp 9.4.1 and Linux Node v22.23.5 / llhttp 9.4.4 again
  accepted 8,193 serialized bytes. Both first closures were 8,221 and 8,281
  bytes at the corresponding field layouts.

## Commands and outcomes

| Evidence                                            | Executed command or fixture                                                                                           | Observed                                                                                                                                                                                                                  |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clean dependency resolution                         | npm install --workspace @driftless/signaling --save-exact --package-lock-only --ignore-scripts ws@8.23.0, then npm ci | Exact minimal diff. ws 8.23.0 and cross-spawn 7.1.0 installed                                                                                                                                                             |
| Fresh production audit                              | npm audit --omit=dev --json                                                                                           | Exit 0, zero findings                                                                                                                                                                                                     |
| Fresh complete audit                                | npm audit --json                                                                                                      | Exit 1, nine moderate development entries. Zero high or critical. The existing minimatch advisories GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 are unchanged from the immediate pre-remediation audit                    |
| Workspace and distribution                          | npm run check                                                                                                         | 356 protocol, 109 sync-engine, 248 signaling, 671 web. 1,384 workspace total. Format, lint, type check, builds and configured dist smoke passed                                                                           |
| Historical qualification                            | npm run test:qualification, invoked by npm run check                                                                  | 14 passed                                                                                                                                                                                                                 |
| Approved instrumentation                            | node --test tools/qualification/phase4/*.test.mjs                                                                     | 51 passed                                                                                                                                                                                                                 |
| Current application Chromium                        | npm run test:e2e -- --project=chromium --workers=1 --retries=0                                                        | 97 passed                                                                                                                                                                                                                 |
| Approved measurement Chromium                       | playwright test --config tools/qualification/phase4/measurement.config.mjs --project=chromium --workers=1 --retries=0 | 13 passed after sequential retry. The first concurrent invocation failed with shared fixture startup interference                                                                                                         |
| Protocol cutover and rollback                       | node apps/web/scripts/verify-protocol-cutover.mjs                                                                     | Matched v1 and v2 each 101, old to new 426, new to old 404. No mixed membership or fallback. Paired rollback passed                                                                                                       |
| Edge deterministic, real TLS and patched dependency | node --test services/edge/test/*.test.mjs, three sequential runs                                                      | 19 passed on each run                                                                                                                                                                                                     |
| Original private ingress                            | Unchanged unix-isolation.mjs and tls-edge.mjs, staged in a network-disabled Linux container                           | ACL rejection, distinct identities, assertion and Origin checks, no origin TCP, 128 pending, cap-plus-one and cleanup passed                                                                                              |
| Actual new Linux edge and origin                    | node services/edge/test/linux.mjs, read-only source mount, network disabled                                           | 23 negative startup cases refused, authorized UID connected, unrelated UID denied, zero origin TCP listeners, healthy v2/Pong and paired restart                                                                          |
| Controlled source grouping                          | node services/edge/test/source-groups.mjs, network-disabled Linux with synthetic IPv6 addresses on loopback           | Six real TLS upgrades, four actual origin admission groups. IPv4/mapped equivalence, distinct IPv4, same and different native IPv6 /64 all matched                                                                        |
| Browser over edge                                   | DRIFTLESS_EDGE_BROWSER=1 node services/edge/test/linux.mjs in matching disposable browser image                       | HTTPS, reviewed shell, worker, v2 and wrong-invite refusal observed. Peer establishment failed in the browser fixture. Chat, reactions, Local Sync, recovery and diagnostic-copy smoke dependent on that pair remain open |

The scoped runtime tests used loopback on Darwin arm64 and disposable Linux
arm64. The Linux origin and edge used distinct non-root UIDs and a restricted
GID. Tests used disposable TLS certificates and no host port mappings. The
browser profile trusted only the fixture certificate SPKI. Loopback ICE and
an internal Docker network were tried separately. The failing browser
diagnostics observed RTC configuration and end-of-candidates exchanges,
with zero ICE candidates for the observed peers. Standalone Chromium
153.0.8010.12 in the same internal network completed native ICE gathering
with zero candidates and zero reported candidate errors, without using
Driftless or the edge. This establishes a fixture limitation. It does
not establish product peer recovery through the edge. The full existing
application and measurement regressions passed separately.

## Resource observations

The disposable echo origin establishes the independent edge capacity. The
real application origin establishes application and privilege isolation
behavior. At mixed saturation the edge held 128 pending and 256 upgraded
records, for 384 total records and 256 owned Unix connections. The next
upgrade was refused and an existing fixture peer stayed functional. Across
the three final repetitions mixed cleanup took 5,010–5,044 ms including
idle TLS expiry. At-capacity RSS was 113,295,360–119,554,048 bytes in the
same-process test fixture. These observations include runtime, fixture and
client activity. They do not establish an application memory ceiling.

The bounded upstream stall observed 16,384 native writable bytes and closed
5,074–5,080 ms after the sampled drain condition. This is a one-direction
stall measurement. The logger emitted 40 records in the clocked burst and
refill fixture, with maximum 33 bytes, and dropped records during backpressure.

Deterministic acceptance ages 4,999, 5,000 and 5,001 ms yielded eligibility
only below equality. Close, sweep and shutdown ordering fenced late commit.
The real transport suite covered raw no-byte clients, incomplete HTTP and
a stalled origin response. The remaining controlled callback and transport
matrix is recorded below. Local write completion cannot retract bytes
already submitted to the operating system.

## 42-item local readiness checklist

PASS covers the named checkpoint on directly observed private evidence.
GAP indicates missing coverage of a required case. FAIL is an observed
failed checkpoint.

| Item                             | Result | Source, test and evidence                                                                                                            |
| -------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| 01 Exact Git baseline            | PASS   | Live refs, ancestry, tree and 368 entries matched before edit                                                                        |
| 02 Frozen design and plan        | PASS   | Protected blob and SHA-256, 48 rows, AC-4A-001 and accepted ADRs preserved                                                           |
| 03 TCP acceptance                | PASS   | server.mjs raw callback and real idle TCP ownership                                                                                  |
| 04 Ownership before TLS          | PASS   | Raw no-byte clients held the shared charge                                                                                           |
| 05 Combined pending cap          | PASS   | Real 128 pending, immediate cap-plus-one refusal and cleanup                                                                         |
| 06 Absolute all-phase deadline   | GAP    | Deterministic ownership and private idle, HTTP and origin stalls passed. Full late connect and rejection-write case evidence pending |
| 07 Equality and callback order   | GAP    | 4,999/5,000/5,001 and close/sweep/shutdown ordering passed. Full downstream callback and event-loop stall matrix pending             |
| 08 Upgraded cap                  | PASS   | Real 255/256, 257 refused, existing bridge survived                                                                                  |
| 09 Atomic reservation            | PASS   | Ownership test reserved the final slot and refused another reservation                                                               |
| 10 Failed upgrade cleanup        | GAP    | Invalid origin accept and stalled origin cleaned up. Complete downstream failure and close-order matrix pending                      |
| 11 Exactly-once release          | PASS   | Duplicate model release plus real mixed cleanup to zero                                                                              |
| 12 Exact 8 KiB bytes             | PASS   | Real inclusive edge checks across two layouts and fragmented delivery. Reconstructed boundary independently verified                 |
| 13 Strict HTTP framing           | GAP    | Body and length guard, pipeline, obsolete folding and exact route tests passed. Full edge framing matrix pending                     |
| 14 Actual TCP source             | PASS   | Real v4 and v6 connections grouped by accepted source                                                                                |
| 15 Source header reconstruction  | PASS   | Case-varied duplicate inbound assertions and other metadata stripped. One trusted field at origin                                    |
| 16 Exact Origin                  | PASS   | Browser Origin preserved, duplicate Origin refused and actual origin integration observed                                            |
| 17 IPv4/mapped IPv6              | PASS   | Actual origin grouping count identical for direct and mapped IPv4                                                                    |
| 18 Native IPv6 /64               | PASS   | Equal same-prefix and distinct different-prefix grouping measured                                                                    |
| 19 Unix-only origin              | PASS   | Verified actual listener inventory and trusted filesystem Unix connection                                                            |
| 20 Dedicated UID/GID             | PASS   | Distinct fixture IDs, restricted group, authorized access and wrong-ID refusals                                                      |
| 21 ACL isolation                 | PASS   | Named access and default ACL startup refusal and unrelated UID denial                                                                |
| 22 Unsafe startup                | GAP    | 23 cases and bind collision covered. Full stale socket and supplementary group negative matrix pending                               |
| 23 TLS configuration             | GAP    | Real TLS, certificate matching and invalid key refusal. Full wrong-host and old-version negative matrix pending                      |
| 24 Static artifact security      | PASS   | Reviewed shell hash, worker cache policy, CSP and unknown sensitive path refusal                                                     |
| 25 Minimal accurate health       | PASS   | Correct fixed JSON on ready origin, 503 while origin down                                                                            |
| 26 Non-signaling work            | GAP    | Model classifications and finite quotas implemented. Full static and health saturation measurement pending                           |
| 27 Origin response validation    | GAP    | Valid and wrong accept, and preserved origin tail exercised. Complete missing, duplicate and partial response matrix pending         |
| 28 Bridge backpressure           | GAP    | One-direction actual stall measured and mixed cleanup passed. Downstream slow reader and simultaneous half-close matrix pending      |
| 29 Bounded logging               | PASS   | Fixed categories, token bucket, 33-byte observed maximum and bounded blocked writer                                                  |
| 30 Bounded shutdown              | GAP    | Paired Linux stop and restart and registry shutdown passed. Full stage-by-stage pending-write shutdown matrix pending                |
| 31 Private mixed saturation      | PASS   | 128 pending plus 256 upgraded observed and released                                                                                  |
| 32 Healthy unrelated room        | GAP    | Healthy fixture bridge remained active. Equivalent actual healthy room under pressure pending                                        |
| 33 Quiet shared-source recovery  | GAP    | Frozen existing behavior preserved in baseline tests. Actual edge trace pending                                                      |
| 34 Strict protocol compatibility | PASS   | Current v2 actual origin, strict route tests, retired 426 and legacy paired rollback                                                 |
| 35 Browser product smoke         | FAIL   | Private Chromium failed peer establishment after real HTTPS, worker, v2 and invite flow                                              |
| 36 Privacy sentinels             | GAP    | Fixed edge log and stub-source sentinels passed. Full browser and bridge sentinel matrix pending                                     |
| 37 Deployment artifacts          | PASS   | Inert example config, Linux units, artifact inventory and runbook                                                                    |
| 38 Paired rollback plan          | PASS   | Runbook and existing private cutover and paired rollback verified                                                                    |
| 39 Regression preservation       | PASS   | Fresh workspace, historical, instrumentation and both accepted Chromium suites passed                                                |
| 40 Fresh audits                  | PASS   | Zero production, high and critical findings. Same nine moderate development entries as pre-remediation                               |
| 41 Exact candidate publication   | GAP    | Local working-tree candidate remains unstaged and uncommitted                                                                        |
| 42 Public and physical scope     | PASS   | No public provisioning or physical or integrated qualification                                                                       |

P4-ABUSE-03 has new private source evidence. P4-ABUSE-04 and P4-ABUSE-05
have new private framing, resource, deadline and isolation evidence within
the stated gaps. The existing software approvals and acceptance count
remain unchanged. P4-QUAL-01 and the mandatory physical rows remain pending.
The exact candidate still requires independent review after the outstanding
private verification. Public provisioning and deployment require separate
authorization.
