import { z } from 'zod';
import { MIRA_WORKSPACE_UNAVAILABLE } from '../../features/live-assistant/workspace-acceptance';
import { beginLiveBilling } from '../live/billing';
import { liveWorkspaceRefusal } from '../live/private-grant';
import { accumulateLiveUsage } from '../live/usage';
import {
  roomVoiceTicket,
  voiceAdapter,
  voiceRoomSync,
  type VoiceSource,
} from './contracts';
import { confirmedRoomVoiceSources } from './consent';
import {
  roomVoiceAbortReason,
  roomVoiceEndReason,
  roomVoiceErrorClass,
  roomVoiceLapse,
} from './end-reason';
import { deliverRoomVoicePlayback, RoomVoiceHearing } from './hearing';
import { connectRoomVoiceProvider } from './provider';
import { requireRoomVoicePayer } from './payer';
import {
  roomVoiceAdapterRequest,
  roomVoiceBillingClaims,
  roomVoiceProviderAuth,
  roomVoiceRequest,
  settleRoomVoiceBilling,
} from './room';
import { releaseRoomVoiceResources } from './release';
import { ReplyUsageTail } from './reply-usage-tail';
import { sfuPcmPayload, toGeminiPcm } from './sfu-pcm';
import {
  isSourceAdapterRefusal,
  RoomVoiceSourceBackoff,
} from './source-backoff';
import { claimRoomVoiceStart } from './session-starts';
import {
  STORAGE,
  CHECK_MS,
  LEASE_MS,
  IDLE_MS,
  MAX_ADAPTER_CLAIMS,
  DAY_MS,
  MAX_CLEANUP_ATTEMPTS,
  SESSION_MAX_MS,
  MAX_ACCOUNT_CHECKS,
  adapterCapacityReached,
  roomVoiceOperatorAllows,
  sourceKey,
  sourceSlotsUpdate,
  type MediaSocket,
  type VoiceEnvironment,
  type VoiceState,
} from './session-types';
import { roomVoiceSpokenFences, spokenMiraReplies } from './spoken-replies';
import { RoomVoiceStatusQueue } from './status-queue';
import { containsSpeech, RoomVoiceTurn } from './turn';

export class MeetRoomVoiceDurableObject {
  private saved?: VoiceState;
  private unsettledUsage = false;
  private usageCoverageGap = false;
  private running = false;
  private leaseUntil = 0;
  private leaseGeneration = 0;
  private accountChecks = 0;
  private lastSoundAt = 0;
  private muted = true;
  private sourceHearing = false;
  private paused = false;
  private mode: 'addressed' | 'proactive' = 'addressed';
  private media: MediaSocket[] = [];
  private spokenFences = new Map<string, string>();
  private reportedSlots?: string;
  private readonly droppedSources = new Set<string>();
  private readonly sourceBackoff = new RoomVoiceSourceBackoff();
  private turn?: RoomVoiceTurn;
  private providerAbort?: AbortController;
  private readonly replyTail = new ReplyUsageTail();
  private draining?: AbortController;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly statusQueue = new RoomVoiceStatusQueue();
  private hearing = new RoomVoiceHearing();

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: VoiceEnvironment
  ) {
    state.blockConcurrencyWhile(async () => {
      this.saved = await state.storage.get<VoiceState>(STORAGE);
      if (this.saved && !this.saved.stopped)
        await state.storage.setAlarm(Date.now());
    });
  }

  private serialize<T>(run: () => Promise<T>) {
    const next = this.queue.then(run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async persist() {
    await this.state.storage.put(STORAGE, this.saved);
  }

  private current() {
    return (
      this.running &&
      !this.saved?.stopped &&
      Date.now() < this.leaseUntil &&
      !this.muted
    );
  }

  async fetch(request: Request) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/media/')) {
      const [, , voiceId, nonce] = path.split('/');
      return this.upgrade(request, voiceId, nonce);
    }
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    if (path === '/start') {
      const result = roomVoiceTicket.safeParse(
        await request.json().catch(() => null)
      );
      if (!result.success) return new Response(null, { status: 400 });
      return this.serialize(async () => {
        const ticket = result.data;
        const now = Date.now();
        // A DO keeps custody until provider and room cleanup return.
        if (
          this.saved ||
          !roomVoiceOperatorAllows(this.env, ticket) ||
          ticket.expiresAt <= now ||
          ticket.expiresAt > now + SESSION_MAX_MS
        )
          return new Response(null, { status: 409 });
        const saved = {
          ticket,
          stopped: false,
          roomReleased: false,
          cleanupAttempts: 0,
          mediaClaims: 0,
          adapters: [] as VoiceState['adapters'],
        } satisfies VoiceState;
        const day = Math.floor(now / DAY_MS);
        const accepted = await claimRoomVoiceStart(
          this.state.storage,
          saved,
          now
        );
        if (accepted === 'busy') return new Response(null, { status: 409 });
        if (accepted === 'daily-limit')
          return Response.json(
            {
              code: 'MIRA_ROOM_VOICE_DAILY_LIMIT',
              resetAt: new Date((day + 1) * DAY_MS).toISOString(),
            },
            { status: 429 }
          );
        this.saved = saved;
        this.droppedSources.clear();
        this.sourceBackoff.clear();
        this.reportedSlots = undefined;
        this.accountChecks = 0;
        this.running = true;
        this.lastSoundAt = now;
        this.hearing = new RoomVoiceHearing();
        this.unsettledUsage = false;
        this.usageCoverageGap = false;
        return new Response(null, { status: 202 });
      });
    }
    const sessionId = z
      .object({ sessionId: z.uuid() })
      .transform(({ sessionId }) => sessionId)
      .safeParse(await request.json().catch(() => null));
    if (!sessionId.success || this.saved?.ticket.id !== sessionId.data)
      return new Response(null, { status: 404 });
    if (path === '/stop') {
      this.leaseUntil = 0;
      this.running = false;
      this.providerAbort?.abort();
      await this.serialize(() => this.stop());
      return new Response(null, { status: 204 });
    }
    if (path === '/refresh') {
      this.leaseGeneration += 1;
      this.statusQueue.invalidate();
      this.leaseUntil = 0;
      await this.state.storage.setAlarm(Date.now());
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 404 });
  }

  private upgrade(
    request: Request,
    voiceId: string | undefined,
    nonce: string | undefined
  ) {
    const slot = this.media.find(
      (item) => item.nonce === nonce && !item.socket && !item.dropped
    );
    if (
      !this.running ||
      !slot ||
      voiceId !== this.saved?.ticket.id ||
      request.headers.get('Upgrade')?.toLowerCase() !== 'websocket'
    )
      return new Response(null, { status: 404 });
    const pair = new WebSocketPair();
    const client = pair[0];
    const socket = pair[1];
    slot.socket = socket;
    slot.connectedAt = Date.now();
    socket.accept();
    socket.binaryType = 'arraybuffer';
    socket.addEventListener('message', ({ data }) => {
      if (!this.running || slot.dropped || !slot.source) return;
      const frame = data instanceof ArrayBuffer ? sfuPcmPayload(data) : null;
      if (!frame) return;
      const now = Date.now();
      slot.receivedBytes += frame.byteLength;
      if (slot.receivedBytes > (now - (slot.connectedAt ?? now) + 1500) * 192)
        return this.abort('media_rate_exceeded');
      const pcm = toGeminiPcm(frame);
      if (!pcm) return;
      const speech = containsSpeech(pcm);
      const turn = this.current() ? this.turn : undefined;
      // Frames Mira cannot use still count, so their loss is not "silence".
      this.hearing.frame(speech, !!turn, now);
      if (!turn) return;
      if (speech) this.lastSoundAt = now;
      try {
        turn.push(sourceKey(slot.source), pcm, now);
      } catch (error) {
        console.warn('Meet room voice turn push failed', {
          error: error instanceof Error ? error.message : String(error),
        });
        this.abort('turn_push_failed');
      }
    });
    const socketDropped = () => {
      if (!this.running || slot.dropped) return;
      if (!slot.source) return this.abort('playback_socket_dropped');
      try {
        this.dropSource(slot, slot.source);
      } catch {
        return this.abort('turn_drop_failed');
      }
      this.state.waitUntil(
        this.serialize(() => this.closeDroppedSources()).catch(() => {
          this.abort('adapter_close_failed');
        })
      );
    };
    socket.addEventListener('close', socketDropped);
    socket.addEventListener('error', socketDropped);
    return new Response(null, { status: 101, webSocket: client });
  }

  private abort(reason?: string) {
    if (!this.running) return;
    if (reason) console.warn('Meet room voice aborting', { reason });
    if (reason && this.saved)
      this.saved.endReason ??= roomVoiceAbortReason(reason);
    this.leaseUntil = 0;
    this.running = false;
    this.providerAbort?.abort();
    this.state.waitUntil(this.serialize(() => this.stop()));
  }

  private adapterCapacityReached(saved: VoiceState) {
    return adapterCapacityReached(this.media, saved);
  }

  private async addAdapter(saved: VoiceState, source: VoiceSource | null) {
    if (!this.running || this.adapterCapacityReached(saved)) {
      // Repeated pause and resume spent every reopen; participants are told.
      if (saved.mediaClaims >= MAX_ADAPTER_CLAIMS)
        saved.endReason = 'reopen-limit';
      throw new Error('Room audio adapter limit');
    }
    const slot: MediaSocket = {
      nonce: crypto.randomUUID(),
      source,
      receivedBytes: 0,
    };
    this.media.push(slot);
    saved.mediaClaims += 1;
    await this.persist();
    const opened = await roomVoiceAdapterRequest(this.env, saved.ticket, {
      action: source ? 'egress' : 'ingest',
      voiceId: saved.ticket.id,
      nonce: slot.nonce,
      ...(source
        ? {
            source: {
              sessionId: source.sessionId,
              trackName: source.trackName,
            },
          }
        : {}),
    }).catch((error: unknown) => {
      if (!source || !isSourceAdapterRefusal(error)) throw error;
      // One person's refused track leaves Mira up for everyone else.
      this.media = this.media.filter((other) => other !== slot);
      this.sourceBackoff.refuse(sourceKey(source), error);
    });
    if (!opened) return;
    const adapter = voiceAdapter.parse(opened);
    slot.adapter = {
      adapterId: adapter.adapterId,
      closeProof: adapter.closeProof,
    };
    saved.adapters.push(slot.adapter);
    await this.persist();
    if (!source) {
      if (!adapter.sessionId) throw new Error('Room audio publication missing');
      await roomVoiceRequest(this.env, saved.ticket, 'track', {
        publisherId: adapter.sessionId,
        trackName: `mira-${saved.ticket.id}-audio`,
      });
    }
  }

  private dropSource(slot: MediaSocket, source: VoiceSource) {
    const key = sourceKey(source);
    slot.dropped = true;
    this.droppedSources.add(key);
    this.statusQueue.invalidate();
    slot.socket?.close(1000, 'Room voice source ended');
    this.turn?.dropSource(key);
  }

  private async closeDroppedSources() {
    const saved = this.saved;
    if (!saved || saved.stopped) return;
    for (const slot of this.media) {
      if (!slot.dropped || !slot.adapter) continue;
      await roomVoiceAdapterRequest(this.env, saved.ticket, {
        action: 'close',
        voiceId: saved.ticket.id,
        ...slot.adapter,
      });
      saved.adapters = saved.adapters.filter(
        (adapter) => adapter !== slot.adapter
      );
      this.media = this.media.filter((other) => other !== slot);
      await this.persist();
    }
  }

  private async reportSourceSlots(saved: VoiceState) {
    const next = sourceSlotsUpdate(this.media, saved, this.reportedSlots);
    if (!next) return;
    await roomVoiceRequest(this.env, saved.ticket, 'source-slots', next.update);
    this.reportedSlots = next.key;
  }

  private async connect(saved: VoiceState) {
    if (!this.running) throw new Error('Room voice ended');
    const { ticket } = saved;
    const controller = new AbortController();
    this.providerAbort = controller;
    this.replyTail.reset();
    const { apiKey, ephemeral } = await roomVoiceProviderAuth(this.env, ticket);
    if (!apiKey || !this.running)
      throw new Error('Room voice provider unavailable');
    const provider = await connectRoomVoiceProvider({
      apiKey,
      ephemeral,
      language: ticket.language,
      signal: controller.signal,
      // A provider closed by a pause is not a failure of the voice session.
      close: () => {
        if (this.providerAbort === controller && this.draining !== controller)
          this.abort('provider_closed');
      },
      message: (message) => {
        if (this.providerAbort !== controller) return;
        if (saved.billing && message.usageMetadata) {
          const usage = accumulateLiveUsage(
            saved.billing.usage,
            message.usageMetadata
          );
          saved.billing.usage = usage.usage;
          this.usageCoverageGap ||= usage.incomplete;
          saved.billing.incomplete = this.usageCoverageGap;
          this.unsettledUsage = true;
        }
        this.replyTail.observe(message);
        if (message.goAway) return this.abort('provider_go_away');
        if (message.serverContent) this.lastSoundAt = Date.now();
        try {
          this.turn?.message(message);
        } catch (error) {
          console.warn('Meet room voice provider message failed', {
            error: error instanceof Error ? error.message : String(error),
          });
          this.abort('provider_message_failed');
        }
      },
    });
    this.turn = new RoomVoiceTurn(
      provider,
      () => this.current(),
      () => this.mode,
      (packet) =>
        deliverRoomVoicePlayback(
          this.media.find((slot) => !slot.source)?.socket,
          packet,
          this.hearing
        ),
      (caption, speaking, activity) => {
        if (speaking || activity?.phase === 'hearing-you') {
          this.lastSoundAt = Date.now();
        }
        if (activity?.source && !this.sourceHearing) return;
        this.state.waitUntil(
          this.statusQueue.report(
            () => this.current(),
            () => this.saved?.ticket.id === ticket.id,
            () =>
              roomVoiceRequest(this.env, ticket, 'activity', {
                caption,
                speaking,
                ...activity,
              }),
            () => this.abort('activity_update_failed')
          )
        );
      },
      () => this.abort('turn_stopped'),
      spokenMiraReplies(
        this.env,
        ticket,
        () => this.spokenFences,
        () => this.current()
      )
    );
    this.lastSoundAt = Date.now();
  }

  /**
   * A paused Mira holds no provider session, microphone capture or credit
   * reservation. Mira's own playback publication stays so resume reuses it;
   * participant consent lives in the room and is not touched.
   */
  private async pauseMedia(saved: VoiceState) {
    this.leaseUntil = 0;
    for (const slot of this.media) {
      if (!slot.source || slot.dropped) continue;
      slot.dropped = true;
      slot.socket?.close(1000, 'Room voice paused');
    }
    if (this.turn) {
      this.statusQueue.invalidate();
      const provider = this.providerAbort;
      // Mira goes silent at once; an in-flight reply gets a moment to report
      // its usage so its tokens are billed before the provider closes.
      this.turn.pause();
      this.draining = provider;
      const reported = await this.replyTail.settle(this.turn.awaitingResponse);
      if (!reported && saved.billing) {
        this.usageCoverageGap = true;
        saved.billing.incomplete = true;
      }
      // Detach first so the provider's close callback sees a pause, not a
      // failure, then abort so its socket cannot outlive the pause.
      this.providerAbort = undefined;
      this.draining = undefined;
      this.turn?.close();
      this.turn = undefined;
      provider?.abort();
      this.replyTail.reset();
    }
    await this.closeDroppedSources();
    if (saved.billing) {
      this.unsettledUsage = false;
      await settleRoomVoiceBilling(this.env, saved, saved.billing, true);
      await this.persist();
    }
  }

  private async check() {
    const generation = this.leaseGeneration;
    const saved = this.saved;
    if (!saved) return;
    const { ticket } = saved;
    const now = Date.now();
    if (!this.running || saved.stopped) return this.stop();
    const ended = roomVoiceLapse(
      roomVoiceOperatorAllows(this.env, ticket),
      now >= ticket.expiresAt,
      !this.paused && now - this.lastSoundAt >= IDLE_MS
    );
    if (ended) {
      saved.endReason ??=
        ended === 'idle' ? this.hearing.quietReason(now, IDLE_MS) : ended;
      return this.stop();
    }
    await this.state.storage.setAlarm(
      Math.min(ticket.expiresAt, now + CHECK_MS)
    );
    try {
      if (saved.billing && this.unsettledUsage) {
        this.leaseUntil = 0;
        this.turn?.suspendPlayback();
        this.unsettledUsage = false;
        const settled = await settleRoomVoiceBilling(
          this.env,
          saved,
          saved.billing,
          false
        );
        await this.persist();
        if (settled.exhausted) saved.endReason ??= 'budget';
        if (settled.exhausted || settled.closed || !this.running)
          return this.stop();
        if (generation !== this.leaseGeneration) return;
      }
      const [sync, workspace] = await Promise.all([
        roomVoiceRequest(
          this.env,
          ticket,
          'sync',
          this.env.MEET_UX_V2 === 'true' ? { includeAccount: true } : undefined
        ),
        liveWorkspaceRefusal(this.env, ticket.workspaceId),
        requireRoomVoicePayer(this.env, ticket),
      ]);
      if (generation !== this.leaseGeneration) return;
      if (workspace) throw new Error(MIRA_WORKSPACE_UNAVAILABLE);
      const { voice, sources: roomSources } = voiceRoomSync.parse(sync);
      if (
        !this.running ||
        voice.id !== ticket.id ||
        voice.expiresAt !== ticket.expiresAt
      )
        return this.stop();
      this.mode = voice.mode;
      this.sourceHearing = voice.sourceHearing === true;
      this.muted = voice.muted;
      if (voice.muted) {
        this.paused = true;
        await this.pauseMedia(saved);
        if (!this.running || generation !== this.leaseGeneration) return;
        await this.reportSourceSlots(saved);
        return;
      }
      if (this.paused) {
        // Resume starts a fresh idle window instead of ending at once.
        this.paused = false;
        this.lastSoundAt = Date.now();
      }
      const requiresConfirmation =
        this.env.MEET_UX_V2 === 'true' && roomSources.length > 0;
      const confirmationDeadline = requiresConfirmation
        ? Date.now() + LEASE_MS
        : Infinity;
      if (requiresConfirmation && ++this.accountChecks > MAX_ACCOUNT_CHECKS)
        return this.stop();
      const sources = await confirmedRoomVoiceSources(this.env, roomSources);
      if (!this.running || generation !== this.leaseGeneration) return;
      this.spokenFences = roomVoiceSpokenFences(sources);
      const allowed = new Set(sources.map(sourceKey));
      this.hearing.granted(allowed.size > 0, Date.now());
      for (const slot of this.media) {
        if (
          slot.source &&
          !slot.dropped &&
          !allowed.has(sourceKey(slot.source))
        )
          this.dropSource(slot, slot.source);
      }
      await this.closeDroppedSources();
      if (!this.running || generation !== this.leaseGeneration) return;
      this.sourceBackoff.forget(allowed);
      const eligible = sources.filter(
        (source) =>
          !this.droppedSources.has(sourceKey(source)) &&
          !this.sourceBackoff.isParked(sourceKey(source))
      );
      if (eligible.length && !this.turn) {
        if (ticket.payer.kind !== 'workspace_key' && !saved.billing) {
          // A coverage gap belongs to the reservation that settled with it.
          this.usageCoverageGap = false;
          saved.billing = await beginLiveBilling(
            this.env,
            roomVoiceBillingClaims(ticket),
            0,
            ticket.workspaceId
          );
          await this.persist();
        }
        if (!this.running) return this.stop();
        if (generation !== this.leaseGeneration) return;
        if (!this.media.some((slot) => !slot.source && !slot.dropped))
          await this.addAdapter(saved, null);
        for (const source of eligible) {
          if (!this.running || generation !== this.leaseGeneration) break;
          await this.addAdapter(saved, source);
        }
        await this.connect(saved);
      } else if (this.turn) {
        const connected = new Set(
          this.media.flatMap(({ source }) =>
            source ? [sourceKey(source)] : []
          )
        );
        for (const source of eligible) {
          if (
            !this.running ||
            generation !== this.leaseGeneration ||
            this.adapterCapacityReached(saved)
          )
            break;
          if (!connected.has(sourceKey(source)))
            await this.addAdapter(saved, source);
        }
      }
      if (!this.running || generation !== this.leaseGeneration) return;
      await this.reportSourceSlots(saved);
      if (!this.running || generation !== this.leaseGeneration) return;
      const leasedAt = Date.now();
      this.leaseUntil = Math.min(
        ticket.expiresAt,
        confirmationDeadline,
        leasedAt + LEASE_MS
      );
      this.turn?.resumePlayback();
      await this.state.storage.setAlarm(
        Math.min(ticket.expiresAt, leasedAt + CHECK_MS)
      );
      if (saved.billing) await this.persist();
    } catch (error) {
      saved.endReason ??= roomVoiceEndReason(error);
      console.error('Meet room voice check failed', {
        reason: saved.endReason,
        errorClass: roomVoiceErrorClass(error),
      });
      await this.stop();
    }
  }

  private async stop() {
    const saved = this.saved;
    if (!saved) return;
    if (!saved.stopped)
      console.warn('Meet room voice heard', {
        reason: saved.endReason ?? null,
        ...this.hearing.summary(),
      });
    this.running = false;
    this.leaseUntil = 0;
    this.providerAbort?.abort();
    this.turn?.close();
    this.turn = undefined;
    for (const slot of this.media) slot.socket?.close(1000, 'Room voice ended');
    this.media = [];
    saved.stopped = true;
    await this.persist();
    if (saved.cleanupAttempts >= MAX_CLEANUP_ATTEMPTS) return;
    saved.cleanupAttempts += 1;
    await this.persist();
    await this.state.storage.setAlarm(
      Date.now() + 10_000 * saved.cleanupAttempts
    );
    const { ticket } = saved;
    if (!saved.roomReleased) {
      try {
        const reason = saved.endReason;
        // A room without end reasons rejects the field; Mira still leaves.
        await (reason
          ? roomVoiceRequest(this.env, ticket, 'end', { reason }).catch(() =>
              roomVoiceRequest(this.env, ticket, 'end')
            )
          : roomVoiceRequest(this.env, ticket, 'end'));
        saved.roomReleased = true;
      } catch {}
    }
    await releaseRoomVoiceResources(this.env, saved);
    await this.persist();
    if (saved.roomReleased && !saved.adapters.length && !saved.billing) {
      await this.state.storage.delete(STORAGE);
      await this.state.storage.deleteAlarm();
      this.saved = undefined;
      this.providerAbort = undefined;
    }
  }

  alarm() {
    return this.serialize(() => this.check());
  }
}
