import type { MeetRealtimeTokenPayload } from '../../../packages/realtime/src/meet/primitives';
import {
  MEET_EVENT_ROOM_POLICY_PATH,
  signEventRoomPolicyTicket,
} from '../../../packages/realtime/src/meet/event-room-policy-ticket';
import { endMeetRoom } from '../../../packages/realtime/src/meet/room-ending';
import type { MeetRoomEnv } from './room-env';
import type { RoomServiceState } from './room-service';

const renewalMs = 60_000;
const maxRenewalFailures = 3;
const leaseMs = (maxRenewalFailures + 1) * renewalMs;

type FenceIO = {
  env: MeetRoomEnv;
  read: () => RoomServiceState;
  commit: (snapshot: RoomServiceState) => Promise<void>;
  occupied: () => boolean;
  disconnect: () => void;
};

async function readPolicy(env: MeetRoomEnv, roomId: string, now: number) {
  try {
    if (!env.MEET_EVENT_ROOMS_POLICY_WEB_ORIGIN) return 'unavailable';
    const url = new URL(
      MEET_EVENT_ROOM_POLICY_PATH,
      env.MEET_EVENT_ROOMS_POLICY_WEB_ORIGIN
    );
    if (
      url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && url.hostname === '127.0.0.1')
    )
      return 'unavailable';
    const meetingId = roomId.split(':')[1];
    if (!meetingId) return 'unavailable';
    const token = signEventRoomPolicyTicket(
      meetingId,
      env.MEET_REALTIME_TOKEN_SECRET,
      now
    );
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    });
    if (response.status === 204) return 'active';
    if (response.status === 410) return 'denied';
    if (response.status === 401) {
      console.warn(
        'Meet event room policy returned 401. Check MEET_REALTIME_TOKEN_SECRET on Web and Meet Realtime.'
      );
    }
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}

/** An active room holds a short policy lease; retirement is durable across restarts. */
export class EventRoomFence {
  private pending: Promise<boolean> | null = null;
  private retryJoinAt = 0;

  constructor(private readonly io: FenceIO) {}

  deadline() {
    const room = this.io.read();
    const event = room.eventRoom;
    if (!event || room.ended || event.stopped || !this.io.occupied())
      return undefined;
    return Math.min(event.checkedUntil, this.expiresAt(event));
  }

  private expiresAt(event: NonNullable<RoomServiceState['eventRoom']>) {
    return (
      event.expiresAt ?? event.checkedUntil + maxRenewalFailures * renewalMs
    );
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
    const occupied = this.io.occupied();
    if (this.io.env.MEET_EVENT_ROOMS_ENABLED === 'true') {
      if (
        eventRoom &&
        !eventRoom.resumeAfterPolicyCheck &&
        eventRoom.checkedUntil > now &&
        this.expiresAt(eventRoom) > now
      )
        return Promise.resolve(occupied || !eventRoom.renewalFailures);
      if (!occupied && this.retryJoinAt > now) return Promise.resolve(false);
    }
    this.pending ??= this.refresh(
      roomId,
      now,
      occupied,
      token?.eventRoom
    ).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async refresh(
    roomId: string,
    now: number,
    occupied: boolean,
    defaults?: MeetRealtimeTokenPayload['eventRoom']
  ) {
    const { env, read, commit, disconnect } = this.io;
    const previous = read().eventRoom;
    const expiresAt = previous && this.expiresAt(previous);
    const expired = occupied && expiresAt !== undefined && expiresAt <= now;
    const policy =
      env.MEET_EVENT_ROOMS_ENABLED !== 'true'
        ? 'denied'
        : expired
          ? 'unavailable'
          : await readPolicy(env, roomId, now);
    const withinLease = expiresAt === undefined || Date.now() < expiresAt;
    if (policy === 'active' && (!occupied || withinLease)) {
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
        ...(current.eventRoom?.resumeAfterPolicyCheck && {
          ended: false,
          endedAt: undefined,
        }),
        settings,
        ...(current.budget?.expiresAt === undefined
          ? {}
          : { budget: { ...current.budget, expiresAt: undefined } }),
        eventRoom: {
          roomId,
          checkedUntil: now + renewalMs,
          expiresAt: now + leaseMs,
        },
      });
      return true;
    }

    const current = read();
    if (policy === 'unavailable') {
      if (!occupied || expiresAt === undefined) {
        this.retryJoinAt = now + renewalMs;
        return false;
      }
      const renewalFailures = (previous?.renewalFailures ?? 0) + 1;
      if (withinLease && renewalFailures < maxRenewalFailures) {
        await commit({
          ...current,
          eventRoom: {
            roomId,
            checkedUntil: now + renewalMs,
            expiresAt,
            renewalFailures,
          },
        });
        return true;
      }
    }
    if (
      current.eventRoom &&
      !current.eventRoom.stopped &&
      (policy === 'denied' || !current.ended)
    ) {
      await commit({
        ...endMeetRoom(current, new Date().toISOString()),
        eventRoom: {
          roomId,
          checkedUntil: now,
          ...(policy === 'denied'
            ? { stopped: true }
            : { resumeAfterPolicyCheck: true }),
        },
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
