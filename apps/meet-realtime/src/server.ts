import {
  accountRoomTime,
  activeMeetEvent,
  admitOrHold,
  CloudflareSfuClient,
  closeBudgetPublications,
  deferBudgetCleanup,
  describeProviderCleanupError,
  expireRoomBudget,
  isMediaCleanupDue,
  MEET_MEDIA_CLEANUP_MAX_ATTEMPTS,
  mediaCleanupFenced,
  MeetCommandExecutor,
  type MeetRealtimeTokenPayload,
  type MeetRoomOutcome,
  type MeetSfuIntent,
  meetPresenceMessage,
  readMeetClientFrame,
  mergePublicationCleanup,
  pruneMeetPresence,
  releaseParticipant,
  remoteMeetTracks,
  withMeetRoomAdmin,
} from '../../../packages/realtime/src/meet';
import { hasMeetMediaContextConflict } from '../../../packages/realtime/src/meet/room-media-role';
import { publicationCleanupKey } from '../../../packages/realtime/src/meet/room-tracks';

import {
  broadcast,
  disconnectUsers,
  getRoom,
  hasOtherSocket,
  type MeetWebSocket,
  rooms,
  send,
  sendToManagers,
  sendToUser,
} from './room-state';
import { verifyMeetRealtimeJoinToken } from './token';

type SfuClient = Pick<
  CloudflareSfuClient,
  'addTracks' | 'closeTracks' | 'createSession' | 'renegotiate' | 'updateTracks'
>;

export type MeetRealtimeServerOptions = {
  port?: number;
  sfuClient?: SfuClient;
  mediaCleanupDisabled?: boolean;
};

const commands = new MeetCommandExecutor();
const PRESENCE_SWEEP_MS = 10_000;

function runSfuIntent(intent: MeetSfuIntent, client: SfuClient) {
  const { message } = intent;

  if (message.type === 'sfu.session.create') {
    return client.createSession(message.sessionDescription);
  }
  if (
    message.type === 'sfu.tracks.publish' ||
    message.type === 'sfu.tracks.subscribe'
  ) {
    return client.addTracks(message);
  }
  if (message.type === 'sfu.renegotiate') {
    return client.renegotiate(message);
  }
  if (message.type === 'sfu.tracks.update') {
    return client.updateTracks(message);
  }
  return client.closeTracks(message);
}

function flush(ws: MeetWebSocket, outcome: MeetRoomOutcome) {
  const { roomId } = ws.data.token;
  const room = getRoom(roomId);
  room.snapshot = outcome.state;

  for (const message of outcome.reply) send(ws, message);
  broadcast(roomId, outcome.broadcast);
  sendToManagers(roomId, outcome.toManagers);
  for (const entry of outcome.direct) {
    sendToUser(roomId, entry.userId, [entry.message]);
  }

  disconnectUsers(roomId, outcome.disconnect);
}

async function handleMessage(
  ws: MeetWebSocket,
  raw: string,
  getSfuClient: () => SfuClient
) {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    send(ws, { error: 'malformed_json', type: 'error' });
    return;
  }

  const parsed = readMeetClientFrame(json);
  if (!parsed.success) {
    send(ws, parsed.reply);
    return;
  }

  const room = getRoom(ws.data.token.roomId);
  await commands.run(
    {
      message: parsed.data,
      now: new Date().toISOString(),
      token: withMeetRoomAdmin(room.snapshot, ws.data.token),
      requireAdmission: true,
    },
    {
      read: () => room.snapshot,
      commit: (result) => flush(ws, result),
      runSfu: (intent) => runSfuIntent(intent, getSfuClient()),
    }
  );
}

export function createMeetRealtimeServer(
  options: MeetRealtimeServerOptions = {}
) {
  const cleanupInFlight = new Set<string>();
  let sfuClient = options.sfuClient;
  const getSfuClient = () => {
    sfuClient ??= new CloudflareSfuClient();
    return sfuClient;
  };

  const sweep = setInterval(() => {
    for (const [roomId, room] of rooms.entries()) {
      const connected = new Set(
        [...room.clients]
          .filter((socket) => socket.readyState === 1)
          .map((socket) => socket.data.token.userId)
      );
      const expiredBudget = expireRoomBudget(room.snapshot);
      if (expiredBudget) {
        room.snapshot = expiredBudget.state;
        broadcast(roomId, expiredBudget.broadcast);
        disconnectUsers(roomId, expiredBudget.disconnect);
      }
      const now = Date.now();
      const cleanupDisabled =
        options.mediaCleanupDisabled ??
        mediaCleanupFenced(process.env.MEET_MEDIA_CLEANUP_DISABLED);
      if (
        !cleanupDisabled &&
        isMediaCleanupDue(room.snapshot.budget, now) &&
        !cleanupInFlight.has(roomId)
      ) {
        cleanupInFlight.add(roomId);
        const cleanupStarted = room.snapshot;
        const reserved = deferBudgetCleanup(cleanupStarted, now);
        room.snapshot = reserved;
        void closeBudgetPublications(
          reserved,
          (input) => getSfuClient().closeTracks(input),
          async (progress) => {
            room.snapshot = mergePublicationCleanup(
              room.snapshot,
              cleanupStarted,
              progress
            );
          },
          (sessionId) => getSfuClient().getSession(sessionId)
        )
          .then((snapshot) => {
            room.snapshot = mergePublicationCleanup(
              room.snapshot,
              cleanupStarted,
              snapshot
            );
          })
          .catch((error: unknown) => {
            const attempted = new Set(
              (cleanupStarted.budget?.pendingPublications ?? []).map(
                publicationCleanupKey
              )
            );
            if (
              room.snapshot.budget?.pendingPublications?.some(
                (track) => !attempted.has(publicationCleanupKey(track))
              )
            ) {
              room.snapshot = deferBudgetCleanup(
                room.snapshot,
                Date.now(),
                cleanupStarted
              );
            }
            const budget = room.snapshot.budget;
            const details = {
              ...describeProviderCleanupError(error),
              attempts: budget?.cleanupAttempts ?? 0,
              maxAttempts: MEET_MEDIA_CLEANUP_MAX_ATTEMPTS,
              remaining: budget?.pendingPublications?.length ?? 0,
            };
            if (budget?.cleanupStopped) {
              console.error(
                'Meeting media cleanup stopped after retry budget exhausted',
                details
              );
            } else {
              console.warn(
                'Meeting media cleanup deferred; provider confirmation is still pending',
                details
              );
            }
          })
          .finally(() => cleanupInFlight.delete(roomId));
      }
      room.snapshot = accountRoomTime(room.snapshot, Date.now());
      room.snapshot = pruneMeetPresence(room.snapshot, Date.now(), connected);
      broadcast(roomId, [meetPresenceMessage(room.snapshot, roomId)]);
    }
  }, PRESENCE_SWEEP_MS);

  const server = Bun.serve<{ token: MeetRealtimeTokenPayload }>({
    fetch(request, server) {
      const url = new URL(request.url);

      if (url.pathname === '/health') {
        return Response.json({ ok: true });
      }

      if (url.pathname !== '/realtime') {
        return new Response('Not found', { status: 404 });
      }

      const token = verifyMeetRealtimeJoinToken(
        url.searchParams.get('token') ?? ''
      );
      if (!token) {
        return new Response('Unauthorized', { status: 401 });
      }

      const existing = rooms.get(token.roomId);
      if (existing && hasMeetMediaContextConflict(existing.snapshot, token))
        return new Response(null, { status: 409 });
      const upgraded = server.upgrade(request, { data: { token } });

      return upgraded
        ? undefined
        : new Response('Expected WebSocket upgrade', { status: 426 });
    },
    port: options.port ?? Number(process.env.PORT ?? 7816),
    websocket: {
      close(ws) {
        const { roomId, userId } = ws.data.token;
        const room = rooms.get(roomId);
        room?.clients.delete(ws);
        if (!room || hasOtherSocket(roomId, userId, ws)) return;

        room.snapshot = accountRoomTime(room.snapshot, Date.now());
        const outcome = releaseParticipant(room.snapshot, userId, roomId);
        room.snapshot = outcome.state;
        broadcast(roomId, outcome.broadcast);
        sendToManagers(roomId, outcome.toManagers);
      },
      message(ws, message) {
        if (String(message) === 'meet:ping') {
          ws.send('meet:pong');
          return;
        }
        handleMessage(ws, String(message), getSfuClient).catch((error) => {
          send(ws, {
            error: error instanceof Error ? error.message : 'unknown_error',
            type: 'error',
          });
        });
      },
      open(ws) {
        const room = getRoom(ws.data.token.roomId);
        const token = withMeetRoomAdmin(room.snapshot, ws.data.token);
        room.clients.add(ws);

        const outcome = admitOrHold(
          room.snapshot,
          token,
          new Date().toISOString()
        );
        room.snapshot = outcome.state;
        if (
          token.guest &&
          activeMeetEvent(room.snapshot.settings?.eventModeExpiresAt) &&
          !outcome.disconnect.includes(token.userId)
        ) {
          const accountId = token.accountId ?? token.userId;
          for (const client of room.clients) {
            const prior = client.data.token;
            if (
              client !== ws &&
              prior.guest &&
              (prior.accountId ?? prior.userId) === accountId
            )
              client.close(1000, 'guest connection replaced');
          }
        }

        for (const message of outcome.reply) send(ws, message);
        broadcast(token.roomId, outcome.broadcast);
        sendToManagers(token.roomId, outcome.toManagers);

        disconnectUsers(token.roomId, outcome.disconnect);
        if (room.snapshot.ended || !room.snapshot.presence[token.userId])
          return;

        send(ws, meetPresenceMessage(room.snapshot, token.roomId));
        for (const track of remoteMeetTracks(room.snapshot, token.userId)) {
          send(ws, {
            sessionId: track.sessionId,
            tracks: [track],
            type: 'track.published',
            userId: track.userId,
          });
        }
      },
    },
  });
  const stop = server.stop.bind(server);
  server.stop = (...args) => {
    clearInterval(sweep);
    return stop(...args);
  };
  return server;
}
