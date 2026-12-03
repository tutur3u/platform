import { createRoomTranscriptAuthority } from './room-transcript-authority';
import {
  accountRoomTime,
  activeMeetEvent,
  admitOrHold,
  MeetPresencePublisher,
  canCloseMeetSubscriptions,
  createMeetSnapshotWriteGate,
  recordMeetSubscriptionOperation,
  CloudflareSfuClient,
  createMeetRoomSocketDelivery,
  emitEndedSameRoomAudioTelemetry,
  isSameRoomAudioTokenEligible,
  type MeetRoomSocketAttachment,
  meetClassFeatures,
  mediaCleanupFenced,
  createMeetRoomSnapshot,
  expireRoomBudget,
  MeetCommandExecutor,
  type MeetRoomOutcome,
  readMeetClientFrame,
  releaseParticipant,
} from '../../../packages/realtime/src/meet';
import { isMeetMessageWithinLimit } from '../../../packages/realtime/src/meet/message-size';
import { expireChatUploadReservations } from '../../../packages/realtime/src/meet/room-attachments';
import { createMeetRoomAccountAlias } from '../../../packages/realtime/src/meet/room-account-alias';
import {
  expireEmptyRoom,
  observeRoomConnections,
} from '../../../packages/realtime/src/meet/room-lifecycle';
import {
  expireRoomLive,
  liveRoomAnnouncements,
} from '../../../packages/realtime/src/meet/room-live';
import { roomCommand } from '../../../packages/realtime/src/meet/room-settings-gate';
import { createUpskiiNativeAdmission } from '../../../packages/realtime/src/meet/room-upskii-native';
import { createRoomUsage } from '../../../packages/realtime/src/meet/room-usage';
import { hasMeetMediaContextConflict } from '../../../packages/realtime/src/meet/room-media-role';
import { withMeetRoomAdmin } from '../../../packages/realtime/src/meet/room-admins';
import {
  handleAttendanceDirectoryRequest,
  publishStoredAttendance,
} from './attendance-directory-request';
import { closeRoomSockets, EventRoomFence } from './event-room-fence';
import { handleMeetClassServiceRequest } from './room-class-service';
import {
  armRoomAlarm,
  cleanupRoomPublications,
  countRoomHttpRequest,
  expiryDeadline,
  pruneExpiredRoomPresence,
  restoreHttpCounter,
  retainRoomAttendance,
  schedulePendingMediaCleanup,
  scheduleRoomFollowUps,
  wakeAttendanceCopies,
} from './room-maintenance';
import { roomDefaults } from './room-defaults';
import { handleMeetRoomState } from './room-state-request';
import { handleMeetRoomDevice } from './room-device-request';
import { MiraShareStorage } from './mira-share-storage';
import { privateRoomStorage } from './private-room-storage';
import {
  prepareRoomSnapshotForRestart,
  restoreRoomSnapshot,
} from './restore-room-snapshot';
import {
  type RoomServiceState,
  roomService,
  roomServiceResponse,
} from './room-service';
import { runRoomSfuIntent } from './room-sfu-intent';
import type { MeetRoomEnv } from './room-env';
import { readForwardedRoomToken } from './token';
import { selfOutbox } from './room-self-outbox';
import { prunePersonalReceiptStorage } from './personal-receipt-storage';
export type { MeetRoomEnv };

const SNAPSHOT_KEY = 'snapshot';
const PRESENCE_SWEEP_MS = 10_000;
export class MeetRoomDurableObject implements DurableObject {
  private readonly env: MeetRoomEnv;
  private readonly state: DurableObjectState;
  private snapshot: RoomServiceState = createMeetRoomSnapshot();
  private roomName: string | undefined;
  private snapshotStored = false;
  private loading: Promise<void> | null = null;
  private readonly presence = new MeetPresencePublisher();
  private readonly shares = new MiraShareStorage(() => this.state.storage);
  private readonly admitUpskiiNative = createUpskiiNativeAdmission();
  private commands = new MeetCommandExecutor();
  private readonly delivery = createMeetRoomSocketDelivery({
    sockets: () => this.sockets(),
    read: () => this.snapshot,
    fullPresence: (roomId) => this.presence.full(roomId),
    announcements: () =>
      liveRoomAnnouncements(
        this.snapshot,
        this.env.MEET_MIRA_ATTENDEE_ENABLED === 'true'
      ),
    accountAlias: createMeetRoomAccountAlias(
      () => this.env?.MEET_REALTIME_TOKEN_SECRET
    ),
    allowSameRoomAudio: (token) =>
      isSameRoomAudioTokenEligible(meetClassFeatures(this.env), token),
  });
  private readonly roomTranscript = createRoomTranscriptAuthority(
    () => this.state,
    () => this.snapshot,
    this.delivery
  );
  private broadcast = this.delivery.broadcast;
  private readonly eventFence: EventRoomFence;
  constructor(state: DurableObjectState, env: MeetRoomEnv) {
    this.env = env;
    this.state = state;
    this.eventFence = new EventRoomFence({
      env,
      read: () => this.snapshot,
      commit: async (snapshot) => {
        this.snapshot = snapshot;
        await this.persist();
        await this.scheduleMediaCleanup();
      },
      occupied: () =>
        this.sockets().some((socket) => socket.readyState === WebSocket.OPEN) ||
        Object.keys(this.snapshot.tracks).length > 0,
      disconnect: () => {
        this.broadcast([{ type: 'room.ended' }]);
        closeRoomSockets(this.sockets(), 1000, 'event room stopped');
      },
    });
    state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('meet:ping', 'meet:pong')
    );
  }

  private load(fromAlarm = false) {
    this.loading ??= this.state.blockConcurrencyWhile(async () => {
      const stored =
        await this.state.storage.get<RoomServiceState>(SNAPSHOT_KEY);
      const restored =
        stored &&
        restoreRoomSnapshot(stored, this.sockets(), this.delivery.tokenOf);
      if (restored) this.snapshot = restored.snapshot;
      this.snapshotStored ||= !!restored;
      this.shares.seed(this.snapshot);
      await restoreHttpCounter(this.state.storage, this.snapshot);
      if (restored?.migrated) {
        this.snapshot.usage ??= createRoomUsage();
        this.snapshot.usage.storageWrites++;
        await this.state.storage.put(SNAPSHOT_KEY, this.snapshot);
      }
      if (!fromAlarm) await this.scheduleMediaCleanup();
      this.presence.restore(this.snapshot);
      this.snapshot = this.roomTranscript.refresh();
      this.delivery.resyncRestoredSockets();
      if (restored?.closedPublications.length)
        this.broadcast(restored.closedPublications);
    });
    return this.loading;
  }

  private persist() {
    if (this.snapshot.usage) this.snapshot.usage.storageWrites++;
    this.snapshotStored = true;
    this.snapshot = this.roomTranscript.refresh();
    const snapshot = (this.snapshot = emitEndedSameRoomAudioTelemetry(
      this.shares.flush(selfOutbox.settle(this.snapshot))
    ));
    publishStoredAttendance(
      this.env,
      this.state.storage,
      snapshot,
      this.roomName,
      (task) => this.state.waitUntil?.(task)
    );
    return this.presence.persist(
      snapshot,
      () =>
        this.state.storage.put(SNAPSHOT_KEY, {
          ...snapshot,
          chat: snapshot.chat
            ?.filter((message) => message.retained !== false)
            .slice(-500),
        }),
      (create) => {
        const roomId = this.sockets()
          .map(this.delivery.tokenOf)
          .find(Boolean)?.roomId;
        if (roomId) this.broadcast([create(roomId)]);
      },
      (task) => this.state.waitUntil?.(task)
    );
  }

  private commitSnapshot = (snapshot: RoomServiceState) => {
    this.snapshot = snapshot;
    return this.persist();
  };

  async prepareForRestart() {
    await this.load();
    prepareRoomSnapshotForRestart(this.snapshot);
    await this.persist();
    closeRoomSockets(this.sockets(), 1012, 'service restart');
  }

  private sockets = () => this.state.getWebSockets();
  private deferWrite = createMeetSnapshotWriteGate();

  private async scheduleEmptyRoom() {
    const deadline = selfOutbox.wakeAt(this.snapshot, this.env);
    if (deadline !== undefined) await this.scheduleSweep(deadline);
    const policy = this.eventFence.deadline();
    if (policy !== undefined) await this.scheduleSweep(policy);
  }

  private sfuClient() {
    return new CloudflareSfuClient({
      apiBaseUrl: this.env.CLOUDFLARE_REALTIME_API_BASE_URL,
      appId: this.env.CLOUDFLARE_REALTIME_APP_ID,
      appSecret: this.env.CLOUDFLARE_REALTIME_APP_SECRET,
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/attendance-index')
      return handleAttendanceDirectoryRequest({
        storage: this.state.storage,
        request,
        secret: this.env.MEET_REALTIME_TOKEN_SECRET,
      });
    await this.load();
    if (url.pathname !== '/class-service' || this.snapshotStored)
      countRoomHttpRequest(this.snapshot, this.state.storage, (task) =>
        this.state.waitUntil?.(task)
      );

    if (url.pathname === '/class-service')
      return handleMeetClassServiceRequest({
        request,
        secret: this.env.MEET_REALTIME_TOKEN_SECRET,
        features: meetClassFeatures(this.env),
        snapshot: this.snapshot,
        now: new Date().toISOString(),
        existed: this.snapshotStored,
        commit: async (snapshot, broadcast) => {
          this.snapshot = snapshot;
          await this.persist();
          if (broadcast.length) this.broadcast(broadcast);
        },
        rememberRoom: (roomId) => {
          this.roomName = roomId;
        },
      });

    const signed = readForwardedRoomToken(request.headers);
    if (!signed) return new Response('Unauthorized', { status: 401 });
    // Every request acts with the room-admin role the room grants right now.
    const token = withMeetRoomAdmin(this.snapshot, signed);
    this.roomName = token.roomId;
    const policy = this.eventFence.check(token);
    if (policy && !(await policy)) return new Response(null, { status: 410 });

    if (url.pathname === '/room-service') {
      if (!token.scopes.includes('meet:server'))
        return Response.json(
          { error: 'Forbidden' },
          { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
        );
      const body = await request.json().catch(() => null);
      const action = (body as { action?: string } | null)?.action;
      if (this.snapshot.eventRoom?.stopped)
        return new Response(null, { status: 410 });
      const owned = await privateRoomStorage(
        this.state.storage,
        this.snapshot,
        token,
        body
      );
      if (owned) return owned;
      const loaded = this.snapshot;
      const sample = this.roomTranscript.sample();
      this.snapshot = sample.snapshot;
      const now = new Date(sample.lease.transcriptObservedAt).toISOString();
      const defaults = roomDefaults(this.snapshot, token, this.env, now);
      const result = roomService(
        defaults.state,
        token,
        body,
        meetClassFeatures(this.env),
        {
          ...this.env,
          connectedUsers: this.delivery.connectedUsers(),
          ...sample.lease,
          upskiiNativeAdmission: this.admitUpskiiNative,
        }
      );
      this.snapshot = result.state;
      // Refusals can carry state too (a spent token, a queued ending).
      if (
        defaults.state !== loaded ||
        (loaded !== result.state &&
          !['live.audio', 'live.share.audio'].includes(action ?? ''))
      ) {
        await this.persist();
        if (defaults.broadcast.length) this.broadcast(defaults.broadcast);
      }
      await this.scheduleEmptyRoom();
      if (!result.status) {
        await this.scheduleMediaCleanup();
        this.broadcast(result.messages ?? []);
        for (const { userId, message } of result.directMessages ?? [])
          this.delivery.sendToUser(userId, [message]);
        if (
          this.snapshot.liveAssistant &&
          ['live.reserve', 'live.heartbeat'].includes(action ?? '')
        )
          await this.scheduleSweep(
            expiryDeadline(this.snapshot.liveAssistant.expiresAt, Date.now())
          );
      }
      return roomServiceResponse(result);
    }
    if (url.pathname === '/room-device') {
      const body = (await request.json().catch(() => null)) as {
        mode?: string;
      } | null;
      return handleMeetRoomDevice({
        snapshot: this.snapshot,
        token,
        features: meetClassFeatures(this.env),
        body,
        assign: (snapshot) => void (this.snapshot = snapshot),
        connectionState: () => this.roomTranscript.observeConnections(),
        persist: () => this.persist(),
        scheduleEmptyRoom: () => this.scheduleEmptyRoom(),
        sendToUser: (userId, messages) =>
          this.delivery.sendToUser(userId, messages),
        broadcast: (messages) => this.broadcast(messages),
        sendToManagers: (messages) => this.delivery.sendToManagers(messages),
        disconnect: (userIds) => this.delivery.disconnect(userIds),
      });
    }
    if (url.pathname === '/room-state')
      return handleMeetRoomState(request, url, token, this.env, {
        read: () => this.snapshot,
        commit: async (updated) => {
          this.snapshot = updated.state;
          await this.persist();
          await this.scheduleMediaCleanup();
          this.broadcast(updated.broadcast);
        },
      });
    const previous = this.snapshot.presence[token.userId];
    if (
      previous &&
      Date.now() - Date.parse(previous.lastSeenAt) >= 30_000 &&
      !this.sockets().some(
        (socket) =>
          socket.readyState === WebSocket.OPEN &&
          this.delivery.tokenOf(socket)?.userId === token.userId
      )
    ) {
      const expired = releaseParticipant(
        this.snapshot,
        token.userId,
        token.roomId,
        meetClassFeatures(this.env)
      );
      this.snapshot = expired.state;
      await this.persist();
      this.broadcast(expired.broadcast);
      this.delivery.sendToManagers(expired.toManagers);
    }
    if (hasMeetMediaContextConflict(this.snapshot, token))
      return new Response(null, { status: 409 });
    const { 0: client, 1: server } = new WebSocketPair();

    server.serializeAttachment({
      token,
      consentConnectedAt: Date.now(),
      supportsPresenceDelta: url.searchParams.get('presenceDelta') === '1',
    } satisfies MeetRoomSocketAttachment);
    this.state.acceptWebSocket(server);

    const joinedAt = new Date().toISOString();
    const defaults = roomDefaults(this.snapshot, token, this.env, joinedAt);
    this.snapshot = defaults.state;
    const outcome = admitOrHold(
      this.snapshot,
      token,
      joinedAt,
      meetClassFeatures(this.env)
    );
    this.snapshot = outcome.state;
    if (
      token.guest &&
      activeMeetEvent(this.snapshot.settings?.eventModeExpiresAt) &&
      !outcome.disconnect.includes(token.userId)
    ) {
      const accountId = token.accountId ?? token.userId;
      for (const socket of this.sockets()) {
        if (socket === server || socket.readyState !== WebSocket.OPEN) continue;
        const prior = this.delivery.tokenOf(socket);
        if (prior?.guest && (prior.accountId ?? prior.userId) === accountId)
          socket.close(1000, 'guest connection replaced');
      }
    }
    this.snapshot = this.roomTranscript.observeConnections(undefined, token);
    const now = Date.now();
    await this.scheduleMediaCleanup(now);
    if (this.snapshot.budget?.expiresAt !== undefined && !this.snapshot.ended)
      await this.scheduleSweep(
        expiryDeadline(this.snapshot.budget.expiresAt, now)
      );
    if (
      !(token.excludeBilling || token.excludeAnalytics || token.qaTest) &&
      this.snapshot.usage &&
      this.snapshot.presence[token.userId]
    )
      if (Object.keys(this.snapshot.usage.devices).length < 4096)
        this.snapshot.usage.devices[token.userId] = true;
      else if (!this.snapshot.usage.devices[token.userId])
        this.snapshot.usage.limitedReports =
          (this.snapshot.usage.limitedReports ?? 0) + 1;
    await this.persist();

    if (defaults.broadcast.length) this.broadcast(defaults.broadcast);
    if (this.snapshot.eventRoom) await this.scheduleEmptyRoom();
    this.delivery.notifyJoin(server, outcome, this.broadcast);
    this.delivery.sendJoinSnapshot(server, token);

    this.delivery.disconnect(outcome.disconnect);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer) {
    await this.load();

    const token = this.delivery.tokenOf(socket);
    if (token) this.roomName = token.roomId;
    if (!token) {
      this.delivery.sendTo(socket, { error: 'unauthenticated', type: 'error' });
      return;
    }

    const policy = this.eventFence.check(token);
    if (policy && !(await policy)) return;
    if (!isMeetMessageWithinLimit(raw)) {
      this.delivery.sendTo(socket, {
        error: 'message_too_large',
        type: 'error',
      });
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(
        typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
      );
    } catch {
      this.delivery.sendTo(socket, { error: 'malformed_json', type: 'error' });
      return;
    }
    if (!(token.excludeBilling || token.excludeAnalytics || token.qaTest)) {
      this.snapshot.usage ??= createRoomUsage();
      this.snapshot.usage.webSocketMessages++;
    }
    const parsed = readMeetClientFrame(json);
    if (!parsed.success) {
      this.delivery.sendTo(socket, parsed.reply);
      return;
    }

    const admitted = this.snapshot.presence[token.userId];
    const message = parsed.data;
    if (
      message.type === 'presence.resync' &&
      admitted &&
      !this.snapshot.ended
    ) {
      this.delivery.sendTo(socket, this.presence.full(token.roomId));
      return;
    }
    await this.commands.run(
      {
        ...roomCommand(message, token, this.env),
        requireAdmission: true,
        canCloseSubscriptions: () =>
          canCloseMeetSubscriptions(
            this.delivery.attachmentOf(socket)?.sessions,
            message
          ),
      },
      {
        read: () => this.snapshot,
        replyOnly: (replies) => this.delivery.sendToSocket(socket, replies),
        commit: (result) => {
          recordMeetSubscriptionOperation(
            socket,
            this.delivery.attachmentOf(socket),
            message,
            result.reply
          );
          return this.flush(socket, result);
        },
        runSfu: (intent) =>
          runRoomSfuIntent(this.sfuClient(), this.env, intent),
      }
    );
  }

  private async flush(socket: WebSocket, result: MeetRoomOutcome) {
    const deferred = this.deferWrite(this.snapshot, result);
    this.snapshot = result.state;
    this.snapshot = this.roomTranscript.observeConnections();
    if (!deferred || this.snapshot !== result.state) await this.persist();
    await this.scheduleEmptyRoom();
    await this.scheduleMediaCleanup();
    this.delivery.sendToSocket(socket, result.reply);
    this.broadcast(result.broadcast);
    this.delivery.sendToManagers(result.toManagers);
    for (const entry of result.direct)
      this.delivery.sendToUser(entry.userId, [entry.message]);
    this.delivery.disconnect(result.disconnect);
  }

  async webSocketClose(socket: WebSocket, code: number) {
    await this.releaseSocket(socket, code !== 1000);
  }

  async webSocketError(socket: WebSocket) {
    await this.releaseSocket(socket, true);
  }

  private async releaseSocket(socket: WebSocket, recoverable = false) {
    await this.load();
    const token = this.delivery.tokenOf(socket);
    if (!token) return;
    if (
      !this.snapshot.presence[token.userId] &&
      !this.snapshot.waiting[token.userId]
    )
      return;

    // Only drop presence once the participant has no socket left, so a page
    // with two tabs does not remove itself from the room.
    const stillConnected = this.sockets().some(
      (candidate) =>
        candidate !== socket &&
        candidate.readyState === WebSocket.OPEN &&
        this.delivery.tokenOf(candidate)?.userId === token.userId
    );
    if (stillConnected) return;
    if (recoverable && this.snapshot.presence[token.userId]) {
      // Keep SFU tracks during the existing 30-second presence grace period.
      // The alarm retires them if the same device does not reconnect.
      this.snapshot.presence = {
        ...this.snapshot.presence,
        [token.userId]: {
          ...this.snapshot.presence[token.userId]!,
          lastSeenAt: new Date().toISOString(),
        },
      };
      this.snapshot = this.roomTranscript.observeConnections(socket, token);
      await this.persist();
      await this.scheduleSweep();
      return;
    }

    this.snapshot = accountRoomTime(this.snapshot, Date.now());
    const outcome = releaseParticipant(
      this.snapshot,
      token.userId,
      token.roomId,
      meetClassFeatures(this.env)
    );
    this.snapshot = outcome.state;
    this.snapshot = this.roomTranscript.observeConnections(socket, token);
    await this.persist();
    await this.scheduleEmptyRoom();
    await this.scheduleMediaCleanup();
    this.broadcast(outcome.broadcast);
    this.delivery.sendToManagers(outcome.toManagers);
  }
  private scheduleSweep(deadline = Date.now() + PRESENCE_SWEEP_MS) {
    return armRoomAlarm(this.state.storage, deadline, Date.now());
  }
  private scheduleMediaCleanup(now = Date.now()) {
    return schedulePendingMediaCleanup(
      this.snapshot.budget,
      now,
      (d) => this.scheduleSweep(d),
      mediaCleanupFenced(this.env.MEET_MEDIA_CLEANUP_DISABLED)
    );
  }

  async alarm() {
    await this.load(true);
    const now = Date.now();
    await prunePersonalReceiptStorage(this.state.storage, now);
    if (this.eventFence.deadline() !== undefined) await this.eventFence.check();
    if (
      await wakeAttendanceCopies({
        env: this.env,
        storage: this.state.storage,
        now,
        snapshot: this.snapshot,
        roomName: this.roomName,
        waitUntil: (task) => this.state.waitUntil?.(task),
        persist: () => this.persist(),
      })
    )
      return;
    await selfOutbox.deliver({
      env: this.env,
      roomName: this.roomName,
      now,
      read: () => this.snapshot,
      commit: this.commitSnapshot,
    });
    const features = meetClassFeatures(this.env);
    const retained = retainRoomAttendance(this.snapshot, features, now);
    if (retained !== this.snapshot) await this.commitSnapshot(retained);
    const emptyVersion = this.snapshot.lifecycle?.version;
    const expiredBudget = expireRoomBudget(this.snapshot, now, features);
    if (expiredBudget) {
      await this.commitSnapshot(expiredBudget.state);
      this.broadcast(expiredBudget.broadcast);
      this.delivery.disconnect(expiredBudget.disconnect);
    }
    const mediaCleanupDisabled = mediaCleanupFenced(
      this.env.MEET_MEDIA_CLEANUP_DISABLED
    );
    await cleanupRoomPublications({
      readSnapshot: () => this.snapshot,
      now,
      disabled: mediaCleanupDisabled,
      closeTracks: (input) => this.sfuClient().closeTracks(input),
      getSession: (sessionId) => this.sfuClient().getSession(sessionId),
      persist: this.commitSnapshot,
    });
    const expiredLive = expireRoomLive(this.snapshot);
    if (expiredLive) {
      await this.commitSnapshot(expiredLive.state);
      this.broadcast(expiredLive.messages);
    }

    const sockets = this.sockets();
    const connectedUserIds = this.delivery.connectedUsers();
    const accounted = accountRoomTime(this.snapshot, Date.now());
    if (accounted !== this.snapshot) await this.commitSnapshot(accounted);
    await pruneExpiredRoomPresence({
      snapshot: this.snapshot,
      sockets,
      connectedUserIds,
      now: Date.now(),
      features,
      tokenOf: (socket) => this.delivery.tokenOf(socket),
      commit: this.commitSnapshot,
      broadcast: (messages) => this.broadcast(messages),
      sendToManagers: (messages) => this.delivery.sendToManagers(messages),
    });

    const observed = observeRoomConnections(
      this.snapshot,
      connectedUserIds,
      Date.now()
    );
    if (observed !== this.snapshot) await this.commitSnapshot(observed);
    const empty = expireEmptyRoom(
      this.snapshot,
      emptyVersion,
      connectedUserIds,
      Date.now(),
      meetClassFeatures(this.env)
    );
    if (empty) {
      await this.commitSnapshot(empty.state);
      this.broadcast(empty.broadcast);
      this.delivery.disconnect(empty.disconnect);
    }
    const expiredUploads = expireChatUploadReservations(this.snapshot, now);
    if (expiredUploads !== this.snapshot)
      await this.commitSnapshot(expiredUploads);
    await scheduleRoomFollowUps({
      snapshot: this.snapshot,
      connectedUserIds,
      now: Date.now(),
      mediaCleanupDisabled,
      scheduleSweep: (deadline) => this.scheduleSweep(deadline),
      scheduleEmptyRoom: () => this.scheduleEmptyRoom(),
    });
  }
}
