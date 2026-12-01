# Phase 4 qualification instrumentation

This directory is an external instrument. The application and signaling distributions have no import or route into it. The private rehearsal starts signaling and preview only on loopback and owns disposable browser processes. The application bundle and service worker are the ordinary production artifacts. The separate observer is installed through browser automation after navigation and before room creation. [Readiness and operator procedures](../../../docs/PHASE4D_QUALIFICATION_READINESS.md)

## Local usage

From the repository root:

```sh
DRIFTLESS_BUILD_REVISION="$(git rev-parse HEAD)" npm run build
node --test tools/qualification/phase4/*.test.mjs
DRIFTLESS_E2E_SIGNALING_PORT=8791 npx --no-install playwright test \
  -c tools/qualification/phase4/measurement.config.mjs --workers=1 --retries=0
node tools/qualification/phase4/rehearse.mjs \
  fixtures/local/synthetic-320x180-35m-h264-aac.mp4 \
  /private/tmp/driftless-phase4-private-run.json 60 Chromium
```

The first four arguments are the approved synthetic fixture, a new output file outside the repository, seconds per profile (1–120), and `Chromium` or installed `Chrome`. The output cannot replace prior evidence. Both profiles run in order with independent pairs, local file pickers, Ready, paired paused revision 1, host Play, ten seconds of warm-up and the five-second drain. A source check compares application inputs with the declared Git revision. The build check compares the HTML response and executed entry script obtained through CDP with the ordinary distribution. The manifest records the served worker, application distribution, tool and observer hashes. The private browser suite uses controlled timing and pressure to verify measurement against real production callbacks.

Pass `external_cdp` as the fifth argument after `Chromium` to run the combined private CDP fixture. The fixture launches and owns two disposable browsers on distinct loopback endpoints. The measurement attaches only to the designated application tab per browser, verifies the executed bundle before installing observers, and checks paired membership with a one-use, unexported proof. The collector and scorer are shared with the launched-browser mode. After cleanup it disconnects from both CDP endpoints and the fixture verifies browser and tab survival before tearing down its own processes.

## Workload and observation

The collector uses one Node monotonic clock. For a page clock reading `p` with collector bracket `[a,b]`, require `b−a ≤ 40 ms` and track offset `[p−b,p−a]`. Successive bounds overlap after applying the 10 ms allowance. The collector refreshes after eight seconds on its periodic observation lane and rejects a bracket past ten seconds from `a`. Page invocation requires the current bracket and an inclusive `[s+p−a+10,s+100+p−b−10]` interval, additionally clipped to the bracket's conservative expiry. Submissions target `s+35`, with one unresolved workload evaluation per role and strict one-attempt slots. An early page callback returns immediately. A blocked or late slot is recorded and cannot be retried.

The four row offsets are 100, 350, 600 and 850 ms for host CHAT, guest CHAT, host REACTION and guest REACTION. CHAT is 320 ASCII quotes. REACTION uses the frozen four-ID cycle. Only typed intents reach the product controller. A local native send that throws stays a local rejection. A native arrival alone establishes entry into the callback. Valid receipt requires current schema/context/sequence eligibility, aggregate admission and a classified social disposition. The observer compares views immediately before and after the unchanged callback. A new remote object establishes state dispatch even for repeated content and FIFO replacement. A current-family quota-counter increment establishes social quota refusal. Transient reaction suppression is separate. Production session loss for application rate exhaustion establishes aggregate refusal, with no valid receive or social quota charge assigned to that refusal.

Per row retain `scheduled = missed + attempted` and `attempted = local rejects + handoffs`. In the nominal profile, handoffs must equal valid receipts and dispatches, with zero quota drops, transient suppression and aggregate failures. The separate private pressure test expects defensive drops and does not enter the nominal accounting. The Phase 4D.4 full row floor is 1,782 of 1,800 independently for all four rows. The 60-second private readiness rehearsal requires at least 59 handoffs in every row. Other private lengths require one handoff per scheduled slot. The historical scorer and physical threshold remain unchanged. The physical qualification field is always GAP in this private serializer. The historical scorer independently returns the unchanged 30-minute duration failure on a shortened run.

## Cutoff, artifacts and cleanup

The scorer reads host and guest sequentially via the existing historical reader and uses the existing projector/scorer. A single sample can be outstanding. Observations use bounded role-specific lanes alongside the workload. Missing samples are retained as missing. An outer validator detects duplicate or mistimed slots. Periodic playback state is backed by bounded media events and current peer, Ready and authority observations. Pass-through pause, seek and host rate hooks bracket synchronous changes in the page clock. Native event timestamps establish event creation, and ambiguous media or lifecycle delivery remains GAP. Heartbeat gaps also leave continuity unverified. A brief pause, seek, host rate change or terminal peer change remains evidence even if a later sample is healthy. Signaling loss alone is not used as a playback observation. Missing event coverage or finalization is GAP. Native buffer samples are taken around send and observation polls, and the 32 KiB count is evidence-only.

The nominal drain is five seconds. The event-time bracket is assigned at observation, refreshed through the drain, and retained by the collector. T2 is fixed before the run. Both actual receipt and its resolved disposition must be at or before T2. A spanning interval is GAP and later resolution cannot repair incomplete delivery. After a 50 ms margin to prove the read occurs after T2, one immutable read per page retrieves cutoff-filtered evidence within 250 ms of T2. Delayed timers and responses do not restart that budget. Missing, unresolved or uncalibrated evidence remains GAP. Measured product failures retain FAIL.

The schema allowlists fields and suppresses raw frame/exception strings, device identifiers, addresses, credentials and paths. Sequence associations live only in bounded memory. Serialization is followed by exclusive finalization with a private mode file and SHA-256/byte count. Integrity hashes describe the bytes of the report, while correctness depends on source review and observed evidence.

On cleanup, restore native observers, remove listeners and release correlation state. A native receive wrapper already assigned to an open channel becomes pass-through after external disposal. A private rehearsal closes its own browser processes. A future physical collector must detach instrumentation and leave participants' browsers open. The approved scope for this checkpoint excludes connecting USB devices, starting public listeners and invoking the physical schedule.

## Future external collection

The collector accepts two browser page handles, so the scheduled and sampled paths use the same Node clock whether the pages are local or obtained over separate local CDP transports. Phase 4D.4 must supply a dedicated desktop CDP endpoint and a separately authorized Android USB forward, enforce unique selection per endpoint, validate the exact deployed application artifact, and install the observer before the normal create/join sequence. Follow the device preflight in the readiness record. The local-only `connectDedicatedPair` helper selects the exact page URL per endpoint and rejects ambiguity. Run `node tools/qualification/phase4/verify-cdp.mjs` to exercise both local CDP connections, duplicate-page rejection and survival of the browsers after detaching. The combined private application attachment is covered by the external CDP rehearsal. The operator-directed USB lifecycle and physical manifest remain later checkpoints. The rehearsal command has no operator endpoint, USB or public mode.
