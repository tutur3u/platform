import { describe, expect, it } from 'vitest';
import {
  getMeetRealtimeScopesForRole,
  isMeetMediaLocked,
  MEET_REALTIME_SCOPES,
} from './permissions';
import { isMeetRoomAdmin, withMeetRoomAdmin } from './room-admins';
import {
  type MeetRealtimeTokenPayload,
  meetRealtimeTokenPayloadSchema,
} from './primitives';
import {
  createMeetPresence,
  createMeetRoomSnapshot,
  type MeetRoomSnapshot,
} from './room';
import { admitOrHold, decideRoomAdmission } from './room-admission';
import { applyMeetRoomCommand } from './room-commands';

const now = '2026-11-30T09:00:00.000Z';

function token(
  n: number,
  role: 'host' | 'speaker',
  extra: { scopes?: string[]; guest?: true; admission?: 'lobby' } = {}
) {
  const { scopes = [], ...rest } = extra;
  return meetRealtimeTokenPayloadSchema.parse({
    userId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    role,
    exp: Date.parse(now) / 1000 + 600,
    meetingId: '11111111-1111-4111-8111-111111111111',
    wsId: '22222222-2222-4222-8222-222222222222',
    roomId: 'test:media-lock',
    limits: { maxParticipants: 10, maxPublishers: 10, maxViewers: 10 },
    scopes: [...getMeetRealtimeScopesForRole(role), ...scopes],
    ...rest,
  });
}

const ADMIN_ID = '00000000-0000-4000-8000-000000000003';
// The creator granted ADMIN_ID the room-admin role.
const grants = { roomAdmins: [ADMIN_ID] };

const actors = {
  host: token(1, 'host'),
  // Managing participants is not a room-admin grant.
  manager: token(2, 'speaker', {
    scopes: [MEET_REALTIME_SCOPES.participantsManage],
  }),
  // The token the room acts with for the granted admin.
  admin: withMeetRoomAdmin(grants, token(3, 'speaker')),
  participant: token(4, 'speaker'),
  guest: token(5, 'speaker', { guest: true }),
};
type ActorName = keyof typeof actors;
const exempt: ActorName[] = ['host', 'admin'];
const bound: ActorName[] = ['manager', 'participant', 'guest'];

const locks = [
  ['audio', 'micsLocked', 'audioEnabled'],
  ['video', 'camerasLocked', 'videoEnabled'],
  ['screen', 'screensLocked', 'screenEnabled'],
] as const;

const allMedia = {
  audioEnabled: true,
  videoEnabled: true,
  screenEnabled: true,
};

function room() {
  let state: MeetRoomSnapshot = { ...createMeetRoomSnapshot(), ...grants };
  for (const actor of Object.values(actors))
    state = admitOrHold(state, actor, now).state;
  // Guests wait in the lobby; the host lets them in.
  for (const userId of Object.keys(state.waiting))
    state = decideRoomAdmission(
      state,
      { type: 'admission.decide', userId, admit: true },
      actors.host,
      now
    ).state;
  return state;
}

function run(
  state: ReturnType<typeof room>,
  actor: MeetRealtimeTokenPayload,
  message: Parameters<typeof applyMeetRoomCommand>[1]['message']
) {
  return applyMeetRoomCommand(state, { token: actor, now, message });
}

function publish(
  state: ReturnType<typeof room>,
  actor: MeetRealtimeTokenPayload,
  kind: string,
  mid = '0'
) {
  return run(state, actor, {
    type: 'sfu.tracks.publish',
    sessionId: actor.userId,
    requestId: 'pub',
    sessionDescription: { type: 'offer', sdp: 'fixture' },
    tracks: [{ mid, trackName: `${actor.userId}-${kind}`, location: 'local' }],
  });
}

function lock(state: ReturnType<typeof room>, key: string, value: boolean) {
  return run(state, actors.host, {
    type: 'room.settings.update',
    settings: { [key]: value },
  });
}

describe('room media locks exempt the host and granted room admins', () => {
  it('resolves exemption from the token and from presence alike', () => {
    for (const name of exempt) {
      const actor = actors[name];
      expect(isMeetRoomAdmin(actor)).toBe(true);
      expect(isMeetRoomAdmin(createMeetPresence(actor, now))).toBe(true);
    }
    for (const name of bound) {
      const actor = actors[name];
      expect(isMeetRoomAdmin(actor)).toBe(false);
      expect(isMeetRoomAdmin(createMeetPresence(actor, now))).toBe(false);
    }
    expect(createMeetPresence(actors.admin, now).roomAdmin).toBe(true);
    expect(createMeetPresence(actors.host, now)).not.toHaveProperty(
      'roomAdmin'
    );
  });

  it.each(locks)(
    'the %s lock binds only participants and guests at the permission check',
    (kind, key) => {
      const settings = { shareNotes: false, [key]: true };
      const state = room();
      for (const name of exempt) {
        const actor = actors[name];
        expect(isMeetMediaLocked(settings, actor, kind)).toBe(false);
        expect(
          isMeetMediaLocked(settings, state.presence[actor.userId]!, kind)
        ).toBe(false);
      }
      for (const name of bound) {
        const actor = actors[name];
        expect(isMeetMediaLocked(settings, actor, kind)).toBe(true);
        expect(
          isMeetMediaLocked(settings, state.presence[actor.userId]!, kind)
        ).toBe(true);
      }
    }
  );

  it.each(locks)(
    'the %s lock refuses publication and presence media only for participants and guests',
    (kind, key, field) => {
      let state = room();
      for (const actor of Object.values(actors))
        state = publish(state, actor, kind).state;
      const locked = lock(state, key, true);
      state = locked.state;

      for (const name of exempt) {
        const actor = actors[name];
        expect(locked.broadcast).not.toContainEqual(
          expect.objectContaining({
            type: 'participant.muted',
            userId: actor.userId,
          })
        );
        expect(publish(state, actor, kind, '1').sfu).not.toBeNull();
        expect(
          run(state, actor, { type: 'presence.update', media: allMedia }).state
            .presence[actor.userId]?.media[field]
        ).toBe(true);
      }
      for (const name of bound) {
        const actor = actors[name];
        expect(locked.broadcast).toContainEqual(
          expect.objectContaining({
            type: 'participant.muted',
            userId: actor.userId,
            kinds: expect.arrayContaining([kind]),
          })
        );
        expect(publish(state, actor, kind, '1').reply[0]).toMatchObject({
          error: 'publish_not_allowed',
        });
        expect(
          run(state, actor, { type: 'presence.update', media: allMedia }).state
            .presence[actor.userId]?.media[field]
        ).toBe(false);
      }

      state = lock(state, key, false).state;
      for (const name of bound) {
        const actor = actors[name];
        expect(publish(state, actor, kind, '2').sfu).not.toBeNull();
        expect(
          run(state, actor, { type: 'presence.update', media: allMedia }).state
            .presence[actor.userId]?.media[field]
        ).toBe(true);
      }
    }
  );

  it('keeps a room admin exempt after lobby admission', () => {
    const lobbyGrants = {
      roomAdmins: ['00000000-0000-4000-8000-000000000006'],
    };
    const admin = withMeetRoomAdmin(
      lobbyGrants,
      token(6, 'speaker', { admission: 'lobby' })
    );
    let state = admitOrHold(
      { ...createMeetRoomSnapshot(), ...lobbyGrants },
      actors.host,
      now
    ).state;
    state = lock(state, 'micsLocked', true).state;
    state = admitOrHold(state, admin, now).state;
    expect(state.waiting[admin.userId]?.roomAdmin).toBe(true);
    state = decideRoomAdmission(
      state,
      { type: 'admission.decide', userId: admin.userId, admit: true },
      actors.host,
      now
    ).state;
    expect(state.presence[admin.userId]?.roomAdmin).toBe(true);
    expect(
      run(state, admin, { type: 'presence.update', media: allMedia }).state
        .presence[admin.userId]?.media.audioEnabled
    ).toBe(true);
  });
});
