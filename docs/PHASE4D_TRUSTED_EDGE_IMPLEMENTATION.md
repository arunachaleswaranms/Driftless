# Phase 4D.2A trusted TLS edge

## Baseline and dispositions

The local candidate starts at 333abe108e9bef3b54fecb689343e05addf984fd on
phase/4-room-reliability-ux. The base tree is 64816a47a04540355fc114518bc667c61b57a220
with 368 entries. Its sole parent is the approved Phase 4D.1 correction
d8a8597a3b19ccc4a06374cfbd88e70f4f62bc57. Phase 4A–4C and 4D.1 remain closed.
The accepted count is 42 of 47 mandatory requirements. The frozen design
retains blob 3509bc840296aa733ad6db1c8aa6020569b9875a and SHA-256
84c2b30a12b649240560fe79d5ca398f9decfcfe01d113cdd8baaf4e2cbe3461.

P4D2A-F01 authorized the exact ws 8.22.0 to 8.23.0 dependency update.
The manifest pin, workspace lockfile declaration, resolved version,
tarball and integrity are the only dependency changes. The patched
default caps pending automatic Pong responses at 60 and terminates the
affected connection. Existing signaling configuration inherits it.
[Maintainer advisory](https://github.com/websockets/ws/security/advisories/GHSA-37g9-w4hg-h9qr) ·
[Security patch](https://github.com/websockets/ws/commit/ace7248f685b10a87eff882e66c5b37fbee03d63)

### AC-4D2A-001

The original macOS and Linux probes found that the approved origin accepted
8,193 serialized bytes. The first closures for the two tested layouts were
at 8,221 and 8,281 bytes. Node counts parsed target, field-name and field-value
callback lengths. The origin retains maxHeaderSize 8192 and its existing
parser semantics.

The clarification requires the edge to count original decrypted HTTP/1.1
bytes through the ending blank line, including method, target, version,
whitespace, colons and CRLFs. Requests of 8,191 and 8,192 bytes are
size-eligible. The next byte is size-ineligible. The edge independently
measures the complete reconstructed request before dialing or writing to
the origin. Framing and parser validation remain independent.
[Node parser](https://github.com/nodejs/node/blob/v26.3.0/src/node_http_parser.cc#L324-L375)

## Runtime and trust boundary

The dedicated Node edge uses the existing runtime and built-ins. A raw
TCP callback captures monotonic acceptance time and the validated literal
peer before constructing TLS. Every admitted raw socket is passed directly
to its own TLS wrapper. The acceptance closure keeps both objects in one
record and fences all asynchronous callbacks after release. The private
evidence records runtime verification on Node 22 and 26.

The accepted planning record considered general-purpose reverse proxies.
The dedicated edge makes acceptance, all-phase occupancy and serialized
header accounting explicit in one implementation. The origin is a fixed
filesystem Unix socket. The Linux CLI verifies the edge identity and
groups, canonical path, owner, group, mode 0710 runtime directory, mode
0660 socket and GNU coreutils ACL markers before a readiness probe and bind.
An unexpected path replacement fails closed. Operators attest membership
and coordinate restarts. Path checks assume privileged root and signaling
accounts are trusted.

The edge accepts strict GET and HEAD and serves one response per connection.
A fixed 8,192-byte header buffer and a bounded 16 KiB tail support fragmented
delivery. A narrow framing check and Node's maintained HTTP parser receive
the original bounded bytes. The parser runs behind a local Duplex that
has no network connection. Unsupported framing, ambiguous security fields
and invalid targets are refused.

The upstream request contains the configured Host, exact browser Origin,
key, version, fixed upgrade tokens and one literal accepted TCP source.
The serializer excludes all external source, credential and extension
fields. The reviewed origin retains source normalization. A valid retired
v1 upgrade gets HTTP 426. The current route negotiates neither compression
nor subprotocols. The origin 101 must contain exactly the three standard
upgrade fields and the correct accept value. Bounded early origin bytes
are preserved in order.

## Ownership and bounds

| Phase                                               | Charge                                | Deadline and teardown                                                |
| --------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------- |
| TCP acceptance through header and origin processing | Shared 128 pending                    | Monotonic acceptance plus 5,000 ms                                   |
| Reserved upgrade through downstream write           | Pending and one of 256 upgraded slots | Same deadline                                                        |
| Committed bridge                                    | Upgraded                              | Commit checks the write callback and current owner before forwarding |
| Static                                              | 16 separate slots                     | 10 s from classification                                             |
| Health                                              | One separate slot                     | Original five-second deadline                                        |
| Closing                                             | Existing charges                      | Released after applicable downstream, Unix and file closes           |

A 50 ms sweep and transition checks enforce the lease at equality. The
downstream write callback is a local transport boundary. The operating
system can submit bytes before callback delivery. An expired or failed
callback tears down the pair before forwarding is activated. Commitment
observes EOF on both native streams without consuming buffered data.
Closing ownership is retained until the downstream and Unix resources
have both closed.

A bridge writes at most 16 KiB at a time and stops reading into a destination
while Node reports backpressure. It owns no application frame queue.
The 16 KiB native high-water mark is a threshold. Kernel buffers, backlog
and TLS allocations are separate. A sustained observed blocked write has
a five-second sweep budget. An orderly half-close permits at most 500 ms
for already queued writes. SIGTERM fences admission and requests closure
of every owned resource. The CLI has a two-second shutdown observation bound.

## Static, health and privacy

The build inventory permits the current distribution's HTML, JavaScript,
CSS, icons, manifest and worker. Startup checks exact SHA-256 hashes and
the opened file is identified before streaming. Limits are 128 files,
eight MiB per asset and 32 MiB total. Versioned bundles are immutable-cached.
The worker and nonversioned assets revalidate. Responses carry the approved
CSP, HSTS, MIME and additional security headers.

Health uses a bounded HEAD probe to the pinned origin and emits the fixed
minimal JSON on success. Process liveness belongs to the supervisor. Logs
have fixed categories and optional elapsed milliseconds. They allow 32
burst and eight per second. A blocked writer drops records until drain.

## Independent review

The 2 December 2026 independent infrastructure security review accepted private implementation and verification at `544496e584180188fdbc1bfc21ae0ce05d2ec43a`. Phase 4D.2A is accepted and Phase 4D.2B passed independent review. P4D2A-F01 through F05 are **CLOSED**. Independent verification of the exact live commit and complete trees closed publication item 41 and completed the 42-item private readiness checklist.

P4D2A-N01 records the additional moderate development advisory GHSA-c859-jr93-m5j4 as non-blocking deferred debt pending compatible upstream resolution and production-artifact isolation verification. The nine moderate development entries cover that advisory and the previously accepted GHSA-g3hv-75wg-m249. Public ingress remains unprovisioned and unverified. Final integrated and physical qualification remain pending. [Independent approval](evidence/phase4d/2026-12-02-independent-trusted-edge-approval.md) · [Targeted recovery and readiness inventory](evidence/phase4d/2026-12-02-trusted-edge-targeted-recovery.md) · [Original private verification](evidence/phase4d/2026-12-02-trusted-edge-private-verification.md) · [Edge tests](../services/edge/README.md) · [Operator runbook](PHASE4D_TRUSTED_INGRESS_RUNBOOK.md)
