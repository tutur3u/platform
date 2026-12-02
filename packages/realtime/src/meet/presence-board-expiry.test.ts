import { afterEach, describe, expect, it, vi } from 'vitest';
import { boardPresenceKey } from './board-presence';
import { getMeetRealtimeScopesForRole } from './permissions';
import {
  type MeetRealtimePresence,
  meetRealtimeTokenPayloadSchema,
} from './primitives';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetPresenceMessage,
} from './room';
import { MeetPresencePublisher } from './room-presence-diff';

const hostId = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const otherId = '6a0d8e4b-3f2c-4b1a-9e8d-7c6b5a4f3e2d';
const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const wsId = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const roomId = `${wsId}:${meetingId}`;
const key = boardPresenceKey(
  'board-presence-test-secret',
  meetingId,
  '3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
);
const expiresAt = 1_800_000_000;

const token = meetRealtimeTokenPayloadSchema.parse({
  role: 'host',
  admission: 'open',
  userId: hostId,
  displayName: 'Host',
  roomId,
  meetingId,
  wsId,
  exp: 2_000_000_000,
  limits: {},
  scopes: getMeetRealtimeScopesForRole('host'),
});

/** A room whose host joined a board, with no update since. */
function quietRoom() {
  const state = admitOrHold(
    createMeetRoomSnapshot(),
    token,
    new Date(0).toISOString()
  ).state;
  const host: MeetRealtimePresence = {
    ...state.presence[hostId]!,
    activeActivityId: 'board',
    activeBoardKey: key,
    activeBoardExpiresAt: expiresAt,
  };
  return { ...state, presence: { [hostId]: host } };
}

const boardOf = (presence: readonly MeetRealtimePresence[], id = hostId) => {
  const person = presence.find((entry) => entry.userId === id);
  return { key: person?.activeBoardKey, at: person?.activeBoardExpiresAt };
};

afterEach(() => {
  vi.useRealTimers();
});

describe('lapsed board keys on the wire', () => {
  it('leaves a lapsed key out of a resync with no update since', () => {
    const publisher = new MeetPresencePublisher();
    publisher.restore(quietRoom());
    expect(boardOf(publisher.full(roomId, expiresAt - 1).presence).key).toBe(
      key
    );
    expect(boardOf(publisher.full(roomId, expiresAt).presence)).toEqual({
      key: undefined,
      at: undefined,
    });
  });

  it('leaves a lapsed key out of every full presence message', () => {
    vi.useFakeTimers({ now: expiresAt * 1000 });
    const message = meetPresenceMessage(quietRoom(), roomId);
    expect(message.type).toBe('presence');
    if (message.type !== 'presence') return;
    expect(boardOf(message.presence).key).toBeUndefined();
    expect(message.presence[0]?.activeActivityId).toBe('board');
  });

  it('sends a lapsed key removed with the next delta', async () => {
    vi.useFakeTimers({ now: expiresAt * 1000 });
    const room = quietRoom();
    const publisher = new MeetPresencePublisher();
    publisher.restore(room);
    const host = room.presence[hostId]!;
    const changed = {
      presence: { ...room.presence, [otherId]: { ...host, userId: otherId } },
    };
    const sent: unknown[] = [];
    await publisher.persist(
      changed,
      async () => {},
      (create) => sent.push(create(roomId)),
      () => {}
    );
    await vi.advanceTimersByTimeAsync(60);
    const [delta] = sent as {
      upserted: MeetRealtimePresence[];
    }[];
    expect(boardOf(delta?.upserted ?? []).key).toBeUndefined();
    expect(boardOf(delta?.upserted ?? [], otherId).key).toBeUndefined();
    expect(delta?.upserted.map((person) => person.userId).sort()).toEqual(
      [hostId, otherId].sort()
    );
  });
});
