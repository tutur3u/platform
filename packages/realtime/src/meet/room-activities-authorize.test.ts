import { describe, expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  type MeetRealtimeTokenPayload,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { type RoomServiceState, roomService } from './room-service';

const WS = '11111111-1111-4111-8111-111111111111';
const MEETING = '22222222-2222-4222-8222-222222222222';
const HOST = '33333333-3333-4333-8333-333333333333';
const COHOST = '44444444-4444-4444-8444-444444444444';
const MEMBER = '55555555-5555-4555-8555-555555555555';
const NOW = '2026-11-27T00:00:00.000Z';

function makeToken(
  overrides: Partial<MeetRealtimeTokenPayload> = {}
): MeetRealtimeTokenPayload {
  return meetRealtimeTokenPayloadSchema.parse({
    userId: HOST,
    accountId: HOST,
    wsId: WS,
    meetingId: MEETING,
    roomId: `${WS}:${MEETING}`,
    displayName: 'Host',
    role: 'host',
    mode: 'call',
    limits: {},
    scopes: ['meet:server', 'meet:workspace-member'],
    exp: 9_999_999_999,
    ...overrides,
  });
}

function makeRoom(opts?: {
  ended?: boolean;
  presentIds?: string[];
  approvedTokens?: MeetRealtimeTokenPayload[];
  /** Accounts that were approved and then left: approval stays, the seat goes. */
  departedIds?: string[];
}): RoomServiceState {
  let state: RoomServiceState = createMeetRoomSnapshot();
  for (const tok of opts?.approvedTokens ?? []) {
    state = admitOrHold(state, tok, NOW).state;
  }
  const presence: typeof state.presence = { ...state.presence };
  for (const [key, person] of Object.entries(presence))
    if (opts?.departedIds?.includes(person.accountId ?? person.userId))
      delete presence[key];
  for (const id of opts?.presentIds ?? []) {
    presence[id] = {
      userId: id,
      accountId: id,
      displayName: 'User',
      role: 'speaker',
      joinedAt: NOW,
      lastSeenAt: NOW,
      media: {
        audioEnabled: false,
        videoEnabled: false,
        screenEnabled: false,
      },
    };
  }
  return {
    ...state,
    ended: opts?.ended ?? false,
    presence,
  };
}

describe('roomService activities.authorize', () => {
  it('allows a present host and returns admitted: true', () => {
    const res = roomService(makeRoom({ presentIds: [HOST] }), makeToken(), {
      action: 'activities.authorize',
    });
    expect(res.status).toBeUndefined();
    expect(res.body).toEqual({ ok: true, admitted: true });
  });

  it('allows a seated workspace co-host', () => {
    const cohostToken = makeToken({
      userId: COHOST,
      accountId: COHOST,
      role: 'speaker',
      scopes: ['meet:server', 'meet:workspace-member', 'class:cohost'],
    });
    const res = roomService(
      makeRoom({ approvedTokens: [cohostToken], presentIds: [COHOST] }),
      cohostToken,
      { action: 'activities.authorize' }
    );
    expect(res.status).toBeUndefined();
    expect(res.body).toEqual({ ok: true, admitted: true });
  });

  it('refuses an approved co-host who is no longer seated', () => {
    const cohostToken = makeToken({
      userId: COHOST,
      accountId: COHOST,
      role: 'speaker',
      scopes: ['meet:server', 'meet:workspace-member', 'class:cohost'],
    });
    const room = makeRoom({
      approvedTokens: [cohostToken],
      departedIds: [COHOST],
    });
    expect(room.approved?.[COHOST]).toBeDefined();
    expect(Object.keys(room.presence)).toHaveLength(0);
    const res = roomService(room, cohostToken, {
      action: 'activities.authorize',
    });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Forbidden' });
  });

  it('refuses an approved host who has departed the room', () => {
    const hostToken = makeToken();
    const res = roomService(
      makeRoom({ approvedTokens: [hostToken], departedIds: [HOST] }),
      hostToken,
      { action: 'activities.authorize' }
    );
    expect(res.status).toBe(403);
  });

  it('refuses an approved co-host once the meeting has ended', () => {
    const cohostToken = makeToken({
      userId: COHOST,
      accountId: COHOST,
      role: 'speaker',
      scopes: ['meet:server', 'meet:workspace-member', 'class:cohost'],
    });
    const res = roomService(
      makeRoom({
        approvedTokens: [cohostToken],
        ended: true,
        presentIds: [COHOST],
      }),
      cohostToken,
      { action: 'activities.authorize' }
    );
    expect(res.status).toBe(409);
  });

  it('returns 409 when the meeting has ended', () => {
    const res = roomService(
      makeRoom({ ended: true, presentIds: [HOST] }),
      makeToken(),
      { action: 'activities.authorize' }
    );
    expect(res.status).toBe(409);
  });

  it('returns 403 when caller is neither present nor approved', () => {
    const res = roomService(makeRoom(), makeToken(), {
      action: 'activities.authorize',
    });
    expect(res.status).toBe(403);
  });

  it('returns 403 for a present member who cannot run activities', () => {
    const res = roomService(
      makeRoom({ presentIds: [MEMBER] }),
      makeToken({
        userId: MEMBER,
        accountId: MEMBER,
        role: 'speaker',
        scopes: ['meet:server', 'meet:workspace-member'],
      }),
      { action: 'activities.authorize' }
    );
    expect(res.status).toBe(403);
  });

  it('returns 403 for a guest token', () => {
    const res = roomService(
      makeRoom({ presentIds: [MEMBER] }),
      makeToken({
        userId: MEMBER,
        accountId: MEMBER,
        role: 'speaker',
        guest: true,
        scopes: ['meet:server'],
      }),
      { action: 'activities.authorize' }
    );
    expect(res.status).toBe(403);
  });
});
