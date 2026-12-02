import type { LiveServerMessage, Session } from '@google/genai/web';
import {
  appendLiveTurn,
  EMPTY_LIVE_JOURNAL,
  needsLiveCheckpoint,
} from '../../features/live-assistant/context';
import {
  acceptsLiveAudio,
  type LiveAssistantEvent,
  liveClientCommandSchema,
} from '../../features/live-assistant/contracts';
import { LiveActions } from './actions';
import { LiveAudioInput } from './audio-input';
import { beginLiveBilling, LiveBillingRefusal } from './billing';
import { executeLiveDecision } from './decision';
import {
  finalizeSessionBilling,
  settlePublicBillings,
} from './finalize-billing';
import { connectLiveProvider, drainLiveProvider } from './provider';
import { LiveTranscriptPublisher } from './publish-transcript';
import { liveSocketOriginAllowed } from './origin';
import { LiveRegistryQueue } from './registry';
import { maintainLiveRegistry } from './registry-heartbeat';
import {
  dismissFailedLiveReview,
  type LiveProposal,
  liveReviewEvent,
} from './reviews';
import { cleanupEndedLiveSession } from './session-cleanup';
import * as sessions from './session-state';
import { executeLiveTool } from './session-tools';
import { markInterruptedUsage, observeSessionUsage } from './session-usage';
import { type LiveEnvironment, LiveTurnArchive } from './storage';
import { settleTickBilling } from './tick-billing';
import { replayLiveToolResponses } from './tool-responses';
import { reportLiveUsage } from './usage-report';
import { mintLiveWorkspaceToken, WORKSPACE_KEY_STOP } from './workspace-key';
import { liveWorkspaceAllowed } from './workspace-gate';
import { MIRA_WORKSPACE_UNAVAILABLE } from '../../features/live-assistant/workspace-acceptance';
import {
  liveSocketWorkspaceRefusal,
  liveWorkspaceRefusal,
  requireCurrentPrivateGrant,
} from './private-grant';
import {
  controlWorkspaceReview,
  expireWorkspaceReviews,
} from './workspace-review';
export { MeetRoomVoiceDurableObject } from '../room-voice/session';

export class MeetLiveDurableObject {
  private publish = new LiveTranscriptPublisher();
  private saved?: sessions.SavedSession;
  private socket?: WebSocket;
  private provider?: Session;
  private connecting = false;
  private stopping = false;
  private paused = false;
  private generation = 0;
  private retry = 0;
  private queue = Promise.resolve();
  private userText = '';
  private modelText = '';
  private archive: LiveTurnArchive;
  private lastPersistAt = 0;
  private lastCheckpointRequestAt = 0;
  private audioInput = new LiveAudioInput();
  private actions = new LiveActions();
  private incoming = new LiveActions();
  private registryQueue: LiveRegistryQueue;
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: LiveEnvironment,
    private readonly providerFactory = connectLiveProvider
  ) {
    this.archive = new LiveTurnArchive(state.storage);
    this.registryQueue = new LiveRegistryQueue(state.storage, env);
    state.blockConcurrencyWhile(async () => {
      this.saved = await state.storage.get<sessions.SavedSession>('session');
      sessions.normalizeSavedLiveSession(this.saved);
      if (this.saved && !this.saved.ended)
        await sessions.armLiveRecovery(this.saved, this.state.storage);
      if (
        this.saved?.reviews.some((review) => review.status === 'processing')
      ) {
        await expireWorkspaceReviews(
          this.saved,
          this.provider,
          () => this.persist(),
          (event) => this.emit(event)
        );
        for (const review of this.saved.reviews)
          if (
            review.status === 'processing' &&
            review.name !== 'workspace_tool'
          )
            review.status = 'failed';
        this.saved.handle = undefined;
        await this.persist();
      }
    });
  }
  private allowed(
    session: Parameters<typeof liveWorkspaceAllowed>[1] = this.saved
  ) {
    const key = this.saved?.workspaceKey;
    return (
      (!key || Date.now() < key.expiresAt) &&
      liveWorkspaceAllowed(this.env, session)
    );
  }
  private emit(event: LiveAssistantEvent) {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(event));
  }
  private persist() {
    return this.state.storage.put('session', this.saved);
  }
  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/registry/') && request.method === 'POST')
      return this.registryQueue.fetch(request);
    if (path === '/workspace-review' && request.method === 'POST') {
      const input = (await request.json()) as Parameters<
        typeof controlWorkspaceReview
      >[0];
      if (this.saved && !this.allowed())
        return new Response('Meet AI is temporarily unavailable', {
          status: 403,
        });
      const result = this.queue.then(() =>
        controlWorkspaceReview(
          input,
          this.saved,
          this.provider,
          () => this.persist(),
          (event) => this.emit(event)
        )
      );
      this.queue = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    }
    if (path === '/initialize' && request.method === 'POST') {
      const input =
        (await request.json()) as sessions.LiveSessionInitialization;
      if (!this.allowed(input))
        return new Response('Meet AI is temporarily unavailable', {
          status: 403,
        });
      const refusal = await liveWorkspaceRefusal(
        this.env,
        input.identity.workspaceId
      );
      if (refusal) return refusal;
      if (this.saved)
        return new Response('Already initialized', { status: 409 });
      this.saved = {
        ...input,
        sharedContext: '',
        scenarioInstructions: undefined,
        workspace: undefined,
        startedAt: Date.now(),
        journal: structuredClone(EMPTY_LIVE_JOURNAL),
        reviews: [],
      };
      await this.persist();
      await this.state.storage.setAlarm(Date.now() + 60_000);
      return Response.json({ ok: true });
    }
    if (path === '/control' && request.method === 'POST') {
      const input = (await request.json()) as {
        ownerId: string;
        meetingId: string;
        action: string;
      };
      if (!this.saved) return new Response('Session absent', { status: 410 });
      if (
        input.ownerId !== this.saved.claims.ownerId ||
        input.meetingId !== this.saved.claims.meetingId
      )
        return new Response('Forbidden', { status: 403 });
      if (input.action === 'stop') {
        await this.stop();
        return Response.json({ ok: true });
      }
      if (this.saved.ended)
        return new Response('Session ended', { status: 410 });
      if (!this.allowed())
        return new Response('Meet AI is temporarily unavailable', {
          status: 403,
        });
      const refusal = await liveWorkspaceRefusal(
        this.env,
        this.saved.identity.workspaceId
      );
      if (refusal) return refusal;
      if (this.saved.ended)
        return new Response('Session ended', { status: 410 });
      return Response.json(this.saved.claims);
    }
    const saved = this.saved;
    if (
      !saved ||
      saved.ended ||
      this.stopping ||
      !sessions.matchesLiveSocketTicket(
        request.headers,
        saved.claims,
        this.env.MEET_REALTIME_TOKEN_SECRET
      )
    )
      return new Response('Unauthorized', { status: 401 });
    if (
      !liveSocketOriginAllowed(request.headers, saved.claims.app, this.env) ||
      request.headers.get('Upgrade') !== 'websocket'
    )
      return new Response('Forbidden', { status: 403 });
    if (!this.allowed(saved))
      return new Response('Meet AI is temporarily unavailable', {
        status: 403,
      });
    const refusal = await liveSocketWorkspaceRefusal(this.env, saved);
    if (refusal) return refusal;
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.socket?.close(4001, 'Session moved');
    this.socket = server;
    saved.disconnectedRecoveryDeadline = undefined;
    await this.persist();
    server.accept();
    server.addEventListener('message', (event) => {
      if (server !== this.socket) return;
      this.queue = this.queue
        .then(() => this.command(event.data))
        .catch(() =>
          this.emit({ type: 'state', state: 'error', detail: 'request_failed' })
        );
    });
    server.addEventListener('close', (event) => {
      if (server !== this.socket) return;
      this.socket = undefined;
      const denied = !this.allowed();
      if (denied || event.code === 1000)
        return this.state.waitUntil(
          this.stop(denied ? 'workspace_not_enabled' : undefined)
        );
      this.paused = true;
      this.provider?.sendRealtimeInput({ audioStreamEnd: true });
      this.state.waitUntil(sessions.armLiveRecovery(saved, this.state.storage));
    });
    this.paused = false;
    this.emit({
      type: 'state',
      state: this.provider ? 'listening' : 'connecting',
    });
    const history = this.queue.then(async () => {
      this.emit({
        type: 'history',
        turns: await this.archive.recent(this.userText, this.modelText),
      });
    });
    this.queue = history.catch(() => undefined);
    await history;
    for (const review of saved.reviews) this.emitReview(review);
    this.state.waitUntil(this.connect());
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { 'Sec-WebSocket-Protocol': 'meet-live' },
    });
  }
  private async connect() {
    if (this.connecting || this.provider || !this.socket) return;
    const saved = this.saved;
    if (!saved || saved.ended) return;
    if (!this.allowed(saved)) return this.stop('workspace_not_enabled');
    this.connecting = true;
    const generation = ++this.generation;
    try {
      await requireCurrentPrivateGrant(this.env, saved);
      let ephemeralToken: string | undefined;
      if (saved.workspaceKey) {
        if (saved.workspaceKey.started)
          return await this.stop(WORKSPACE_KEY_STOP);
        saved.workspaceKey.started = true;
        await this.persist();
        ephemeralToken = await mintLiveWorkspaceToken(
          this.env.AI_PROVIDER_BROKER,
          {
            actorId: saved.claims.ownerId,
            wsId: saved.claims.billingWorkspaceId,
            keyRef: saved.workspaceKey.keyRef,
            feature: 'meet_live_private',
          }
        );
      } else {
        if (!saved.billing) {
          saved.billing = await beginLiveBilling(
            this.env,
            saved.claims,
            0,
            saved.identity.workspaceId
          );
          await this.persist();
        }
        await reportLiveUsage(
          this.env,
          saved.claims,
          saved.identity,
          saved.billing
        );
      }
      const handle = saved.toolResponses?.length ? undefined : saved.handle;
      if (!handle) saved.searchTurn = undefined;
      const provider = await this.providerFactory({
        env: this.env,
        ...(ephemeralToken ? { ephemeralToken } : {}),
        claims: saved.claims,
        timezone: saved.timezone,
        ...sessions.liveProviderPreferences(saved),
        sharedContext: saved.sharedContext,
        scenarioInstructions: saved.scenarioInstructions,
        journal: saved.journal,
        workspaceTools: saved.workspace?.tools,
        handle,
        onMessage: (message) => {
          if (generation !== this.generation) return;
          observeSessionUsage(saved, message);
          if (message.serverContent?.turnComplete)
            saved.toolResponses = saved.toolResponses?.filter(
              (item) => !item.deliveredAt
            );
          if (!this.stopping)
            this.queue = this.queue
              .then(() => this.incoming.run(() => this.message(message)))
              .catch(() => this.stop('processing_failed'));
        },
        onClose: () => {
          if (generation === this.generation && !this.stopping) {
            markInterruptedUsage(saved);
            this.provider = undefined;
            this.emit({ type: 'state', state: 'recovering' });
            void this.state.storage.setAlarm(
              Date.now() + Math.min(1000 * 2 ** this.retry++, 15000)
            );
          }
        },
      });
      if (
        generation !== this.generation ||
        saved.ended ||
        !this.allowed(saved)
      ) {
        provider.close();
        return;
      }
      replayLiveToolResponses(saved, provider);
      this.provider = provider;
      this.audioInput = new LiveAudioInput();
      this.retry = 0;
      this.emit({ type: 'state', state: this.paused ? 'paused' : 'listening' });
      await this.state.storage.setAlarm(Date.now() + 20_000);
    } catch (error) {
      if (saved.workspaceKey) return await this.stop(WORKSPACE_KEY_STOP);
      if (error instanceof LiveBillingRefusal)
        return await this.stop(error.code);
      if (
        error instanceof Error &&
        error.message === MIRA_WORKSPACE_UNAVAILABLE
      )
        return await this.stop('workspace_not_enabled');
      if (this.retry >= 2 && saved.handle) {
        saved.handle = undefined;
        saved.coverageGap = true;
        if (saved.billing) saved.billing.incomplete = true;
        await this.persist();
      }
      this.emit({
        type: 'state',
        state: 'recovering',
        detail: 'provider_unavailable',
      });
      if (++this.retry > 8) await this.stop('connection_failed');
      else
        await this.state.storage.setAlarm(
          Date.now() + Math.min(1000 * 2 ** this.retry, 15000)
        );
    } finally {
      this.connecting = false;
    }
  }
  private async command(raw: string | ArrayBuffer) {
    if (typeof raw !== 'string' || raw.length > 40000) return;
    const parsed = liveClientCommandSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || !this.saved || this.saved.ended || this.stopping)
      return;
    const message = parsed.data;
    const denied = !this.allowed();
    if (denied || message.type === 'stop')
      return this.stop(denied ? 'workspace_not_enabled' : undefined);
    if (message.type === 'decision') {
      await this.decide(message.id, message.approved, message.text);
      return;
    }
    if (message.type === 'pause') {
      this.paused = message.paused;
      if (this.paused) this.audioInput.end(this.provider);
      this.emit({ type: 'state', state: this.paused ? 'paused' : 'listening' });
      return;
    }
    if (!this.provider) return;
    if (message.type === 'audio.end') this.audioInput.end(this.provider);
    if (message.type === 'text')
      this.provider.sendRealtimeInput({ text: message.text });
    if (message.type === 'audio') {
      if (
        message.accountId !== this.saved.claims.ownerId ||
        message.source !== 'microphone'
      )
        return;
      if (this.paused || !acceptsLiveAudio(this.saved.claims)) return;
      this.audioInput.send(this.provider, message.data);
    }
  }
  private async message(message: LiveServerMessage) {
    const saved = this.saved;
    if (!saved || saved.ended || this.stopping) return;
    if (saved.workspaceKey && !this.allowed(saved)) return;
    if (
      message.sessionResumptionUpdate?.resumable &&
      message.sessionResumptionUpdate.newHandle
    )
      saved.handle = message.sessionResumptionUpdate.newHandle;
    const cancelledIds = message.toolCallCancellation?.ids ?? [];
    for (const review of saved.reviews) {
      if (review.status === 'pending' && cancelledIds.includes(review.callId)) {
        review.status = 'denied';
        this.emitReview(review);
      }
    }
    if (cancelledIds.length) await this.persist();
    const content = message.serverContent;
    if (content?.interrupted) this.emit({ type: 'interrupt' });
    if (content?.inputTranscription?.text) {
      this.userText = (this.userText + content.inputTranscription.text).slice(
        -32000
      );
      this.emit({
        type: 'transcript',
        role: 'user',
        text: content.inputTranscription.text,
      });
    }
    if (content?.outputTranscription?.text) {
      this.modelText = (
        this.modelText + content.outputTranscription.text
      ).slice(-32000);
      this.emit({
        type: 'transcript',
        role: 'assistant',
        text: content.outputTranscription.text,
      });
    }
    for (const part of content?.modelTurn?.parts ?? []) {
      if (
        part.inlineData?.data &&
        part.inlineData.mimeType?.startsWith('audio/pcm')
      ) {
        this.emit({
          type: 'audio',
          data: part.inlineData.data,
          sampleRate: 24000,
        });
      }
    }
    if (content?.turnComplete) {
      for (const [role, text] of [
        ['user', this.userText],
        ['assistant', this.modelText],
      ] as const) {
        if (!text.trim()) continue;
        const turn = { role, text, at: new Date().toISOString() };
        this.state.waitUntil(this.publish.turn(this.env, saved, role, text));
        const sequence = await this.archive.append(turn);
        saved.journal = appendLiveTurn(saved.journal, { ...turn, sequence });
        this.emit({ type: 'transcript', role, text: '', finished: true });
      }
      this.userText = '';
      this.modelText = '';
      if (
        needsLiveCheckpoint(saved.journal) &&
        Date.now() - this.lastCheckpointRequestAt > 120000
      ) {
        this.lastCheckpointRequestAt = Date.now();
        this.provider?.sendRealtimeInput({
          text: 'Organize earlier session context now using organize_context. Include a rolling summary of prior checkpoints. Do not speak this housekeeping request aloud.',
        });
      }
    }
    for (const call of message.toolCall?.functionCalls ?? [])
      await executeLiveTool(
        {
          saved,
          provider: this.provider,
          env: this.env,
          archive: this.archive,
          persist: () => this.persist(),
          emit: (event) => this.emit(event),
          emitReview: (review) => this.emitReview(review),
        },
        call.id ?? '',
        call.name ?? '',
        call.args ?? {}
      );
    if (
      message.usageMetadata ||
      message.sessionResumptionUpdate?.newHandle ||
      content?.turnComplete ||
      Date.now() - this.lastPersistAt > 10000
    ) {
      await this.persist();
      this.lastPersistAt = Date.now();
    }
    if (message.goAway) {
      markInterruptedUsage(saved);
      ++this.generation;
      this.provider?.close();
      this.provider = undefined;
      this.emit({ type: 'state', state: 'recovering' });
      await this.connect();
    }
  }
  private emitReview(review: LiveProposal) {
    this.emit(liveReviewEvent(review));
  }
  private async decide(id: string, approved: boolean, text?: string) {
    const saved = this.saved!;
    if (
      !approved &&
      (await dismissFailedLiveReview(saved, id, () => this.persist()))
    )
      return;
    const review = saved.reviews.find((item) => item.id === id);
    if (review?.status !== 'pending' || review.name === 'workspace_tool')
      return;
    if (review.expiresAt < Date.now()) approved = false;
    if (approved && text?.trim())
      review.text = text
        .trim()
        .slice(0, review.name === 'remember' ? 1000 : 4000);
    review.status = approved ? 'processing' : 'denied';
    await this.persist();
    this.emitReview(review);
    this.state.waitUntil(
      this.actions.run(() => this.executeDecision(review, approved))
    );
  }
  private async executeDecision(review: LiveProposal, approved: boolean) {
    await executeLiveDecision(
      this.saved!,
      this.env,
      review,
      approved,
      this.actions.signal,
      () => this.provider,
      () => this.persist(),
      () => this.state.storage.setAlarm(Date.now() + 20000)
    );
    this.emitReview(review);
  }
  alarm() {
    this.queue = this.queue
      .then(() => this.tick())
      .catch(() => this.stop('session_unavailable'));
    return this.queue;
  }
  private async tick() {
    if (!this.saved) return;
    if (this.saved.ended) {
      await this.finalizeBilling();
      return;
    }
    if (!this.allowed()) {
      await this.stop('workspace_not_enabled');
      return;
    }
    if (!this.socket) {
      if (sessions.liveRecoveryExpired(this.saved)) await this.stop();
      else await sessions.armLiveRecovery(this.saved, this.state.storage);
      return;
    }
    await settlePublicBillings(
      this.env,
      this.saved,
      () => this.persist(),
      () => this.state.storage.setAlarm(Date.now() + 20000)
    );
    await expireWorkspaceReviews(
      this.saved,
      this.provider,
      () => this.persist(),
      (event) => this.emit(event)
    );
    for (const review of this.saved.reviews)
      if (review.status === 'pending' && review.expiresAt <= Date.now()) {
        if (review.name === 'workspace_tool')
          await controlWorkspaceReview(
            {
              ownerId: this.saved.claims.ownerId,
              meetingId: this.saved.claims.meetingId,
              reviewId: review.id,
              action: 'deny',
            },
            this.saved,
            this.provider,
            () => this.persist(),
            (event) => this.emit(event)
          );
        else await this.decide(review.id, false);
      }
    try {
      await maintainLiveRegistry(this.env, this.saved);
      if (this.saved.ended) return;
      await requireCurrentPrivateGrant(this.env, this.saved);
      if (
        (await settleTickBilling(
          this.env,
          this.saved,
          () => this.persist(),
          (event) => this.emit(event)
        )) === 'closed'
      ) {
        await this.stop('quota_exhausted');
        return;
      }
      if (this.saved.toolResponses?.some((item) => !item.deliveredAt)) {
        this.provider?.close();
        this.provider = undefined;
        this.saved.handle = undefined;
      }
      if (!this.provider) await this.connect();
      if (!this.saved.ended)
        await this.state.storage.setAlarm(Date.now() + 20_000);
    } catch (error) {
      if (this.saved.ended) await this.finalizeBilling();
      else
        await this.stop(
          error instanceof Error && error.message === MIRA_WORKSPACE_UNAVAILABLE
            ? 'workspace_not_enabled'
            : 'session_unavailable'
        );
    }
  }
  private async stop(detail?: string) {
    if (!this.saved || this.stopping) return;
    this.stopping = true;
    this.paused = true;
    const actionsSettled = this.actions.cancel();
    const messagesSettled = this.incoming.cancel();
    await drainLiveProvider(
      this.provider,
      !this.saved.workspaceKey &&
        detail !== 'workspace_not_enabled' &&
        this.allowed()
    );
    markInterruptedUsage(this.saved);
    ++this.generation;
    this.provider = undefined;
    await actionsSettled;
    await messagesSettled;
    this.saved.ended = true;
    await this.persist();
    await this.finalizeBilling();
    this.emit({ type: 'state', state: detail ? 'error' : 'ended', detail });
    this.socket?.close(1000, 'Session ended');
    this.socket = undefined;
  }
  private async finalizeBilling() {
    if (!this.saved) return;
    this.state.waitUntil(
      cleanupEndedLiveSession(
        this.env,
        this.saved,
        () => this.persist(),
        () => this.state.storage.setAlarm(Date.now() + 60000)
      )
    );
    await finalizeSessionBilling(
      this.env,
      this.saved,
      () => this.persist(),
      () => this.state.storage.setAlarm(Date.now() + 60000),
      this.state.storage
    );
  }
}
