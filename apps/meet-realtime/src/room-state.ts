import type { ServerWebSocket } from 'bun';
import {
  createMeetRoomSnapshot,
  type MeetRealtimeServerMessage,
  type MeetRealtimeTokenPayload,
  type MeetRoomSnapshot,
  receivesMeetManagerMessage,
  receivesMeetToolFrame,
  withMeetRoomAdmin,
} from '../../../packages/realtime/src/meet';
import { createMeetRoomAccountAlias } from '../../../packages/realtime/src/meet/room-account-alias';
import { meetFrameForViewer } from '../../../packages/realtime/src/meet/room-viewer-identity';

export type MeetWebSocket = ServerWebSocket<{
  token: MeetRealtimeTokenPayload;
}>;

type RoomState = {
  clients: Set<MeetWebSocket>;
  snapshot: MeetRoomSnapshot;
};

export const rooms = new Map<string, RoomState>();
/** What a socket without a room is measured against: nobody is admitted. */
const NO_ROOM = { presence: {}, waiting: {} };

export function getRoom(roomId: string): RoomState {
  const existing = rooms.get(roomId);
  if (existing) return existing;

  const created: RoomState = {
    clients: new Set<MeetWebSocket>(),
    snapshot: createMeetRoomSnapshot(),
  };
  rooms.set(roomId, created);
  return created;
}

const accountAlias = createMeetRoomAccountAlias(
  () => process.env.MEET_REALTIME_TOKEN_SECRET
);

export function send(ws: MeetWebSocket, message: MeetRealtimeServerMessage) {
  // The same rule as the Durable Object: private activity views and the board
  // reach only people admitted at this moment, in a room that has not ended.
  const snapshot = rooms.get(ws.data.token.roomId)?.snapshot ?? NO_ROOM;
  const token = withMeetRoomAdmin(snapshot, ws.data.token);
  if (!receivesMeetToolFrame(snapshot, token, message)) return;
  // Viewers outside the workspace never receive other people's account ids.
  ws.send(JSON.stringify(meetFrameForViewer(message, token, accountAlias)));
}

function eachClient(
  roomId: string,
  visit: (client: MeetWebSocket) => void,
  except?: MeetWebSocket
) {
  const room = rooms.get(roomId);
  if (!room) return;

  for (const client of room.clients) {
    if (client === except || client.readyState !== 1) continue;
    visit(client);
  }
}

export function broadcast(
  roomId: string,
  messages: MeetRealtimeServerMessage[],
  except?: MeetWebSocket
) {
  if (!messages.length) return;
  eachClient(
    roomId,
    (client) => {
      const admitted =
        getRoom(roomId).snapshot.presence[client.data.token.userId];
      for (const message of messages) {
        if (
          message.type !== 'room.ended' &&
          !(
            message.type === 'participant.removed' &&
            message.userId === client.data.token.userId
          ) &&
          !admitted
        )
          continue;
        send(client, message);
      }
    },
    except
  );
}

export function sendToUser(
  roomId: string,
  userId: string,
  messages: MeetRealtimeServerMessage[]
) {
  if (!messages.length) return;
  eachClient(roomId, (client) => {
    if (client.data.token.userId !== userId) return;
    for (const message of messages) send(client, message);
  });
}

export function sendToManagers(
  roomId: string,
  messages: MeetRealtimeServerMessage[]
) {
  if (!messages.length) return;
  const snapshot = rooms.get(roomId)?.snapshot ?? NO_ROOM;
  if (snapshot.ended) return;
  // The same rule as the Durable Object: the activity view also reaches
  // workspace co-hosts, and nothing else for managers does.
  eachClient(roomId, (client) => {
    const token = withMeetRoomAdmin(snapshot, client.data.token);
    if (!snapshot.presence[token.userId] || snapshot.waiting[token.userId])
      return;
    for (const message of messages)
      if (receivesMeetManagerMessage(token, message)) send(client, message);
  });
}

export function disconnectUsers(roomId: string, userIds: string[]) {
  if (!userIds.length) return;
  const targets = new Set(userIds);
  eachClient(roomId, (client) => {
    if (targets.has(client.data.token.userId)) {
      client.close(4403, 'removed_from_room');
    }
  });
}

/** True when the participant still holds another socket in the room. */
export function hasOtherSocket(
  roomId: string,
  userId: string,
  except: MeetWebSocket
) {
  const room = rooms.get(roomId);
  if (!room) return false;

  for (const client of room.clients) {
    if (client !== except && client.data.token.userId === userId) return true;
  }
  return false;
}
