# Architecture

## Status and Scope

This document describes the accepted high-level architecture for Driftless. It is a design baseline, not an implementation description. [PROJECT_STATE.md](../PROJECT_STATE.md) records the implementation and qualification status of each phase.

## System Context

```text
                      +-----------------------+
                      |   Signaling service   |
                      | room + negotiation    |
                      +-----------+-----------+
                                  |
                              HTTPS/WSS
                                  |
                   +--------------+--------------+
                   |                             |
          +--------v---------+          +--------v---------+
          | Host web client |          | Guest web client|
          | local media     |          | local/cache media|
          +--------+---------+          +--------+---------+
                   |                             |
                   +------ WebRTC session -------+
                          direct when possible
                          TURN relay if required
```

STUN assists peers in discovering viable network paths. TURN relays WebRTC traffic when a direct path cannot be established. A TURN path may carry both control and media-transfer traffic and must be observable in diagnostics because of its privacy, capacity, and cost implications.

## Planned Repository Responsibilities

| Area | Planned responsibility |
| --- | --- |
| `apps/web/` | React/Vite PWA, room UI, local media selection, HTML5 video integration, capability reporting |
| `services/signaling/` | Ephemeral room coordination and WebRTC offer/answer/ICE exchange |
| `packages/protocol/` | Versioned message definitions, validation, encoding boundaries, error taxonomy |
| `packages/sync-engine/` | Host-authoritative state, heartbeat processing, drift estimation and correction decisions |
| `packages/transfer-engine/` | Transfer planning, backpressure, chunk scheduling, reassembly, resume and integrity behavior |

These responsibilities remain the accepted target architecture. Current implementation, as recorded in [PROJECT_STATE.md](../PROJECT_STATE.md):

- `apps/web/` contains the Phase 1 production web foundation: the application shell, PWA foundation, and test tooling, plus the local media player — local file selection, browser-local object URL lifecycle, HTML5 video integration, reported media metadata, and playback, error, and reset behavior.
- `apps/web/` also contains the runtime capability-reporting foundation (Phase 1C): a local report of which browser API surfaces the page observes, for the current foundation and for later-phase prerequisites. It reports observations only. It derives no browser support status and no mode eligibility; mode gating, including the Progressive Watch runtime checks of media, codecs, storage, and protocol, is not implemented.
- Phase 1 — Application Foundation is closed with its exit gate passed; see [PHASE1_QUALIFICATION.md](PHASE1_QUALIFICATION.md). The qualification changed no architecture and no product code.
- `apps/web/src/features/room/` (Phase 2B) contains the room UI and the client side of signaling and WebRTC, layered so that React renders state and nothing else:

  ```text
  RoomPanel (React)  →  RoomController  →  SignalingClient  →  WebSocket (same origin, /v2/signaling)
                                         →  PeerSession      →  RTCPeerConnection + one RTCDataChannel
  ```

  The controller owns one room session. Its state keeps three things independent: room membership (idle, opening, in room, leaving), this participant's signaling connection (connected or reconnecting), and the peer — the other participant's signaling presence and the peer transport (negotiating, connecting, connected, recovering, failed). A room can therefore be in room, with signaling reconnecting and the peer data channel still connected. The signaling client validates every server message with the shared parser; one client is one socket with its own sequence space. The peer session performs the host-offer/guest-answer negotiation with trickle ICE, holds early remote candidates in a bounded queue, validates the single control channel, and runs the connection handshake bound to the room session ID; it is never repaired, only replaced. Each layer takes its browser APIs, including timers and Web Crypto, as injected interfaces, so its races are unit-tested with deterministic fakes. Nothing connects until the user creates or joins a room, and nothing is persisted.

  Phase 2C recovery lives in the controller, below React:

  ```text
  RoomController ── resume schedule (injected one-shot timers) ── SignalingClient (new socket per attempt)
        │                     └─ resume proof (Web Crypto, resumeProof.ts)
        └── PeerSession (replaced by a fresh one on failure)
  ```

  When signaling is lost, a connected peer session is kept and an unfinished negotiation is abandoned; a fresh socket authenticates by challenge and proof on a finite schedule, and the controller reconciles with the service's snapshot before sending anything else. When the peer transport fails, the session is discarded and a fresh negotiation, peer connection, and channel replace it — the guest asks, the host offers — within a bounded run of negotiations that restarts whenever one is mutually established (Phase 3 recovery hardening, below). A page reload loses the in-memory resume secret and cannot resume.

  Phase 2D adds, in the same controller, the runtime ICE configuration and the connection diagnostics:

  ```text
  RoomController ── RTC_CONFIG_REQUEST / RTC_CONFIG (after admission) ── rtcConfig.ts (lifetime check, in memory)
        │                └─ each new PeerSession's configuration: build STUN + service STUN/TURN (+ relay policy in qualification builds)
        └── diagnostics: PeerSession.observe() + getStats() ── connectionStats.ts (DIRECT / TURN_RELAY / UNKNOWN)
                                                             └─ ConnectionDiagnosticsView (React, own subscription)
  ```

  Diagnostics are observational and browser-local: read on connect, after recovery, and on request, discarded with their peer connection, never sent anywhere, and never a cause of renegotiation.

- `packages/protocol/` (Phase 2A, extended in Phase 2B) contains the shared, transport-neutral contract implemented so far: the versioned JSON envelope, the client ↔ signaling room messages, the WebRTC negotiation messages and negotiation ID, the peer connection handshake, identifier formats, bounds counted in UTF-8 bytes, the signaling error vocabulary, and strict parsing. Phase 3 extends the implemented contract with Local Sync and recovery accounting. Social, transfer, and diagnostics message families remain conceptual. See [PROTOCOL.md](PROTOCOL.md).
- `services/signaling/` (Phase 2A, extended in Phase 2B and 2C) contains an ephemeral signaling service: Node's HTTP server, a `ws` WebSocket endpoint at `/v2/signaling`, a health endpoint, and an in-memory store of two-person rooms with room creation, invite-secret join, leave, and expiry. Room state is kept separate from the transport (socket → protocol parser → connection controller → room store). In Phase 2B it relays offer, answer, and ICE messages between the two members of a room; the room store decides legality and the recipient from membership and keeps only counters and flags. In Phase 2C a participant is a stable membership — identity, role, and a derived resume key — and a connection is only its current binding: an ordinary transport loss holds the membership for a bounded grace period, a new connection takes it over only by answering a one-time challenge, policy closures and leaves end it at once, WebSocket pings detect dead connections, and recovery offers replace a failed negotiation within a bounded budget. It has no persistence, parses no SDP, and never handles media; a restart loses every room.
- In production the client expects the signaling path on its own origin, so a deployment routes `/v2/signaling` to the service behind TLS. The development and preview servers forward the path to a loopback service. The expected deployment topology — TLS reverse proxy, loopback-bound service, coturn — is in [DEPLOYMENT.md](DEPLOYMENT.md); whether one existed for qualification is recorded in [PHASE2_QUALIFICATION.md](PHASE2_QUALIFICATION.md).
- In Phase 2D the service also issues each admitted member its ICE configuration: configured STUN servers, and TURN servers with a short-lived credential it derives from a secret shared with the TURN server ([ADR-0007](adr/0007-ephemeral-turn-credentials.md)). It is not a TURN server and relays no media.
- `packages/protocol/` gained, in Phase 2C, the session ID, resume secret, challenge, and proof formats, the canonical 76-byte resume proof input (no hashing; each endpoint uses platform crypto), the resume, presence, and recovery messages, and a pure base64url codec.
- `packages/sync-engine/` is initialized in Phase 3A for pure media identity/readiness logic. Phase 3B adds pure host-authoritative playback state and revisions; Phase 3C adds bounded clock estimation, projection and pure drift decisions. `packages/transfer-engine/` remains empty; media transfer and production Progressive Watch are not implemented. Reconnect and peer recovery exist only for signaling and the control data channel. The repository contains no STUN or TURN server; it contains the credential boundary and deployment guidance for one.
- The repository is a root npm workspace (`apps/*`, `packages/*`, `services/*`) with one root lockfile.

## Implemented Phase 3A responsibility split

```text
App-owned local File + local player metadata
    → LocalSyncController: File.slice(...).arrayBuffer(), Web Crypto, cancellation
    → sync-engine: canonical identity construction, pure readiness reducer/effects
    → PeerSession: shared parser, context binding, sequence, text control channel
```

`App` lifts the existing media reducer; one input and one File object serve the existing player and Local Sync. The native player's captured object URL is still released on replacement/clear and stale media events remain selection-bound. The player performs no application-level file read; the identity adapter intentionally performs a bounded sequential full-file read.

The engine has no React, DOM, network transport, or persistence. SHA-256 is injected; browser cryptography stays in the adapter. `PeerSession.sendApplicationMessage` supplies session/negotiation/participant context and rejects sends before handshake completion. Application callbacks are validated below React and detached at teardown. `RoomController` binds setup only to the current peer, preserves it on signaling-only recovery, and clears peer evidence/readiness on fresh transport replacement. No transfer engine is involved. Phase 3B adds playback authority below React as described next.

## Implemented Phase 3B responsibility split

```text
Local Sync readiness
    ↓
pure playback authority state (sync-engine)
    ↓
host playback controller → PeerSession → driftless-control
                                           ↓
                                  guest playback controller
                                           ↓
                                     HTMLVideoElement
```

`PlaybackSyncController` subscribes to readiness, attaches only the current selection's element through a controlled callback, and owns browser preparation/application and UI-facing state. `LocalMediaPlayer` retains File/object URL/media-element ownership. Replacement detaches the old playback attachment synchronously; captured stale callbacks and asynchronous completions cannot affect the new element. React only renders state and dispatches intent.

Host authority is checked in PeerSession outbound and inbound. Playback revisions order domain authority; the existing envelope sequence separately orders one authenticated transport stream. A baseline PAUSE revision 1 activates each Ready cycle. All three commands use the same application rate bucket as setup traffic. Loss of readiness pauses locally without an invalidated authority send; fresh peer recovery requires Ready again. Signaling-only recovery leaves a healthy channel and authority intact.

3B is event-driven only: baseline, Play, Pause, committed Seek, and end-of-media Pause. No timeupdate sends, polling, timing loop, heartbeat, delay compensation, acknowledgements, retries, or replay queue. Volume/mute are local preferences; their native UI is temporarily unavailable during authority. The host stays at 1×; Phase 3C permits only temporary guest correction rates.

## Implemented Phase 3C responsibility split

```text
host HTMLVideoElement
    ↓
authoritative playback snapshot
    ↓
SYNC heartbeat → guest monotonic observation → host bounded clock estimator
    ↓ next heartbeat with prior best estimate
expected host position in guest clock
    ↓
pure drift policy (sync-engine)
    ↓
guest-only playbackRate / internal seek correction
```

`ContinuousSyncController` owns the one host recursive timeout and invokes pure `SyncClock`, projection and drift policy. `PlaybackSyncController` retains discrete authority, browser media ownership checks and suppressed internal seeks. LocalSyncController routes SYNC separately from readiness and playback commands. React renders fixed conservative text and accessible host intent controls; it owns no timing logic or 2 Hz live announcements. The injectable browser boundary supplies rounded performance.now(), setTimeout and clearTimeout. Pure engine code reads only supplied numbers.

The same authenticated peer channel carries setup, command and SYNC traffic under unchanged size/rate bounds. Signaling is uninvolved. Four activation IDs guard the cycle before clock/revision logic; equal revision/mode is mandatory for correction, and SYNC never establishes or repairs authority. Observations influence only the estimate returned to that guest, never host media or Ready state. Timer callbacks use generation ownership; activation/element/channel loss resets the bounded state and restores guest 1×. Signaling-only reconnect preserves the healthy sync plane. No transfer engine, persistence or external dependency. See [3C implementation evidence](PHASE3C_IMPLEMENTATION.md).

## Implemented Phase 3 recovery hardening

The 2026-10-31 USB cellular qualification ran Local Sync between a Mac on Wi-Fi and an Android phone on cellular over a DIRECT peer path. Drift stayed far inside every bound, but the peer transport failed spontaneously three times, using the then lifetime budget of four negotiations, so the intentional cellular interruption could not be recovered; and the phone's authenticated signaling resume was refused while the service still held its dead socket, until the browser's retry schedule ran out. The evidence shows that the transport failed, not why; nothing here claims a cause for the mobile path drops. Recovery is hardened at three independent layers:

```text
signaling liveness       service WebSocket pings (5 s) → dead socket unbound within 10 s → grace starts
                         browser resume schedule (59.75 s, SESSION_UNAVAILABLE retryable) → authenticated resume
peer transport recovery  RTCPeerConnection `disconnected` → 5 s grace in PeerSession → same session continues
                         persistent disconnect / `failed` / channel closed → fresh PeerSession, fresh negotiation
                         fresh session `connected` (authenticated handshake) → both report RTC_ESTABLISHED
                         → service restarts the bounded run of negotiations without establishment
Local Sync heartbeat     SYNC on the peer data channel (500 ms), unchanged and independent of both
```

- **Transient disconnect, in place.** `PeerSession` gives a `disconnected` connection `PEER_DISCONNECT_GRACE_MS` (5 s) through one injected one-shot timer (the same `Timers` interface the controller uses). A return to `connected` cancels it; the session, negotiation, channel, handshake, Ready cycle, playback revision, and SYNC heartbeat all continue, and nothing is sent on signaling. The timer is cancelled on recovery, failure, channel close or error, owner close, teardown, and replacement, and a captured callback checks both its own identity and the connection it was armed for, so a stale one is powerless. `failed`, a closed connection, and a closed or failed control channel are not delayed. There is no ICE restart and no renegotiation inside a session.
- **Persistent failure, fresh session.** A disconnect that outlasts the grace fails the session once as `connection_lost` (with the fixed detail `disconnect_timeout`), and the existing fresh-peer recovery follows: Local Sync deactivates, both players pause, guest correction returns to 1×, Ready resets, matching media is reannounced, explicit Ready is required, a new PAUSE revision 1 baseline and SYNC sequence 1 with no clock estimate follow, and explicit host Play is required.
- **Consecutive, not lifetime, budget.** The service counts negotiations started since both participants last reported one established, at most `MAX_NEGOTIATIONS_WITHOUT_ESTABLISHMENT` (4). Each participant reports its own current session with `RTC_ESTABLISHED` once that session is Driftless `connected` (both `PEER_HELLO` and `PEER_READY` crossed the authenticated channel), and resends an unacknowledged report after each signaling resume while that session survives. When both roles' reports for the active negotiation are recorded, the count restarts at 1, so a long-lived room can recover indefinitely while a run of failed recoveries is still refused after four. The service keeps only a fixed-size ring of recent negotiation IDs and two establishment flags for the active negotiation; the browser mirrors the count only to stop where the service would refuse, and follows any recovery offer the service relays. Establishment reporting is recovery accounting only and never touches Local Sync state.
- **Stale mobile sockets.** The service's default ping interval is 5 s, so a silently dead socket is unbound within two intervals, and only then does the reconnect grace start. The browser's resume schedule (0, 0.25, 0.5, 1, 2 s, then 4 s steps; 19 attempts, 59.75 s of delays, each attempt bounded at 5 s) treats `SESSION_UNAVAILABLE` as retryable while it lasts. A live, responsive binding is never taken over, even with a valid resume proof.
- **Diagnostics.** Browser-local fixed tokens and counts per membership: transient disconnects recovered in place, peer sessions lost, the last loss (`PeerFailure` plus `disconnect_timeout` / `failed` / `closed`), the last lost session's path class (DIRECT, TURN_RELAY, UNKNOWN), and whether recovery stopped at its bound. No candidate, address, SDP, filename, or browser error text.

Signaling-only loss is unchanged: a healthy data channel keeps Local Sync, playback, Ready identities, revision, and SYNC running while signaling resumes. Signaling-only recovery has automated evidence. The 2026-11-29 physical requalification passed with fresh-peer recovery after a cellular outage. See the [Phase 3 qualification record](PHASE3_QUALIFICATION.md#final-usb-cellular-requalification--2026-11-29).

## Phase 4C room presentation

RoomController projects trusted room state independently from the active Local Sync controller. The social view consumes typed intents and one bounded current subscription. The composer owns a single draft across temporary interruptions. Terminal peer changes and pair departure fence the previous view. Diagnostics observe the current generation with single-flight statistics and a fixed 24-field clipboard report. [Phase 4C implementation](PHASE4C_IMPLEMENTATION.md)

## Web Client Components

```text
+----------------------------------------------------------+
| Web client                                               |
|                                                          |
|  Room/session UI         Capability detection            |
|          |                       |                       |
|          +------------+----------+                       |
|                       |                                  |
|               Protocol adapter                           |
|                /      |      \                            |
|     Signaling plane  Sync plane  Media transfer plane    |
|                         |               |                |
|                 Sync engine       Transfer engine        |
|                         |               |                |
|                 Local player      Buffer manager         |
|                         |               |                |
|                         +---- HTML5 video                |
|                                         |                |
|                                  Cache/storage           |
+----------------------------------------------------------+
```

- **Local media player:** owns the browser media element integration, local file binding, playback observations, and authorized control application.
- **Synchronization engine:** models authoritative playback state, sequences commands, estimates drift, and recommends correction. It does not move media bytes.
- **Transfer engine:** schedules, sends, receives, acknowledges, verifies, and resumes media data. It does not decide shared playback state.
- **Buffer manager:** tracks playable media ranges and requests work needed for startup, continuous playback, or a seek.
- **Cache/storage:** retains eligible received data under an explicit lifecycle. OPFS is one candidate and not yet selected.
- **Protocol package:** provides shared, versioned message contracts and validation across client and signaling boundaries.

## Logical Planes

### Signaling Plane

The signaling plane establishes a room and exchanges the information required to create a WebRTC connection. It may carry ephemeral presence and negotiation state. It must not become the routine path for playback control or media and must not permanently store media.

Typical responsibilities:

- Room creation, join authorization, expiry, and participant-limit enforcement.
- WebRTC session descriptions and ICE candidates.
- Minimal connection lifecycle coordination.
- Abuse controls and bounded diagnostics.

### Synchronization Plane

The synchronization plane carries readiness, play, pause, seek, and synchronization heartbeats. PeerSession also delivers validated chat and reaction projections to the browser-only SocialController. RoomController owns the authenticated pair and its policy-failure allowance. The host is the initial authoritative playback source. This plane must function for Local Sync without enabling the media transfer plane.

### Media Transfer Plane

The planned media transfer plane is exclusive to Progressive Watch. It will carry metadata, bounded binary chunks, acknowledgements, buffer state, integrity information, cancellation, and recovery state. It coordinates with the buffer manager but remains separate from playback authority.

Separation is mandatory: congestion, cancellation, or failure in media transfer must not silently redefine host authority; a signaling reconnect must not imply media completion; and Local Sync must not activate file-transfer behavior.

## Host and Guest Roles

The **host** creates or owns the room's authoritative session, selects the shared playback state, and issues sequenced playback changes. In Progressive Watch, the host also supplies the compatible local media.

The **guest** joins using an authorized invite, reports readiness and local observations, applies accepted host commands, and reports buffer state when receiving media.

Roles are protocol responsibilities, not trust guarantees. Both clients validate all peer input. Host migration after disconnection remains an open design question for later phases.

## Media Modes

### Mode A - Local Sync

Both participants bind matching local media. A media fingerprint or other identity evidence is exchanged, but media bytes are not. The synchronization plane operates independently of transfer components.

### Mode B - Progressive Watch

The host inspects a local file for target compatibility, parses and segments suitable MP4 media, fragments segments into transport units, and sends them over a data channel. The guest reassembles and verifies data, caches it according to policy, makes complete media segments available to MSE, and plays through HTML5 video. See [MEDIA_PIPELINE.md](MEDIA_PIPELINE.md).

Progressive Watch is enabled only when runtime checks establish the required browser, codec, storage, and media-structure capabilities.

## Direct P2P and TURN Relay

The preferred path is a direct WebRTC connection because it avoids backend media custody and reduces service bandwidth. Direct connectivity cannot be guaranteed across NATs, firewalls, enterprise networks, or mobile carriers.

TURN is the compatibility fallback. WebRTC remains encrypted in transit, but relay operators handle traffic and metadata at the network layer, and relayed media consumes service bandwidth. Driftless detects and reports the selected candidate path in browser-local diagnostics that expose candidate types but no addresses (Phase 2D). TURN credentials are short-lived and derived by the signaling service with the provider-neutral TURN REST scheme; the recommended deployment is self-hosted coturn ([ADR-0007](adr/0007-ephemeral-turn-credentials.md)), and no commercial provider has been selected.

## Why Peer-to-Peer First

- It aligns media custody with the participants rather than the application backend.
- It permits Local Sync with minimal exchanged data.
- It can reduce centralized bandwidth and storage requirements.
- It provides browser-native encrypted transport and NAT traversal mechanisms.
- It keeps a later backend from becoming a default media repository.

The choice has costs: connectivity variability, TURN exposure, browser constraints, sender uplink requirements, and more complex recovery. Phase gates exist to determine whether those costs are acceptable.

## Major Failure Scenarios

| Scenario | Expected architectural response |
| --- | --- |
| Signaling service unavailable | Existing peer sessions may continue where possible; new negotiation and reconnect are unavailable. Do not route media through signaling as a workaround. (Phase 2C: a working data channel survives a signaling outage while the browser resumes on a bounded schedule; a service restart cannot be resumed, and the browser ends the room after its schedule.) |
| Direct connection fails | Attempt configured TURN fallback; report whether relay is used. (Phase 2D: TURN servers from the service's configuration are offered to every peer connection with ICE policy `all`; diagnostics report the selected path.) |
| TURN unavailable or unaffordable | Fail connection or Progressive Watch clearly; do not claim P2P succeeded. |
| Peer disconnects temporarily | Preserve bounded resumable state, renegotiate as needed, and reconcile authority before resuming. (Phase 2C: signaling membership is held for a bounded grace period and resumed by proof; a failed transport is replaced by a fresh negotiation; both reconcile with the service's snapshot. Phase 3 recovery hardening: a `disconnected` peer connection is given a 5-second grace in place, and the negotiation budget restarts after every mutually established session.) |
| Host disconnects permanently | Pause safely. When the host membership ends, the room closes and its invite becomes invalid. The service never promotes the guest. See the [room rules](PROTOCOL.md#room-rules). |
| Local files do not match | Block synchronized start for Local Sync and present mismatch details that do not disclose paths. |
| Unsupported media or codec | Reject Progressive Watch before transfer where possible and retain Local Sync as an independent option. |
| Data channel congestion | Apply backpressure and prioritize playback-critical data; never enqueue unbounded bytes. |
| Missing, duplicated, or reordered data | Reassemble by validated identifiers, request missing data, and verify integrity before use. |
| Buffer underrun | Pause or surface buffering state, then prioritize the next playable range. |
| Seek outside buffered range | Reprioritize required media segments and cancel or defer obsolete low-priority work. |
| Storage quota pressure | Stop or evict according to an explicit policy; never assume multi-GB capacity. |
| Malicious or malformed peer data | Enforce schemas and resource bounds, reject invalid state transitions, and close unsafe sessions. |
| Browser backgrounding | Detect lifecycle effects, reconcile on return, and avoid promising uninterrupted mobile behavior before tests. |

## Unresolved Design Areas

Phase 0 supplied controlled desktop evidence for fragmentation, bounded data-channel transfer, MSE, OPFS, and parts of multi-GB resource behavior; see the [Phase 0 results](../spikes/phase0/). The November Local Sync qualification covers reconnect on one direct path. Broader physical Android, network and browser coverage, public TURN, physical-device fingerprinting cost, and production parameter choices still need evidence. These choices are intentionally not frozen here.
