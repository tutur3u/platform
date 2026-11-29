import type { MeetRealtimeTokenPayload } from '../../../packages/realtime/src/meet/primitives';
import {
  MEET_EVENT_ROOM_POLICY_PATH,
  signEventRoomPolicyTicket,
} from '../../../packages/realtime/src/meet/event-room-policy-ticket';
import { endMeetRoom } from '../../../packages/realtime/src/meet/room-ending';
import type { MeetRoomEnv } from './room-env';
import type { RoomServiceState } from './room-service';

const leaseMs = 60_000;

type FenceIO = {
  env: MeetRoomEnv;
  read: () => RoomServiceState;
  commit: (snapshot: RoomServiceState) => Promise<void>;
  disconnect: () => void;
};

async function activePolicy(env: MeetRoomEnv, roomId: string, now: number) {
  try {
    if (!env.MEET_EVENT_ROOMS_POLICY_WEB_ORIGIN) return false;
    const url = new URL(
      MEET_EVENT_ROOM_POLICY_PATH,
      env.MEET_EVENT_ROOMS_POLICY_WEB_ORIGIN
    );
    if (
      url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && url.hostname === '127.0.0.1')
    )
      return false;
    const meetingId = roomId.split(':')[1];
    if (!meetingId) return false;
    const token = signEventRoomPolicyTicket(
      meetingId,
      env.MEET_REALTIME_TOKEN_SECRET,
      now
    );
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
    return response.status === 204;
  } catch {
    return false;
  }
}

/** An active room holds a short policy lease; retirement is durable across restarts. */
export class EventRoomFence {
  private pending: Promise<boolean> | null = null;

  constructor(private readonly io: FenceIO) {}

  deadline(sockets: WebSocket[]) {
    const room = this.io.read();
    if (
      !room.eventRoom ||
      room.ended ||
      room.eventRoom.stopped ||
      !(
        sockets.some((socket) => socket.readyState === WebSocket.OPEN) ||
        Object.keys(room.tracks).length
      )
    )
      return undefined;
    return room.eventRoom.checkedUntil;
  }

  check(token?: MeetRealtimeTokenPayload) {
    const { eventRoom } = this.io.read();
    if (token && !token.eventRoom)
      return eventRoom ? Promise.resolve(false) : null;
    if (
      token?.eventRoom &&
      (token.meetingApp !== 'meet' ||
        token.roomId !== `${token.wsId}:${token.meetingId}` ||
        (eventRoom && eventRoom.roomId !== token.roomId))
    )
      return Promise.resolve(false);
    const roomId = eventRoom?.roomId ?? token?.roomId;
    if (!roomId) return null;
    if (eventRoom?.stopped) return Promise.resolve(false);
    const now = Date.now();
    if (
      this.io.env.MEET_EVENT_ROOMS_ENABLED === 'true' &&
      eventRoom &&
      eventRoom.checkedUntil > now
    )
      return Promise.resolve(true);
    this.pending ??= this.refresh(roomId, now, token?.eventRoom).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async refresh(
    roomId: string,
    now: number,
    defaults?: MeetRealtimeTokenPayload['eventRoom']
  ) {
    const { env, read, commit, disconnect } = this.io;
    if (
      env.MEET_EVENT_ROOMS_ENABLED === 'true' &&
      (await activePolicy(env, roomId, now))
    ) {
      const current = read();
      const settings =
        !current.eventRoom && defaults
          ? {
              ...current.settings,
              shareNotes: false,
              allowAnonymousGuests: defaults.allowAnonymousGuests,
              skipLobby: !defaults.waitingRoom,
              joinQrPinned: defaults.pinnedQr,
              ...(defaults.defaultActivity
                ? { defaultActivity: `tool:${defaults.defaultActivity}` }
                : {}),
            }
          : current.settings;
      await commit({
        ...current,
        settings,
        ...(current.budget?.expiresAt === undefined
          ? {}
          : { budget: { ...current.budget, expiresAt: undefined } }),
        eventRoom: { roomId, checkedUntil: now + leaseMs },
      });
      return true;
    }

    const current = read();
    if (current.eventRoom && !current.eventRoom.stopped) {
      await commit({
        ...endMeetRoom(current, new Date().toISOString()),
        eventRoom: { roomId, checkedUntil: now, stopped: true },
      });
      disconnect();
    }
    return false;
  }
}

export function closeRoomSockets(
  sockets: WebSocket[],
  code: number,
  reason: string
) {
  for (const socket of sockets)
    if (socket.readyState === WebSocket.OPEN) socket.close(code, reason);
}
