import { describe, expect, it } from 'vitest';
import { meetClassFeatures } from './class-features';
import { readMeetClientFrame } from './live-activities';
import { meetRealtimeClientMessageSchema } from './messages';
import type { MeetRealtimeTokenPayload } from './primitives';
import { admitOrHold } from './room-admission';
import {
  alice,
  at,
  bob,
  close,
  elsewhere,
  errors,
  eventCohost,
  grant,
  granted,
  guest,
  guestClaimingCohost,
  guestClaimingHost,
  host,
  invite,
  liveIds,
  now,
  off,
  ofType,
  room,
  send,
  start,
  token,
  viewer,
} from './room-activities.fixtures';
import { gateRoomActivities } from './room-activities';
import { MEET_LIVE_ACTIVITIES_FEATURE } from './room-activities-schema';

const everyone = [
  host,
  alice,
  bob,
  granted,
  eventCohost,
  guest,
  guestClaimingHost,
  guestClaimingCohost,
  viewer,
];

/** A room where the host already started Polls, gated on. */
function withPolls() {
  const started = send(room(...everyone), host, start('tool:polls'));
  expect(errors(started)).toEqual([]);
  return started.state;
}

const allowed: Array<[string, MeetRealtimeTokenPayload]> = [
  ['host', host],
  ['room admin', granted],
  ['event-room co-host', eventCohost],
];
const refused: Array<[string, MeetRealtimeTokenPayload]> = [
  ['participant', alice],
  ['guest', guest],
  ['guest with a forged host role', guestClaimingHost],
  ['guest with a forged co-host scope', guestClaimingCohost],
  ['viewer', viewer],
];

describe('activity.live frames', () => {
  const parse = (value: unknown) =>
    meetRealtimeClientMessageSchema.safeParse(value).success;

  it('accepts the three frames with stage ids at the presence limit', () => {
    expect(parse({ type: 'activity.live.start', activityId: 'board' })).toBe(
      true
    );
    expect(
      parse({
        type: 'activity.live.start',
        activityId: 'board',
        boardId: '3f1c6a52-9b1d-4e0a-8f7e-2d3c4b5a6978',
      })
    ).toBe(true);
    expect(
      parse({
        type: 'activity.live.close',
        activityId: `tool:${'a'.repeat(40)}`,
      })
    ).toBe(true);
    expect(
      parse({
        type: 'activity.live.invite',
        activityId: 'document',
        targets: [alice.userId],
      })
    ).toBe(true);
  });

  it('refuses unknown keys, long or unknown ids, and a board id elsewhere', () => {
    expect(
      parse({ type: 'activity.live.start', activityId: 'board', extra: 1 })
    ).toBe(false);
    expect(
      parse({
        type: 'activity.live.start',
        activityId: `tool:${'a'.repeat(41)}`,
      })
    ).toBe(false);
    for (const activityId of ['whiteboard', 'breakouts', 'tool:Polls', 'tool:'])
      expect(parse({ type: 'activity.live.close', activityId })).toBe(false);
    expect(
      parse({
        type: 'activity.live.start',
        activityId: 'tool:polls',
        boardId: '3f1c6a52-9b1d-4e0a-8f7e-2d3c4b5a6978',
      })
    ).toBe(false);
    expect(
      parse({ type: 'activity.live.start', activityId: 'board', boardId: 'x' })
    ).toBe(false);
    expect(
      parse({
        type: 'activity.live.invite',
        activityId: 'board',
        targets: [],
      })
    ).toBe(false);
  });

  it('keeps the request id on a malformed live activity frame', () => {
    const read = readMeetClientFrame({
      type: 'activity.live.start',
      activityId: 'tool:NOPE',
      requestId: 'bad-1',
    });
    expect(read).toEqual({
      success: false,
      reply: { type: 'error', error: 'malformed_event', requestId: 'bad-1' },
    });
  });
});

describe('live activity authorization', () => {
  it.each(allowed)('lets the %s start, invite and close', (_label, actor) => {
    const started = send(room(...everyone), actor, start('tool:polls'));
    expect(errors(started)).toEqual([]);
    expect(liveIds(started.state)).toEqual(['tool:polls']);
    const invited = send(started.state, actor, invite('tool:polls'), at(1000));
    expect(errors(invited)).toEqual([]);
    const closed = send(invited.state, actor, close('tool:polls'), at(1000));
    expect(errors(closed)).toEqual([]);
    expect(liveIds(closed.state)).toEqual([]);
  });

  it.each(refused)(
    'refuses the %s on every frame and changes nothing',
    (_label, actor) => {
      const state = withPolls();
      for (const message of [
        start('tool:quiz'),
        invite('tool:polls'),
        close('tool:polls'),
      ]) {
        const result = send(state, actor, message, at(5000));
        expect(errors(result)).toEqual(['permission_denied']);
        expect(result.state.roomActivities).toBe(state.roomActivities);
        expect(result.broadcast).toEqual([]);
        expect(result.direct).toEqual([]);
      }
    }
  );

  it('refuses a room admin on the next frame after the grant is revoked', () => {
    const state = withPolls();
    expect(
      errors(send(state, granted, invite('tool:polls'), at(5000)))
    ).toEqual([]);
    const revoked = { ...state, roomAdmins: [] };
    for (const message of [
      start('tool:quiz'),
      invite('tool:polls'),
      close('tool:polls'),
    ])
      expect(errors(send(revoked, granted, message, at(5000)))).toEqual([
        'permission_denied',
      ]);
  });

  it('refuses a sender who is not admitted', () => {
    const state = withPolls();
    const outsider = token(40, 'host');
    expect(errors(send(state, outsider, close('tool:polls')))).toEqual([
      'awaiting_admission',
    ]);
  });

  it('paces invites to one a second per sender', () => {
    const state = withPolls();
    // The start invited everyone, so an invite inside the second waits.
    expect(errors(send(state, host, invite('tool:polls'), at(500)))).toEqual([
      'activity_invite_rate_limited',
    ]);
    const first = send(
      state,
      host,
      invite('tool:polls', [alice.userId]),
      at(1000)
    );
    expect(errors(first)).toEqual([]);
    expect(first.direct.map((entry) => entry.userId)).toEqual([alice.userId]);
    expect(
      errors(send(first.state, host, invite('tool:polls'), at(1999)))
    ).toEqual(['activity_invite_rate_limited']);
    // Another room admin keeps their own clock.
    expect(
      errors(send(first.state, granted, invite('tool:polls'), at(1999)))
    ).toEqual([]);
    expect(
      errors(send(first.state, host, invite('tool:quiz'), at(3000)))
    ).toEqual(['activity_not_live']);
  });
});

describe('live activities feature gate', () => {
  it.each([
    ['the switch is off', off],
    ['the room is not allowlisted', elsewhere],
  ])(
    'when %s, advertises nothing, refuses frames and sends nothing',
    (_label, features) => {
      const state = room(host, alice);
      for (const message of [
        start('tool:polls'),
        invite('tool:polls'),
        close('tool:polls'),
      ]) {
        const result = send(state, host, message, now, features);
        expect(errors(result)).toEqual(['live_activities_unavailable']);
        expect(result.state.roomActivities).toBeUndefined();
        expect(result.broadcast).toEqual([]);
        expect(result.direct).toEqual([]);
      }
      const joined = admitOrHold(
        gateRoomActivities(state, bob, features),
        bob,
        now,
        features
      );
      const [settings] = ofType(joined.reply, 'room.settings');
      expect(settings?.features).not.toContain(MEET_LIVE_ACTIVITIES_FEATURE);
      expect(ofType(joined.reply, 'room.activities')).toEqual([]);
    }
  );

  it('advertises the feature only while the room is on, and drops the list and grant when it turns off', () => {
    const started = send(room(host, alice), host, start('tool:polls'));
    const withGrant = send(
      started.state,
      host,
      grant('tool:quiz', { userIds: [alice.userId] }),
      at(500)
    );
    expect(withGrant.state.activityStartGrant?.['tool:quiz']?.userIds).toEqual([
      alice.userId,
    ]);
    expect(started.state.roomActivitiesEnabled).toBe(true);
    const settings = send(
      started.state,
      host,
      { type: 'room.settings.update', settings: { shareRecordings: true } },
      at(1000)
    );
    expect(ofType(settings.broadcast, 'room.settings')[0]?.features).toContain(
      MEET_LIVE_ACTIVITIES_FEATURE
    );
    const turnedOff = send(
      withGrant.state,
      alice,
      { type: 'presence.resync' },
      at(1000),
      off
    );
    expect(turnedOff.state.roomActivitiesEnabled).toBeUndefined();
    expect(turnedOff.state.roomActivities).toBeUndefined();
    expect(turnedOff.state.activityStartGrant).toBeUndefined();
    const offSettings = send(
      turnedOff.state,
      host,
      { type: 'room.settings.update', settings: { shareRecordings: true } },
      at(1000),
      off
    );
    expect(
      ofType(offSettings.broadcast, 'room.settings')[0]?.features
    ).not.toContain(MEET_LIVE_ACTIVITIES_FEATURE);
  });

  it('reads the switch and the allowlist from the environment only', () => {
    expect(meetClassFeatures({}).liveActivityRooms).toBeUndefined();
    expect('liveActivityRooms' in meetClassFeatures({})).toBe(false);
    for (const value of ['TRUE', '1', 'yes', ' true'])
      expect(
        meetClassFeatures({
          MEET_LIVE_ACTIVITIES: value,
          MEET_LIVE_ACTIVITIES_ROOM_IDS: 'a',
        }).liveActivityRooms
      ).toBeUndefined();
    expect(
      meetClassFeatures({ MEET_LIVE_ACTIVITIES: 'true' }).liveActivityRooms
    ).toEqual([]);
    expect(
      meetClassFeatures({
        MEET_LIVE_ACTIVITIES: 'true',
        MEET_LIVE_ACTIVITIES_ROOM_IDS: ` ${'ws:a'}, ws:b\n11111111-1111-4111-8111-111111111111 `,
      }).liveActivityRooms
    ).toEqual(['ws:a', 'ws:b', '11111111-1111-4111-8111-111111111111']);
  });

  it('enables every room when the allowlist is exactly *, and only while the switch is on', () => {
    const rooms = (env: Record<string, string>) =>
      meetClassFeatures(env).liveActivityRooms;
    const all = rooms({
      MEET_LIVE_ACTIVITIES: 'true',
      MEET_LIVE_ACTIVITIES_ROOM_IDS: ' * ',
    });
    expect(all).toEqual(['*']);
    const features = { ...off, liveActivityRooms: all };
    expect(
      errors(send(room(host), host, start('board'), now, features))
    ).toEqual([]);
    for (const value of [undefined, 'TRUE', 'false'])
      expect(
        rooms({
          ...(value === undefined ? {} : { MEET_LIVE_ACTIVITIES: value }),
          MEET_LIVE_ACTIVITIES_ROOM_IDS: '*',
        })
      ).toBeUndefined();
    for (const list of ['', ' , ', '**', '*,ws:a', 'ws:a *'])
      expect(
        rooms({
          MEET_LIVE_ACTIVITIES: 'true',
          MEET_LIVE_ACTIVITIES_ROOM_IDS: list,
        })
      ).not.toContain('*');
    expect(
      rooms({
        MEET_LIVE_ACTIVITIES: 'true',
        MEET_LIVE_ACTIVITIES_ROOM_IDS: '*,ws:a',
      })
    ).toEqual(['ws:a']);
    expect(
      errors(
        send(room(host), host, start('board'), now, {
          ...off,
          liveActivityRooms: rooms({
            MEET_LIVE_ACTIVITIES: 'true',
            MEET_LIVE_ACTIVITIES_ROOM_IDS: '*, ws:another',
          }),
        })
      )
    ).toEqual(['live_activities_unavailable']);
  });

  it('enables a room by its meeting id as well as its room id', () => {
    const byMeeting = {
      ...off,
      liveActivityRooms: ['11111111-1111-4111-8111-111111111111'],
    };
    const result = send(room(host), host, start('board'), now, byMeeting);
    expect(errors(result)).toEqual([]);
    expect(
      errors(
        send(room(host), host, start('board'), now, {
          ...off,
          liveActivityRooms: [],
        })
      )
    ).toEqual(['live_activities_unavailable']);
  });
});
