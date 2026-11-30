# ADR-0008: Trusted Signaling Ingress and Source Attribution

## Status

**ACCEPTED — INDEPENDENT PHASE 4A IMPLEMENTATION REVIEW PASS**

The independent review accepted this ADR for corrected software candidate `48efe7825e3ecfde1052e7556a39120c127dcf80`. Public ingress deployment, verified source attribution and physical qualification remain prerequisites. See the [independent approval record](../evidence/phase4a/2026-11-30-independent-approval.md).

D02 and D16 establish the architecture. AC-4A-001 clarifies how each listener handles client-source assertions. Production deployment remains a separate verification prerequisite.

## Context

The historical adapter forwarded signaling over a loopback TCP listener and did not establish original Internet-client attribution. Direct-peer attribution is needed for bounded source admission. Room membership remains authenticated by invite or resume proof.

## Decision

- Development uses `direct-loopback` on literal `127.0.0.1` or `::1`. It discards all source and forwarding headers and attributes requests to the validated TCP peer. Vite's local proxy can make several browsers share this source budget.
- Production requires an explicit `trusted-unix-proxy` configuration and exact HTTPS origins. The TLS edge accepts the browser TCP connection directly. It rebuilds the WebSocket request, preserves Origin, strips external client-address metadata, and supplies one `Driftless-Client-Address` from the actual accepted transport.
- The signaling origin listens on a filesystem Unix socket. It verifies its service UID, configured socket group, runtime directory chain, socket owner, group and mode. The immediate runtime directory is service-owned and mode `0710`. The socket is mode `0660`. Operators must establish and attest the isolated directory, effective ACL, restricted group membership, dedicated proxy UID, and edge readiness. Any path, bind or mode verification failure stops startup.
- Trusted origin requests need one case-insensitive raw occurrence of the header. Strict IP parsing precedes keyed allocation. Mapped IPv4 uses IPv4 identity and native IPv6 uses its /64. The service retains only a process-keyed, truncated HMAC tag for admission. Neither mode uses an assertion as membership authentication.
- Edge and origin each own at most 128 pending records, 8 KiB of headers and 5 s of acceptance age per record. The origin separately owns the upgraded and unbound charges. Connection counts describe logical resources. TLS, HTTP, native allocation and OS limits require separate capacity planning.

## Alternatives considered

Direct TCP in production would expose a path outside the authenticated local proxy boundary. Arbitrary forwarding headers and the historical quick tunnel leave source provenance unverified. A deployment with an authenticated upstream would need its own reviewed ingress mode.

## Consequences

The public environment needs a reachable TLS edge, site certificate and DNS, a compatible POSIX runtime with verified OS permissions, and a published deployment readiness record. Shared NAT addresses share the same rate budget. Rotating IPv6 prefixes and distributed callers can change attribution. Neither source tags nor Unix-account checks identify individual users. Eligible retry attempts can be refused during saturation.

Private fixtures exercise actual direct WebSocket requests, Unix access from distinct users, assertion rejection, and a network-disabled TLS edge. Public source provenance, deployment ACLs, and real-device coverage remain prerequisites for physical qualification. See [deployment requirements](../DEPLOYMENT.md#reverse-proxy-and-tls) and [the frozen design](../PHASE4_DESIGN.md#36-approved-implementation-clarification-ac-4a-001).
