import { describe, expect, it } from 'vitest';
import { canMeetRealtimeRunActivities, isMeetMediaLocked } from './permissions';
import { getMeetRealtimeScopesForRole } from './permissions';
import {
  type MeetRealtimeTokenPayload,
  meetRealtimeTokenPayloadSchema,
} from './primitives';
import { createMeetRoomSnapshot } from './room';
import {
  isMeetRoomAdmin,
  MEET_CLASS_COHOST_SCOPE,
  withMeetRoomAdmin,
} from './room-admins';
import { admitOrHold, decideRoomAdmission } from './room-admission';
import { applyMeetRoomCommand } from './room-commands';

const now = '2026-11-30T09:30:00.000Z';
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function token(n: number, role: 'host' | 'speaker', guest = false) {
  return meetRealtimeTokenPayloadSchema.parse({
    userId: id(n),
    ...(guest ? { guest: true } : { accountId: id(100 + n) }),
    role,
    exp: Date.parse(now) / 1000 + 600,
    meetingId: '11111111-1111-4111-8111-111111111111',
    wsId: '22222222-2222-4222-8222-222222222222',
    roomId: 'test:room-admins',
    limits: { maxParticipants: 10, maxPublishers: 10, maxViewers: 10 },
    scopes: getMeetRealtimeScopesForRole(role),
  });
}

const creator = token(1, 'host');
const member = token(2, 'speaker');
const other = token(3, 'speaker');
const guest = token(4, 'speaker', true);

function room() {
  let state = createMeetRoomSnapshot();
  for (const actor of [creator, member, other, guest])
    state = admitOrHold(state, actor, now).state;
  // Guests wait in the lobby; the host lets them in.
  for (const userId of Object.keys(state.waiting))
    state = decideRoomAdmission(
      state,
      { type: 'admission.decide', userId, admit: true },
      creator,
      now
    ).state;
  return state;
}

type State = ReturnType<typeof room>;
// The room acts with the token its socket delivery resolves.
const send = (
  state: State,
  actor: MeetRealtimeTokenPayload,
  message: Parameters<typeof applyMeetRoomCommand>[1]['message']
) =>
  applyMeetRoomCommand(state, {
    token: withMeetRoomAdmin(state, actor),
    now,
    message,
  });
const assign = (
  state: State,
  actor: MeetRealtimeTokenPayload,
  target: MeetRealtimeTokenPayload,
  admin: boolean
) =>
  send(state, actor, {
    type: 'participant.roomAdmin',
    requestId: 'role',
    userId: target.userId,
    admin,
  });
const publishMic = (state: State, actor: MeetRealtimeTokenPayload) =>
  send(state, actor, {
    type: 'sfu.tracks.publish',
    sessionId: actor.userId,
    requestId: 'pub',
    sessionDescription: { type: 'offer', sdp: 'fixture' },
    tracks: [
      { mid: '0', trackName: `${actor.userId}-audio`, location: 'local' },
    ],
  });

describe('room admins', () => {
  it('makes only the meeting creator a room admin by default', () => {
    const state = room();
    expect(isMeetRoomAdmin(withMeetRoomAdmin(state, creator))).toBe(true);
    for (const actor of [member, other, guest]) {
      expect(isMeetRoomAdmin(withMeetRoomAdmin(state, actor))).toBe(false);
      expect(isMeetRoomAdmin(state.presence[actor.userId]!)).toBe(false);
    }
  });

  it('reserves appointing and removing room admins for the host', () => {
    let state = room();
    expect(assign(state, member, other, true).reply[0]).toMatchObject({
      error: 'permission_denied',
    });
    state = assign(state, creator, member, true).state;
    for (const [target, admin] of [
      [other, true],
      [member, false],
      [guest, true],
    ] as const)
      expect(assign(state, member, target, admin).reply[0]).toMatchObject({
        requestId: 'role',
        error: 'permission_denied',
      });
    expect(assign(state, member, other, true).state.roomAdmins).toEqual([
      member.accountId,
    ]);
    const appointed = assign(state, creator, other, true);
    expect(appointed.reply[0]).toMatchObject({
      requestId: 'role',
      admin: true,
    });
    expect(appointed.state.roomAdmins).toEqual([
      member.accountId,
      other.accountId,
    ]);
  });

  it('lets an assigned admin bypass locks and run activities, and removes both at once', () => {
    let state = room();
    state = send(state, creator, {
      type: 'room.settings.update',
      settings: { micsLocked: true },
    }).state;
    expect(publishMic(state, member).reply[0]).toMatchObject({
      error: 'publish_not_allowed',
    });

    const granted = assign(state, creator, member, true);
    state = granted.state;
    expect(granted.broadcast).toContainEqual(
      expect.objectContaining({
        type: 'participant.roomAdmin',
        userId: member.userId,
        admin: true,
        by: creator.userId,
      })
    );
    expect(state.presence[member.userId]?.roomAdmin).toBe(true);
    const acting = withMeetRoomAdmin(state, member);
    expect(canMeetRealtimeRunActivities(acting)).toBe(true);
    expect(isMeetMediaLocked(state.settings, acting, 'audio')).toBe(false);
    state = publishMic(state, member).state;
    expect(Object.keys(state.tracks)).toHaveLength(1);

    const revoked = assign(state, creator, member, false);
    state = revoked.state;
    expect(state.roomAdmins).toEqual([]);
    expect(state.presence[member.userId]?.roomAdmin).toBeUndefined();
    expect(revoked.broadcast).toContainEqual(
      expect.objectContaining({
        type: 'participant.muted',
        userId: member.userId,
        kinds: expect.arrayContaining(['audio']),
      })
    );
    expect(Object.keys(state.tracks)).toHaveLength(0);
    const after = withMeetRoomAdmin(state, member);
    expect(canMeetRealtimeRunActivities(after)).toBe(false);
    expect(publishMic(state, member).reply[0]).toMatchObject({
      error: 'publish_not_allowed',
    });
  });

  it('never makes a guest a room admin', () => {
    let state = room();
    expect(assign(state, creator, guest, true).reply[0]).toMatchObject({
      error: 'permission_denied',
    });
    // Even a listed key grants nothing to a guest token.
    state = { ...state, roomAdmins: [guest.userId] };
    expect(isMeetRoomAdmin(withMeetRoomAdmin(state, guest))).toBe(false);
    expect(
      isMeetRoomAdmin({ role: 'speaker', guest: true, roomAdmin: true })
    ).toBe(false);
    // Not even a token that claims the host role.
    expect(isMeetRoomAdmin({ role: 'host', guest: true })).toBe(false);
    expect(isMeetRoomAdmin({ role: 'host', participantKind: 'guest' })).toBe(
      false
    );
  });

  it('keeps an assigned admin across a rejoin of the same account', () => {
    let state = assign(room(), creator, member, true).state;
    const rejoined = { ...member, userId: id(9) };
    state = admitOrHold(state, withMeetRoomAdmin(state, rejoined), now).state;
    expect(state.presence[rejoined.userId]?.roomAdmin).toBe(true);
  });

  it('does not treat a participant manager as a room admin', () => {
    const manager = {
      ...token(5, 'speaker'),
      scopes: [
        ...getMeetRealtimeScopesForRole('speaker'),
        'participants:manage',
      ],
    };
    let state = room();
    state = admitOrHold(state, manager, now).state;
    state = send(state, creator, {
      type: 'room.settings.update',
      settings: { micsLocked: true },
    }).state;
    const acting = withMeetRoomAdmin(state, manager);
    expect(isMeetRoomAdmin(acting)).toBe(false);
    expect(isMeetRoomAdmin(state.presence[manager.userId]!)).toBe(false);
    expect(state.presence[manager.userId]?.roomAdmin).toBeUndefined();
    expect(canMeetRealtimeRunActivities(acting)).toBe(false);
    expect(isMeetMediaLocked(state.settings, acting, 'audio')).toBe(true);
    expect(publishMic(state, manager).reply[0]).toMatchObject({
      error: 'publish_not_allowed',
    });
    expect(assign(state, manager, other, true).reply[0]).toMatchObject({
      error: 'permission_denied',
    });
  });

  it('never lets a guest token act as the host', () => {
    const state = room();
    // The meeting creator, a workspace member, keeps the host token as signed.
    expect(withMeetRoomAdmin(state, creator)).toBe(creator);
    const claims: MeetRealtimeTokenPayload[] = [
      { ...token(6, 'host', true) },
      { ...token(7, 'host'), participantKind: 'guest' },
    ];
    for (const claim of claims) {
      expect(claim.scopes).toContain('participants:manage');
      const acting = withMeetRoomAdmin(state, claim);
      expect(acting.role).toBe('speaker');
      expect(acting.scopes).not.toContain('participants:manage');
      expect(acting.scopes).not.toContain(MEET_CLASS_COHOST_SCOPE);
      expect(isMeetRoomAdmin(acting)).toBe(false);
    }
    // Any guest token drops participant management, whatever its role.
    const guestManager = {
      ...guest,
      scopes: [...guest.scopes, 'participants:manage'],
    };
    const acting = withMeetRoomAdmin(state, guestManager);
    expect(acting.role).toBe('speaker');
    expect(acting.scopes).not.toContain('participants:manage');
  });

  it('clears roomAdmin and canManageParticipants when a waiting co-host is revoked before admission', () => {
    let state = assign(room(), creator, member, true).state;
    state = send(state, creator, {
      type: 'room.settings.update',
      settings: { micsLocked: true },
    }).state;
    state = send(state, creator, {
      type: 'admission.forget',
      userId: member.userId,
    }).state;
    const lobbyDevice = {
      ...token(12, 'speaker'),
      accountId: member.accountId,
      admission: 'lobby' as const,
    };
    state = admitOrHold(
      state,
      withMeetRoomAdmin(state, lobbyDevice),
      now
    ).state;
    expect(state.waiting[lobbyDevice.userId]?.roomAdmin).toBe(true);
    expect(state.waiting[lobbyDevice.userId]?.canManageParticipants).toBe(true);

    // Revoke by account key while the second device waits in the lobby.
    state = send(state, creator, {
      type: 'participant.roomAdmin',
      key: member.accountId!,
      admin: false,
      requestId: 'revoke-lobby',
    }).state;
    expect(state.roomAdmins).toEqual([]);
    expect(state.waiting[lobbyDevice.userId]?.roomAdmin).toBeUndefined();
    expect(
      state.waiting[lobbyDevice.userId]?.canManageParticipants
    ).toBeUndefined();

    state = decideRoomAdmission(
      state,
      { type: 'admission.decide', userId: lobbyDevice.userId, admit: true },
      creator,
      now
    ).state;
    const admitted = state.presence[lobbyDevice.userId]!;
    expect(admitted.roomAdmin).toBeUndefined();
    expect(admitted.canManageParticipants).toBeUndefined();
    expect(isMeetMediaLocked(state.settings, admitted, 'audio')).toBe(true);
    expect(publishMic(state, lobbyDevice).reply[0]).toMatchObject({
      error: 'publish_not_allowed',
    });

    // Even if stale waiting flags existed without roomAdmins, admission derives authority from roomAdmins.
    const staleDevice = {
      ...token(13, 'speaker'),
      accountId: other.accountId,
      admission: 'lobby' as const,
    };
    state = {
      ...state,
      waiting: {
        ...state.waiting,
        [staleDevice.userId]: {
          userId: staleDevice.userId,
          accountId: staleDevice.accountId,
          displayName: 'Stale',
          role: 'speaker',
          requestedAt: now,
          roomAdmin: true,
          canManageParticipants: true,
        },
      },
    };
    state = decideRoomAdmission(
      state,
      { type: 'admission.decide', userId: staleDevice.userId, admit: true },
      creator,
      now
    ).state;
    expect(state.presence[staleDevice.userId]?.roomAdmin).toBeUndefined();
    expect(
      state.presence[staleDevice.userId]?.canManageParticipants
    ).toBeUndefined();
    expect(
      isMeetMediaLocked(
        state.settings,
        state.presence[staleDevice.userId]!,
        'audio'
      )
    ).toBe(true);
  });
});
