// Serialized as a single function for an operator-owned Playwright/CDP page.
// This module is never imported by the application.
export function installObserver(contract) {
  const key = '__driftlessPhase4Measurement';
  if (Object.hasOwn(window, key)) throw new Error('Duplicate qualification observer.');

  const prototype = RTCDataChannel.prototype;
  const send = prototype.send;
  const delivery = Object.getOwnPropertyDescriptor(prototype, 'onmessage');
  if (!delivery?.configurable || !delivery.set || !delivery.get)
    throw new Error('Native receive boundary unavailable.');

  const channels = new WeakMap();
  let controller;
  let activeChannel;
  let video;
  let armed;
  let inIntent;
  let ownerChanges = 0;
  let hostPlay = false;
  let authorizedBaseline = false;
  let lastRevision;
  let clockReading;
  let pageClock;
  let previousClock;
  let sealed;
  let stopObserving;
  let overflow = 0;
  let observerErrors = 0;
  let peak = 0;
  let bufferReads = 0;
  let bufferOver = 0;
  const receipts = [];
  const anomalies = [];
  const mediaEvents = [];
  const detach = [];
  let disposed = false;
  let readSequence = 0;
  let checkHeartbeat;
  let checkUnresolvedContinuity;

  function observeSafely(operation) {
    try {
      return operation();
    } catch {
      if (stamp(performance.now())) observerErrors = Math.min(65535, observerErrors + 1);
      return undefined;
    }
  }

  function boundedPush(list, entry, maximum) {
    if (list.length >= maximum) overflow = Math.min(65535, overflow + 1);
    else list.push(entry);
  }

  function anomaly(kind, at = performance.now()) {
    const observation = stamp(at);
    if (observation) boundedPush(anomalies, { kind, ...observation }, 128);
  }

  // Select the applicable bracket at the event boundary, before a later
  // calibration or collector read can influence the attribution.
  function bounds(first, last, clock) {
    if (!clock) return null;
    const lower = first - (clock.p - clock.a) - 10;
    const upper = last - (clock.p - clock.b) + 10;
    return lower >= clock.a && upper <= clock.a + 10000 ? [lower, upper] : null;
  }

  function stamp(first, last = first) {
    if (!armed || disposed || sealed) return null;
    const clock = [pageClock, previousClock].find((candidate) => bounds(first, last, candidate));
    const eventBounds = bounds(first, last, clock);
    if (eventBounds?.[0] > armed.window.t2) return null;
    return { first, last, clock: clock?.a ?? null };
  }

  function frame(data) {
    if (typeof data !== 'string' || data.length > 4096) return null;
    const { protocolVersion, type, sequence, payload } = JSON.parse(data);
    if (!payload || !Number.isSafeInteger(sequence) || typeof type !== 'string') return null;
    return { protocolVersion, type, sequence, payload };
  }

  function channelInfo(channel) {
    let info = channels.get(channel);
    if (!info) {
      info = { outbound: null, inbound: null };
      channels.set(channel, info);
    }
    return info;
  }

  function observeHello(channel, message, direction) {
    if (message?.type !== 'PEER_READY' || message.protocolVersion !== 2) return;
    const { sessionId, negotiationId, senderId, recipientId } = message.payload;
    channelInfo(channel)[direction] ??= { sessionId, negotiationId, senderId, recipientId };
    const { inbound, outbound } = channelInfo(channel);
    if (
      !inbound ||
      !outbound ||
      inbound.sessionId !== outbound.sessionId ||
      inbound.negotiationId !== outbound.negotiationId ||
      inbound.senderId !== outbound.recipientId ||
      inbound.recipientId !== outbound.senderId
    )
      return;
    if (activeChannel !== channel) {
      activeChannel = channel;
      ownerChanges++;
      if (armed) anomaly('owner');
    }
  }

  function currentContext(channel, message, direction) {
    const context = channels.get(channel)?.[direction];
    return Boolean(
      context &&
      message?.protocolVersion === 2 &&
      ['sessionId', 'negotiationId', 'senderId', 'recipientId'].every(
        (field) => context[field] === message.payload[field],
      ),
    );
  }

  function isSocial(message) {
    return message?.type === 'CHAT' || message?.type === 'REACTION';
  }

  function readBuffer(channel) {
    const count = channel.bufferedAmount;
    const observation = stamp(performance.now());
    if (observation && observation.clock !== null && Number.isSafeInteger(count) && count >= 0) {
      const clock = [pageClock, previousClock].find((item) => item?.a === observation.clock);
      if (bounds(observation.first, observation.last, clock)[1] > armed.window.t2) return;
      bufferReads++;
      peak = Math.max(peak, count);
      if (count > 32768) bufferOver++;
    }
  }

  function observeSend(channel, data, succeeded) {
    if (armed && typeof data !== 'string') anomaly('binary');
    if (activeChannel === channel) readBuffer(channel);
    const message = frame(data);
    if (succeeded) observeHello(channel, message, 'outbound');
    if (activeChannel === channel && currentContext(channel, message, 'outbound')) {
      const role = controller?.getState().role;
      if (['PLAY', 'PAUSE', 'SEEK'].includes(message.type)) {
        if (role !== 'host') anomaly('guest_authority');
        if (message.type === 'PLAY' && role === 'host' && succeeded) hostPlay = true;
        if (armed) anomaly('playback_command');
      }
    }
    if (isSocial(message)) {
      if (
        !inIntent ||
        inIntent.family !== message.type ||
        activeChannel !== channel ||
        !currentContext(channel, message, 'outbound')
      ) {
        anomaly('unexplained_send');
        return;
      }
      inIntent.nativeCalls++;
      if (succeeded) {
        inIntent.sequence = message.sequence;
        inIntent.bytes = new TextEncoder().encode(data).length;
      }
    }
  }

  function observedSend(data) {
    if (!disposed && this === activeChannel) observeSafely(() => readBuffer(this));
    let result;
    try {
      result = Reflect.apply(send, this, arguments);
    } catch (error) {
      if (!disposed) observeSafely(() => observeSend(this, data, false));
      throw error;
    }
    if (!disposed) observeSafely(() => observeSend(this, data, true));
    return result;
  }

  function observeReceive(channel, data, before, first) {
    if (armed && typeof data !== 'string') anomaly('binary', first);
    let message;
    try {
      message = frame(data);
    } catch {
      if (before) anomaly('invalid_receive', first);
      return;
    }
    observeHello(channel, message, 'inbound');
    if (!before) return;
    const afterLoss = controller.getDiagnostics().recovery;
    const aggregate =
      afterLoss.sessionsLost === before.losses + 1 &&
      afterLoss.lastLoss?.failure === 'application_rate_limit';
    if (!message) {
      anomaly('invalid_receive', first);
      return;
    }
    if (!currentContext(channel, message, 'inbound')) {
      if (isSocial(message)) anomaly('unexpected_context', first);
      return;
    }
    const info = channelInfo(channel);
    if (message.sequence <= (info.lastInbound ?? -1)) {
      anomaly('duplicate_receive', first);
      return;
    }
    info.lastInbound = message.sequence;
    if (
      afterLoss.sessionsLost === before.losses + 1 &&
      ['peer_protocol', 'unsupported_protocol'].includes(afterLoss.lastLoss?.failure)
    ) {
      anomaly('invalid_receive', first);
      return;
    }
    if (aggregate && !isSocial(message)) {
      anomaly('aggregate_refused', first);
      return;
    }
    if (!isSocial(message)) return;
    const after = controller.getSocialView();
    const family = message.type;
    const previousList = family === 'CHAT' ? before.social.history : before.social.reactions;
    const currentList = family === 'CHAT' ? after.history : after.reactions;
    const tail = currentList.at(-1);
    const dispatched = tail?.direction === 'remote' && !previousList.includes(tail);
    const dropped = after.quotaDrops[family] === before.social.quotaDrops[family] + 1;
    if (!aggregate && (before.social.pairGeneration !== after.pairGeneration || !ownsRun())) {
      anomaly('owner', first);
      return;
    }
    const suppressed =
      family === 'REACTION' &&
      before.social.interrupted &&
      !dispatched &&
      !dropped &&
      afterLoss.sessionsLost === before.losses;
    const disposition = aggregate
      ? 'aggregate_refused'
      : dispatched
        ? 'dispatched'
        : dropped
          ? 'quota_dropped'
          : suppressed
            ? 'interrupted'
            : null;
    if (!disposition || Number(aggregate) + Number(dispatched) + Number(dropped) > 1) {
      // No inference of valid receipt from a native event with neither outcome.
      anomaly('unattributed_receive', first);
      return;
    }
    const observation = stamp(first, performance.now());
    if (!observation) return;
    boundedPush(
      receipts,
      {
        family,
        sequence: message.sequence,
        disposition,
        ...observation,
      },
      armed.window.seconds * 2,
    );
  }

  function observedSet(listener) {
    if (typeof listener !== 'function') return delivery.set.call(this, listener);
    const channel = this;
    const wrapped = function (event) {
      if (disposed) return Reflect.apply(listener, this, arguments);
      const first = performance.now();
      const before =
        armed && !sealed && channel === activeChannel
          ? observeSafely(() =>
              ownsRun()
                ? {
                    social: controller.getSocialView(),
                    losses: controller.getDiagnostics().recovery.sessionsLost,
                  }
                : undefined,
            )
          : undefined;
      const result = Reflect.apply(listener, this, arguments);
      observeSafely(() => observeReceive(channel, event.data, before, first));
      return result;
    };
    return delivery.set.call(channel, wrapped);
  }

  prototype.send = observedSend;
  Object.defineProperty(prototype, 'onmessage', { ...delivery, set: observedSet });

  function ownsRun() {
    const current = controller.getState();
    const sync = controller.localSync.getState();
    return (
      armed.channel === activeChannel &&
      current.phase === 'in-room' &&
      current.participantId === armed.participant &&
      current.peer?.participantId === armed.peer &&
      controller.getSocialView().pairGeneration === armed.pair &&
      sync.localReadinessId === armed.localReady &&
      sync.remoteReadinessId === armed.remoteReady
    );
  }

  function getController() {
    const room = document.querySelector('section[aria-labelledby="room-heading"]');
    if (!room) throw new Error('Room view unavailable.');
    const keys = Object.keys(room).filter((name) => name.startsWith('__reactFiber$'));
    if (keys.length !== 1) throw new Error('Room controller owner unavailable.');
    let fiber = room[keys[0]];
    for (let i = 0; i < 32 && fiber; i++, fiber = fiber.return) {
      const candidate = fiber.memoizedProps?.controller;
      if (
        typeof candidate?.getRoomView === 'function' &&
        typeof candidate?.getSocialView === 'function' &&
        typeof candidate?.social?.sendChat === 'function'
      )
        return candidate;
    }
    throw new Error('Room controller owner unavailable.');
  }

  function state() {
    controller ??= getController();
    const room = controller.getState();
    const sync = controller.localSync.getState();
    const diag = controller.getDiagnostics();
    const native = activeChannel;
    const currentPeer = Boolean(
      native &&
      channelInfo(native).outbound?.senderId === room.participantId &&
      channelInfo(native).outbound?.recipientId === room.peer?.participantId,
    );
    const videoCount = document.querySelectorAll('video').length;
    const player = videoCount === 1 ? document.querySelector('video') : undefined;
    return {
      role: room.role ?? null,
      build:
        Array.from(document.querySelectorAll('dt')).find((node) => node.textContent === 'Build')
          ?.nextElementSibling?.textContent ?? null,
      status: document.querySelector('[aria-label="Room connection status"]')?.textContent ?? null,
      inRoom: room.phase === 'in-room',
      signaling: room.signaling === 'connected' && room.peer?.signaling === 'connected',
      authenticated: room.peer?.connection === 'connected' && currentPeer,
      protocol: currentPeer ? 2 : null,
      owner: currentPeer && controller.canPresentRoom(),
      currentPeer,
      usable:
        native?.readyState === 'open' &&
        native.label === 'driftless-control' &&
        native.ordered &&
        native.maxPacketLifeTime === null &&
        native.maxRetransmits === null &&
        sync.connected &&
        controller.getSocialView().available &&
        diag.dataChannel === 'open',
      videoCount,
      foreground: document.visibilityState === 'visible',
      localFile: Boolean(player?.currentSrc.startsWith('blob:')),
      mediaMatched: sync.peerMatched,
      mediaReady: sync.local?.playback === 'ready' && player?.readyState >= 2,
      mediaError: Boolean(player?.error),
      ready: sync.localReady && sync.remoteReady,
      readyOwnership: Boolean(sync.localReadinessId && sync.remoteReadinessId),
      pausedBaseline: authorizedBaseline,
      hostPlay:
        room.role === 'host'
          ? hostPlay
          : controller.localSync.playback.getState().authority.mode === 'playing',
      playing: Boolean(player && !player.paused && !player.ended),
      rate: player?.playbackRate ?? null,
      peerLosses: diag.recovery.sessionsLost,
      peerFailure: diag.recovery.lastLoss?.failure ?? null,
      ownerChanges,
    };
  }

  function baseline() {
    const observation = state();
    const authority = controller.localSync.playback.getState().authority;
    if (
      authority.active &&
      authority.revision === 1 &&
      authority.mode === 'paused' &&
      observation.ready &&
      observation.readyOwnership &&
      observation.mediaMatched &&
      observation.authenticated &&
      !observation.playing &&
      document.querySelector('video')?.paused === true
    )
      authorizedBaseline = true;
    return authorizedBaseline;
  }

  function pristine() {
    controller ??= getController();
    return controller.getState().phase === 'idle' && !activeChannel && !armed;
  }

  async function pairProof(challenge) {
    const { usable, authenticated, role } = state();
    if (!usable || !authenticated || !/^[\da-f]{32}$/.test(challenge)) return null;
    const { sessionId, negotiationId, senderId, recipientId } = channelInfo(activeChannel).outbound;
    const members = role === 'host' ? [senderId, recipientId] : [recipientId, senderId];
    const fields = [sessionId, negotiationId, ...members];
    if (fields.some((value) => typeof value !== 'string' || !value.length || value.length > 64))
      return null;
    const proof = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify([challenge, ...fields])),
    );
    return Array.from(new Uint8Array(proof), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function arm(window) {
    if (
      armed ||
      !Number.isSafeInteger(window.t0) ||
      window.t0 % 1000 !== 0 ||
      !Number.isInteger(window.seconds) ||
      window.seconds < 1 ||
      window.seconds > 1800 ||
      window.t1 !== window.t0 + window.seconds * 1000 ||
      window.t2 !== window.t1 + 5000 ||
      !authorizedBaseline ||
      !state().playing
    )
      return false;
    const room = controller.getState();
    const sync = controller.localSync.getState();
    video = document.querySelector('video');
    armed = {
      window,
      channel: activeChannel,
      ready: sync.localReadinessId && sync.remoteReadinessId,
      localReady: sync.localReadinessId,
      remoteReady: sync.remoteReadinessId,
      participant: room.participantId,
      peer: room.peer?.participantId,
      pair: controller.getSocialView().pairGeneration,
      role: room.role,
      lastSlot: -1,
    };
    let peerWasHealthy = true;
    const readContinuity = () => {
      const peerHealthy = controller.getState().peer?.connection === 'connected';
      if (peerWasHealthy && !peerHealthy) anomaly('peer_interruption');
      peerWasHealthy = peerHealthy;
      if (!ownsRun()) anomaly('owner');
      const playback = controller.localSync.playback.getState().authority;
      if (playback.revision !== lastRevision) anomaly('revision');
      lastRevision = playback.revision;
    };
    lastRevision = controller.localSync.playback.getState().authority.revision;
    stopObserving = [
      controller.subscribe(readContinuity),
      controller.localSync.subscribe(readContinuity),
      controller.localSync.playback.subscribe(readContinuity),
    ];
    const player = video;
    const nativeMedia = globalThis.HTMLMediaElement?.prototype;
    const pending = new Map();
    const lastWitness = new Map();
    const record = (kind, first, last = first, rate) => {
      const observation = stamp(first, last);
      if (observation) boundedPush(mediaEvents, { kind, rate, ...observation }, 128);
    };
    const witnessed = (kind, first, rate) => {
      const count = pending.get(kind) ?? 0;
      if (count === 128) observerErrors = Math.min(65535, observerErrors + 1);
      else pending.set(kind, count + 1);
      const last = performance.now();
      const clock = [pageClock, previousClock].find((item) => bounds(first, last, item));
      lastWitness.set(kind, bounds(first, last, clock));
      if (kind !== 'ratechange' || rate !== 1) record(kind, first, last, rate);
    };
    const wrap = (name, change) => {
      const native = nativeMedia?.[name];
      if (typeof native !== 'function' || Object.hasOwn(player, name)) return;
      Object.defineProperty(player, name, {
        configurable: true,
        writable: true,
        value(...args) {
          const first = performance.now();
          const wasPaused = player.paused;
          const result = Reflect.apply(native, this, args);
          if (this === player && !disposed && !sealed)
            observeSafely(() => change(first, wasPaused));
          return result;
        },
      });
      detach.push(() => Reflect.deleteProperty(player, name));
    };
    wrap('pause', (first, wasPaused) => {
      if (!wasPaused && player.paused) witnessed('pause', first);
    });
    wrap('fastSeek', (first) => {
      if (player.seeking) witnessed('seeking', first);
    });
    const wrapSetter = (name, change) => {
      const field = Object.getOwnPropertyDescriptor(nativeMedia ?? {}, name);
      if (!field?.get || !field.set || Object.hasOwn(player, name)) return;
      Object.defineProperty(player, name, {
        configurable: true,
        get: field.get,
        set(value) {
          const first = performance.now();
          const before = this === player ? field.get.call(player) : undefined;
          Reflect.apply(field.set, this, [value]);
          if (this === player && !disposed && !sealed)
            observeSafely(() => change(first, before, field.get.call(player)));
        },
      });
      detach.push(() => Reflect.deleteProperty(player, name));
    };
    wrapSetter('currentTime', (first) => {
      if (player.seeking) witnessed('seeking', first);
    });
    if (room.role === 'host')
      wrapSetter('playbackRate', (first, before, after) => {
        if (before !== after) witnessed('ratechange', first, after);
      });

    const listen = (target, kinds) => {
      for (const kind of kinds) {
        const receive = (event) => {
          if (disposed || sealed || (kind === 'ratechange' && room.role !== 'host')) return;
          const now = performance.now();
          const clock = [pageClock, previousClock].find((item) => bounds(now, now, item));
          const callback = bounds(now, now, clock);
          const time = event.timeStamp;
          const sameClock = Number.isFinite(time) && time >= 0 && time <= now + 1;
          if (event.isTrusted && sameClock && pending.get(kind)) {
            pending.set(kind, pending.get(kind) - 1);
            return;
          }
          if (callback?.[1] < window.t0) return;
          // Event.timeStamp identifies creation. A task can create the event
          // after the transition, so it is not a lower bound for attribution.
          const adverseState =
            (kind === 'pause' && player.paused) ||
            (kind === 'seeking' && player.seeking) ||
            (kind === 'error' && player.error) ||
            (kind === 'ended' && player.ended) ||
            (kind === 'waiting' && player.readyState < 3) ||
            (kind === 'emptied' && player.readyState === 0) ||
            (kind === 'ratechange' && player.playbackRate !== 1) ||
            (kind === 'visibilitychange' && document.visibilityState !== 'visible') ||
            kind === 'freeze' ||
            kind === 'pagehide';
          if (
            adverseState &&
            sameClock &&
            callback?.[0] >= window.t0 &&
            callback?.[1] <= window.t2
          ) {
            record(kind, now, now, player.playbackRate);
          } else {
            boundedPush(
              mediaEvents,
              { kind, first: now, last: now, clock: null, uncertain: true },
              128,
            );
          }
        };
        target.addEventListener(kind, receive);
        detach.push(() => target.removeEventListener(kind, receive));
      }
    };
    listen(video, [
      'pause',
      'playing',
      'seeking',
      'ended',
      'error',
      'emptied',
      'ratechange',
      'waiting',
    ]);
    listen(document, ['visibilitychange', 'freeze']);
    listen(globalThis, ['pagehide']);
    checkUnresolvedContinuity = (at) => {
      // A post-cutoff snapshot cannot prove a pre-cutoff fault. It can expose
      // an adverse state for which the occurrence is still unobserved.
      const unresolved = [
        ['pause', player.paused],
        ['seeking', player.seeking],
        ['ended', player.ended],
        ['error', player.error],
        ['visibilitychange', document.visibilityState !== 'visible'],
        ['ratechange', room.role === 'host' && player.playbackRate !== 1],
      ].some(([kind, state]) => state && !lastWitness.get(kind));
      if (unresolved)
        boundedPush(
          mediaEvents,
          { kind: 'unresolved_state', first: at, last: at, clock: null, uncertain: true },
          128,
        );
    };
    if (typeof globalThis.setInterval === 'function') {
      let last = performance.now();
      checkHeartbeat = () => {
        if (disposed || sealed) return;
        const now = performance.now();
        if (now - last > 500) record('heartbeat_gap', last, now);
        last = now;
      };
      const timer = setInterval(checkHeartbeat, 100);
      detach.push(() => clearInterval(timer));
    }
    return Boolean(armed.ready && ownsRun());
  }

  function readClock() {
    clockReading = performance.now();
    return clockReading;
  }

  function acceptClock(clock) {
    if (
      ![clock?.a, clock?.b, clock?.p].every(Number.isFinite) ||
      clock.p !== clockReading ||
      clock.b < clock.a ||
      clock.b - clock.a > 40 ||
      (pageClock &&
        (clock.a < pageClock.b ||
          clock.p < pageClock.p ||
          clock.p - clock.b - 10 > pageClock.p - pageClock.a + 10 ||
          clock.p - clock.a + 10 < pageClock.p - pageClock.b - 10))
    )
      return false;
    previousClock = pageClock;
    pageClock = clock;
    clockReading = undefined;
    return true;
  }

  function invoke(index, clock) {
    const missed = (miss, at) => ({ miss, at });
    if (disposed || sealed || !armed || !ownsRun()) return missed('owner');
    const { window, role } = armed;
    const row = index % 4;
    if (
      !Number.isSafeInteger(index) ||
      index <= armed.lastSlot ||
      index < 0 ||
      index >= window.seconds * 4 ||
      row % 2 !== Number(role === 'guest')
    )
      return missed('duplicate_or_slot');
    armed.lastSlot = index;
    const cycle = Math.floor(index / 4);
    const due = window.t0 + cycle * 1000 + contract.offsets[row];
    if (
      !pageClock ||
      !['a', 'b', 'p'].every((key) => clock?.[key] === pageClock[key]) ||
      due >= window.t1
    )
      return missed('calibration');
    const lower = due + clock.p - clock.a + 10;
    const upper = Math.min(
      due + 100 + clock.p - clock.b - 10,
      clock.a + 10000 + clock.p - clock.b - 10,
    );
    const at = performance.now();
    if (lower > upper) return missed('calibration', at);
    if (at < lower || at > upper) return missed(at < lower ? 'early' : 'late', at);
    const family = row < 2 ? 'CHAT' : 'REACTION';
    const observed = { family, nativeCalls: 0, sequence: null, bytes: null };
    inIntent = observed;
    try {
      const outcome =
        family === 'CHAT'
          ? controller.social.sendChat('"'.repeat(320))
          : controller.social.sendReaction(contract.reactions[cycle % 4]);
      return { at, ...observed, outcome };
    } finally {
      inIntent = undefined;
    }
  }

  function drain(final = false) {
    if (sealed) return final ? sealed : null;
    const at = performance.now();
    const clock = [pageClock, previousClock].find((candidate) => bounds(at, at, candidate));
    if (final) {
      if (!armed || !clock || bounds(at, at, clock)[0] < armed.window.t2) return null;
      checkHeartbeat?.();
      checkUnresolvedContinuity?.(at);
    } else if (activeChannel) {
      readBuffer(activeChannel);
    }
    return {
      at,
      clock: clock?.a ?? null,
      sequence: ++readSequence,
      receipts: receipts.splice(0),
      anomalies: anomalies.splice(0),
      mediaEvents: mediaEvents.splice(0),
      overflow,
      observerErrors,
      peak,
      bufferReads,
      bufferOver,
      state: final ? null : state(),
    };
  }

  function seal() {
    const final = drain(true);
    if (!sealed && final) {
      for (const list of [final.receipts, final.anomalies, final.mediaEvents]) {
        for (const entry of list) Object.freeze(entry);
        Object.freeze(list);
      }
      sealed = Object.freeze(final);
    }
    return sealed ?? null;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const unsubscribe of stopObserving ?? []) unsubscribe();
    for (const unlisten of detach) unlisten();
    if (prototype.send === observedSend) prototype.send = send;
    if (Object.getOwnPropertyDescriptor(prototype, 'onmessage')?.set === observedSet)
      Object.defineProperty(prototype, 'onmessage', delivery);
    delete window[key];
    receipts.length = anomalies.length = mediaEvents.length = 0;
    controller = video = armed = activeChannel = undefined;
  }

  Object.defineProperty(window, key, {
    configurable: true,
    value: Object.freeze({
      state,
      pristine,
      pairProof,
      baseline,
      arm,
      readClock,
      acceptClock,
      invoke,
      drain,
      seal,
      dispose,
    }),
  });
}
