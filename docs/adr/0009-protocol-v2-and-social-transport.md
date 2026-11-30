# ADR-0009: Protocol v2 and Social Transport

## Status

**ACCEPTED — INDEPENDENT PHASE 4B IMPLEMENTATION REVIEW PASS**

The decision implements D05–D12 from the [frozen Phase 4 design](../PHASE4_DESIGN.md#29-alternatives-and-design-decisions).

The independent re-review accepted this decision for the Phase 4B software implementation at `0d1e71f68987dfa762c1ac6d9528451a4121ea91`. Integrated qualification, physical performance and public deployment readiness remain subject to their existing gates. See the [independent approval record](../evidence/phase4b/2026-11-30-independent-approval.md).

## Context

The v1 peer channel carries the handshake and Local Sync traffic. Phase 4B adds authenticated plain-text chat and fixed reactions. The same browser connection must preserve host authority, current readiness ownership and bounded recovery under loaded arrivals.

## Decision

- Pair strict signaling and peer envelopes at version 2. The browser and service use `/v2/signaling`. The retired `/v1/signaling` upgrade returns HTTP 426 before membership allocation. A sequenced v2 unsupported-protocol error or a typed mismatched envelope is terminal. An opaque browser upgrade failure retains the ordinary opening or bounded resume policy.
- Preserve existing non-social payloads and decoded-field validation. Canonical CHAT and REACTION use the exact frozen JSON order and UTF-8/Unicode rules. Both directions share the single ordered, reliable control stream and its existing sequence. Canonical parsing, live context, handshake and role checks precede domain dispatch.
- Keep the 1,024-byte transport cap and the 32/8 aggregate receive limit. Social uses independent outgoing and incoming shared buckets at 3/2 and family buckets at 2/1. The sender observes an empty native queue before direct handoff. Soft receive drops charge aggregate, advance sequence, and preserve playback and readiness.
- The first non-version peer policy failure may use bounded fresh recovery. The next in the same verified pair ends local membership. Confirmed version mismatch terminates immediately. Ordinary native and network failures retain their original recovery classification.
- Keep a browser-local FIFO of 50 messages and 16,000 decoded UTF-8 bytes. Keep at most three active 1,500 ms reactions with one timer. Identical authenticated pair membership permits bounded local chat retention through fresh-peer recovery. A new pair starts empty. Local handoff has no receipt semantics.

## Alternatives considered

Two data channels or streams could reduce per-stream blocking. They would still share SCTP association congestion and require revisiting channel authentication, ordering, aggregate accounting and teardown. A rollback or deployment with mixed versions would require extra compatibility state. A WebSocket relay would introduce a second message route and disclose social data to signaling.

## Consequences and rollout

An empty `bufferedAmount` observation covers browser-reported app bytes. SCTP and DTLS may still have in-flight or retransmitted data, and callbacks may arrive in bursts. If loaded qualification fails, independent review must revisit the transport choice before any separate-stream change.

Drain or end rooms before matching client assets, service and route are deployed. Revalidate HTML on cutover. Rollback drains v2 before restoring a matched v1 release. The room store is ephemeral and each deployment starts fresh. See [deployment](../DEPLOYMENT.md#coordinated-protocol-cutover).

Phase 4C presentation, combined privacy and diagnostics, approved public TLS ingress, exact integrated software checks and physical qualification remain prerequisites. See [Phase 4B implementation](../PHASE4B_IMPLEMENTATION.md).
