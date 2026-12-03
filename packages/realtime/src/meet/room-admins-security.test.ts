import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { meetClassFeatures } from './class-features';
import { applyMeetClassService } from './class-service';
import { getMeetRealtimeScopesForRole, isMeetMediaLocked } from './permissions';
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
import { admitOrHold } from './room-admission';
import { applyRoomAdminCommand } from './room-admin-command';
import { expireRoomBudget } from './room-budget';
import { endMeetRoom } from './room-ending';
import { applyMeetRoomCommand } from './room-commands';

const now = '2026-11-30T10:00:00.000Z';
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function token(
  n: number,
  role: 'host' | 'speaker',
  extra: Record<string, unknown> = {},
  scopes: string[] = []
) {
  return meetRealtimeTokenPayloadSchema.parse({
    userId: id(n),
    accountId: id(100 + n),
    role,
    exp: Date.parse(now) / 1000 + 600,
    meetingId: '11111111-1111-4111-8111-111111111111',
    wsId: '22222222-2222-4222-8222-222222222222',
    roomId: 'test:room-admin-security',
    limits: { maxParticipants: 10, maxPublishers: 10, maxViewers: 10 },
    scopes: [...getMeetRealtimeScopesForRole(role), ...scopes],
    ...extra,
  });
}

const creator = token(1, 'host');
const member = token(2, 'speaker');
// A workspace admin's token minted under the implicit co-host rule.
const legacy = token(3, 'speaker', {}, [MEET_CLASS_COHOST_SCOPE]);

type State = ReturnType<typeof createMeetRoomSnapshot>;
function room(...actors: MeetRealtimeTokenPayload[]) {
  let state: State = createMeetRoomSnapshot();
  for (const actor of [creator, ...actors])
    state = admitOrHold(state, withMeetRoomAdmin(state, actor), now).state;
  return state;
}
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
const publish = (state: State, actor: MeetRealtimeTokenPayload, kind: string) =>
  send(state, actor, {
    type: 'sfu.tracks.publish',
    sessionId: actor.userId,
    requestId: 'pub',
    sessionDescription: { type: 'offer', sdp: 'fixture' },
    tracks: [
      { mid: '0', trackName: `${actor.userId}-${kind}`, location: 'local' },
    ],
  });
const lock = (state: State, settings: Record<string, boolean>) =>
  send(state, creator, { type: 'room.settings.update', settings }).state;

describe('room admin security', () => {
  beforeEach(() => vi.stubEnv('MEET_CLASS_TIMER_ENABLED', 'true'));
  afterEach(() => vi.unstubAllEnvs());

  it('ignores a signed co-host scope outside event rooms unless the room grants it', () => {
    let state = lock(room(legacy), { micsLocked: true });
    const acting = withMeetRoomAdmin(state, legacy);
    expect(acting.scopes).not.toContain(MEET_CLASS_COHOST_SCOPE);
    expect(isMeetRoomAdmin(acting)).toBe(false);
    expect(state.presence[legacy.userId]?.roomAdmin).toBeUndefined();
    expect(publish(state, legacy, 'audio').reply[0]).toMatchObject({
      error: 'publish_not_allowed',
    });
    // An event room token keeps the co-host its room record signed.
    const eventCohost = {
      ...legacy,
      eventRoom: {
        waitingRoom: false,
        allowAnonymousGuests: false,
        recording: false,
        transcription: false,
        mira: false,
        pinnedQr: false,
      },
    } as unknown as MeetRealtimeTokenPayload;
    expect(isMeetRoomAdmin(withMeetRoomAdmin(state, eventCohost))).toBe(true);
    state = { ...state, roomAdmins: [legacy.accountId!] };
    expect(isMeetRoomAdmin(withMeetRoomAdmin(state, legacy))).toBe(true);
  });

  it('applies a camera lock to screen video and a microphone lock to screen audio', () => {
    const state = lock(room(member), { camerasLocked: true, micsLocked: true });
    expect(publish(state, member, 'screen').reply[0]).toMatchObject({
      error: 'publish_not_allowed',
    });
    expect(publish(state, member, 'screen_audio').reply[0]).toMatchObject({
      error: 'publish_not_allowed',
    });
    expect(publish(state, creator, 'screen').sfu).not.toBeNull();
    const camerasOnly = lock(room(member), { camerasLocked: true });
    expect(isMeetMediaLocked(camerasOnly.settings, member, 'screen')).toBe(
      true
    );
    expect(
      isMeetMediaLocked(camerasOnly.settings, member, 'screen_audio')
    ).toBe(false);
    const screensOnly = lock(room(member), { screensLocked: true });
    expect(isMeetMediaLocked(screensOnly.settings, member, 'video')).toBe(
      false
    );
  });

  it('honours a co-host class-service claim only while the room grants the role', () => {
    const state = room(member);
    const start = (snapshot: State) =>
      applyMeetClassService(
        snapshot,
        {
          aud: 'meet-service',
          purpose: 'class-timer',
          roomId: creator.roomId,
          exp: Math.floor(Date.parse(now) / 1000) + 60,
          action: 'start',
          durationMs: 60_000,
          actorUserId: member.accountId,
          actorRole: 'cohost',
        },
        meetClassFeatures(),
        now
      );
    expect(start(state).status).toBe(403);
    const granted = start({ ...state, roomAdmins: [member.accountId!] });
    expect(granted.snapshot.classTimer).toMatchObject({ status: 'running' });
    // An event room's co-hosts come from its record, which the Meet API
    // checked before it signed the claim.
    const eventRoom = start({
      ...state,
      eventRoom: { roomId: 'event', checkedUntil: Date.parse(now) + 60_000 },
    });
    expect(eventRoom.snapshot.classTimer).toMatchObject({ status: 'running' });
  });

  it('promotes a signed-in external attendee room-wide and revokes the grant', () => {
    const external = token(4, 'speaker', { participantKind: 'guest' });
    const secondDevice = token(5, 'speaker', {
      participantKind: 'guest',
      accountId: external.accountId,
    });
    const state = room(external, secondDevice);
    const command = {
      type: 'participant.roomAdmin',
      userId: external.userId,
      admin: true,
      requestId: 'promote',
    } as const;
    const grant = send(state, creator, command);
    expect(grant.state.roomAdmins).toEqual([external.accountId]);
    expect(grant.reply[0]).toMatchObject({ requestId: 'promote', admin: true });
    expect(grant.broadcast).toContainEqual(
      expect.objectContaining({
        type: 'presence',
        presence: expect.arrayContaining(
          [external, secondDevice].map((actor) =>
            expect.objectContaining({
              userId: actor.userId,
              participantKind: 'guest',
              role: 'speaker',
              roomAdmin: true,
            })
          )
        ),
      })
    );
    const acting = withMeetRoomAdmin(grant.state, external);
    expect(isMeetRoomAdmin(acting)).toBe(true);
    expect(acting.scopes).toEqual([
      ...external.scopes,
      MEET_CLASS_COHOST_SCOPE,
    ]);
    expect(acting.participantKind).toBe('guest');
    expect(isMeetRoomAdmin(withMeetRoomAdmin(room(external), external))).toBe(
      false
    );
    expect(send(grant.state, creator, command).reply[0]).toMatchObject({
      requestId: 'promote',
      admin: true,
    });
    const demotion = send(grant.state, creator, {
      ...command,
      admin: false,
      requestId: 'demote',
    });
    expect(demotion.state.roomAdmins).toEqual([]);
    expect(demotion.reply[0]).toMatchObject({
      requestId: 'demote',
      admin: false,
    });
    expect(demotion.broadcast).toContainEqual(
      expect.objectContaining({
        type: 'presence',
        presence: expect.arrayContaining(
          [external, secondDevice].map((actor) =>
            expect.objectContaining({
              userId: actor.userId,
            })
          )
        ),
      })
    );
    const roster = demotion.broadcast.find(
      (message) => message.type === 'presence'
    );
    expect(roster?.presence.filter((person) => person.roomAdmin)).toEqual([]);
    expect(isMeetRoomAdmin(withMeetRoomAdmin(demotion.state, external))).toBe(
      false
    );
  });

  it('clears room admin grants on explicit end and when the room budget expires', () => {
    const granted = send(room(member), creator, {
      type: 'participant.roomAdmin',
      userId: member.userId,
      admin: true,
    }).state;
    expect(granted.roomAdmins).toEqual([member.accountId]);
    const deadline = Date.parse(now);
    const expiry = expireRoomBudget(
      {
        ...granted,
        budget: {
          participantMilliseconds: 0,
          accountedAt: deadline,
          expiresAt: deadline,
          maxPublishers: 10,
          maxViewers: 10,
        },
      },
      deadline
    );
    expect(expiry?.state.ended).toBe(true);
    for (const ended of [endMeetRoom(granted, now), expiry!.state]) {
      expect(ended.roomAdmins).toBeUndefined();
      expect(isMeetRoomAdmin(withMeetRoomAdmin(ended, member))).toBe(false);
    }
  });

  it('refuses role commands against an ended snapshot even with stale presence', () => {
    const ended = { ...room(member), ended: true };
    const denied = applyRoomAdminCommand(
      ended,
      creator,
      {
        userId: member.userId,
        admin: true,
        requestId: 'after-end',
      },
      now
    );
    expect(denied.reply[0]).toMatchObject({
      type: 'error',
      error: 'permission_denied',
      requestId: 'after-end',
    });
    expect(denied.state).toBe(ended);
  });

  it('refuses an external admin title frame without broadcasting an unsaved title', () => {
    const external = token(4, 'speaker', { participantKind: 'guest' });
    const granted = send(room(external), creator, {
      type: 'participant.roomAdmin',
      userId: external.userId,
      admin: true,
    }).state;
    const rename = send(granted, external, {
      type: 'room.title.update',
      title: 'Unsaved title',
      requestId: 'rename',
    });
    expect(rename.reply[0]).toMatchObject({
      type: 'error',
      error: 'permission_denied',
      requestId: 'rename',
    });
    expect(rename.broadcast).toEqual([]);
  });

  it('lets the creator revoke an absent admin by a key only the creator receives', () => {
    let state = room(member);
    const granted = send(state, creator, {
      type: 'participant.roomAdmin',
      userId: member.userId,
      admin: true,
    });
    state = granted.state;
    expect(granted.reply).toContainEqual(
      expect.objectContaining({
        type: 'participant.roomAdmin',
        key: member.accountId,
      })
    );
    for (const frame of granted.broadcast)
      expect(frame).not.toHaveProperty('key');
    const { [member.userId]: _gone, ...presence } = state.presence;
    state = { ...state, presence };
    const revoked = send(state, creator, {
      type: 'participant.roomAdmin',
      key: member.accountId,
      admin: false,
    });
    expect(revoked.state.roomAdmins).toEqual([]);
    expect(revoked.broadcast).toContainEqual(
      expect.objectContaining({ type: 'participant.roomAdmin', admin: false })
    );
    for (const frame of revoked.broadcast)
      expect(frame).not.toHaveProperty('key');
    expect(isMeetRoomAdmin(withMeetRoomAdmin(revoked.state, member))).toBe(
      false
    );
    // A key cannot create a grant for someone absent.
    expect(
      send(revoked.state, creator, {
        type: 'participant.roomAdmin',
        key: member.accountId,
        admin: true,
      }).reply[0]
    ).toMatchObject({ error: expect.any(String) });
  });
});
