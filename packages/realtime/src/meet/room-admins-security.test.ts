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

  it('never projects the role onto a signed-in guest', () => {
    const signedInGuest = token(4, 'speaker', { participantKind: 'guest' }, [
      MEET_CLASS_COHOST_SCOPE,
    ]);
    let state = room(signedInGuest);
    expect(state.presence[signedInGuest.userId]).toMatchObject({
      participantKind: 'guest',
    });
    expect(state.presence[signedInGuest.userId]?.roomAdmin).toBeUndefined();
    const refused = send(state, creator, {
      type: 'participant.roomAdmin',
      userId: signedInGuest.userId,
      admin: true,
    });
    expect(refused.reply[0]).toMatchObject({ error: 'permission_denied' });
    state = { ...state, roomAdmins: [signedInGuest.accountId!] };
    expect(isMeetRoomAdmin(withMeetRoomAdmin(state, signedInGuest))).toBe(
      false
    );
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
