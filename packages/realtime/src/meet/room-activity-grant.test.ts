import { describe, expect, it } from 'vitest';
import { meetRealtimeClientMessageSchema } from './messages';
import type { MeetRealtimeTokenPayload } from './primitives';
import { admitOrHold } from './room-admission';
import {
  alice,
  at,
  bob,
  close,
  errors,
  eventCohost,
  grant,
  granted,
  guest,
  guestClaimingCohost,
  guestClaimingHost,
  host,
  id,
  invite,
  liveIds,
  ofType,
  on,
  room,
  send,
  start,
  token,
  viewer,
} from './room-activities.fixtures';
import {
  MEET_LIVE_ACTIVITY_GRANT_KIND_LIMIT,
  MEET_LIVE_ACTIVITY_GRANT_LIMIT,
} from './room-activities-schema';
import { activityStartGrant, activityStartGrants } from './room-activity-grant';

const people = [
  host,
  alice,
  bob,
  viewer,
  granted,
  eventCohost,
  guest,
  guestClaimingHost,
  guestClaimingCohost,
];
const guests: Array<[string, MeetRealtimeTokenPayload]> = [
  ['guest', guest],
  ['guest with a forged host role', guestClaimingHost],
  ['guest with a forged co-host scope', guestClaimingCohost],
];
const polls = 'tool:polls';

/** The room after the host sets this activity's grant. */
function granting(
  value: { all?: boolean; userIds?: string[] },
  activityId = polls
) {
  const result = send(room(...people), host, grant(activityId, value));
  expect(errors(result)).toEqual([]);
  return result.state;
}

describe('live activity start grant', () => {
  it.each([
    ['participant', alice],
    ['speaker', bob],
    ['viewer', viewer],
  ])('refuses a %s by default', (_label, actor) => {
    const state = room(...people);
    expect(activityStartGrants(state)).toEqual({});
    const result = send(state, actor, start(polls));
    expect(errors(result)).toEqual(['permission_denied']);
    expect(result.state.roomActivities).toBeUndefined();
    expect(result.broadcast).toEqual([]);
  });

  it('with All, lets every admitted signed-in participant start that activity', () => {
    const state = granting({ all: true });
    for (const actor of [alice, bob, viewer]) {
      const result = send(state, actor, start(polls), at(1000));
      expect(errors(result)).toEqual([]);
      expect(result.state.roomActivities?.at(-1)?.startedBy).toBe(actor.userId);
    }
  });

  it('grants each activity on its own', () => {
    const state = granting({ all: true }, polls);
    expect(errors(send(state, alice, start(polls), at(1000)))).toEqual([]);
    for (const other of ['tool:quiz', 'board', 'document'])
      expect(errors(send(state, alice, start(other), at(1000)))).toEqual([
        'permission_denied',
      ]);
    const both = send(
      state,
      host,
      grant('board', { userIds: [bob.userId] }),
      at(1000)
    );
    expect(activityStartGrants(both.state)).toEqual({
      [polls]: { all: true, userIds: [] },
      board: { all: false, userIds: [bob.userId] },
    });
    expect(errors(send(both.state, bob, start('board'), at(2000)))).toEqual([]);
    expect(errors(send(both.state, alice, start('board'), at(2000)))).toEqual([
      'permission_denied',
    ]);
  });

  it.each(guests)('never covers a %s, even with All', (_label, actor) => {
    const state = granting({ all: true, userIds: [actor.userId] });
    const result = send(state, actor, start(polls), at(1000));
    expect(errors(result)).toEqual(['permission_denied']);
    expect(result.state.roomActivities).toBeUndefined();
  });

  it('covers only the people it lists', () => {
    const state = granting({ userIds: [alice.userId, alice.userId] });
    expect(activityStartGrant(state, polls)).toEqual({
      all: false,
      userIds: [alice.userId],
    });
    expect(errors(send(state, alice, start(polls), at(1000)))).toEqual([]);
    expect(errors(send(state, bob, start(polls), at(1000)))).toEqual([
      'permission_denied',
    ]);
  });

  it.each([
    ['host', host],
    ['co-host granted by the room', granted],
    ['event-room co-host', eventCohost],
  ])('lets the %s grant', (_label, actor) => {
    const result = send(
      room(...people),
      actor,
      grant(polls, { userIds: [alice.userId] })
    );
    expect(errors(result)).toEqual([]);
    expect(activityStartGrant(result.state, polls).userIds).toEqual([
      alice.userId,
    ]);
  });

  it('refuses grant changes from participants, granted participants and guests', () => {
    const state = granting({ userIds: [alice.userId] });
    for (const actor of [alice, bob, viewer, ...guests.map(([, g]) => g)]) {
      const result = send(
        state,
        actor,
        grant(polls, { all: true, userIds: [actor.userId] }),
        at(1000)
      );
      expect(errors(result)).toEqual(['permission_denied']);
      expect(result.state.activityStartGrant).toBe(state.activityStartGrant);
      expect(result.broadcast).toEqual([]);
    }
  });

  it('refuses a workspace admin who is not a co-host', () => {
    // Workspace roles grant nothing in a call: the token is a member speaker.
    const admin = token(40, 'speaker', { participantKind: 'member' });
    const result = send(
      room(...people, admin),
      admin,
      grant(polls, { all: true })
    );
    expect(errors(result)).toEqual(['permission_denied']);
    expect(result.state.activityStartGrant).toBeUndefined();
  });

  it('refuses a co-host on the next frame after the room revokes the role', () => {
    const revoked = { ...room(...people), roomAdmins: [] };
    expect(
      errors(send(revoked, granted, grant(polls, { all: true }), at(1000)))
    ).toEqual(['permission_denied']);
  });

  it('broadcasts every grant, replacing only the one activity', () => {
    const state = granting({ all: true, userIds: [alice.userId] });
    const replaced = send(
      state,
      host,
      grant(polls, { userIds: [bob.userId] }),
      at(1000)
    );
    expect(errors(replaced)).toEqual([]);
    expect(ofType(replaced.broadcast, 'room.activities')[0]?.grant).toEqual({
      [polls]: { all: false, userIds: [bob.userId] },
    });
    expect(ofType(replaced.reply, 'room.activities')[0]?.requestId).toBe(
      'grant'
    );
    const cleared = send(replaced.state, host, grant(polls, {}), at(2000));
    expect(activityStartGrants(cleared.state)).toEqual({});
  });

  it(`keeps grants for at most ${MEET_LIVE_ACTIVITY_GRANT_KIND_LIMIT} activities`, () => {
    let state = room(...people);
    for (let n = 0; n < MEET_LIVE_ACTIVITY_GRANT_KIND_LIMIT; n++) {
      const result = send(
        state,
        host,
        grant(`tool:t-${n}`, { all: true }),
        at(n * 200)
      );
      expect(errors(result)).toEqual([]);
      state = result.state;
    }
    const time = at(MEET_LIVE_ACTIVITY_GRANT_KIND_LIMIT * 200);
    const full = send(state, host, grant('tool:one-more', { all: true }), time);
    expect(errors(full)).toEqual(['activity_grant_full']);
    expect(full.state.activityStartGrant).toBe(state.activityStartGrant);
    // Changing or clearing a granted activity still works.
    const changed = send(
      state,
      host,
      grant('tool:t-0', { userIds: [alice.userId] }),
      time
    );
    expect(errors(changed)).toEqual([]);
    expect(activityStartGrant(changed.state, 'tool:t-0')).toEqual({
      all: false,
      userIds: [alice.userId],
    });
    expect(
      errors(send(state, host, grant('tool:t-0', { userIds: [] }), time))
    ).toEqual([]);
  });

  it('applies a revoke on the next frame and keeps what is already live', () => {
    const state = granting({ userIds: [alice.userId] });
    const started = send(state, alice, start(polls), at(1000));
    expect(errors(started)).toEqual([]);
    const invitedWhileGranted = send(
      started.state,
      alice,
      invite(polls),
      at(2000)
    );
    expect(errors(invitedWhileGranted)).toEqual([]);
    expect(invitedWhileGranted.direct.length).toBeGreaterThan(0);
    const revoked = send(started.state, host, grant(polls, {}), at(2000));
    expect(errors(revoked)).toEqual([]);
    expect(liveIds(revoked.state)).toEqual([polls]);
    const closedByHost = send(revoked.state, host, close(polls), at(3000));
    expect(
      errors(send(closedByHost.state, alice, start(polls), at(3000)))
    ).toEqual(['permission_denied']);
    // A revoked starter can no longer summon the room to what she started.
    const invited = send(revoked.state, alice, invite(polls), at(3000));
    expect(errors(invited)).toEqual(['permission_denied']);
    expect(invited.direct).toEqual([]);
    expect(invited.state.roomActivityPace).toEqual(
      revoked.state.roomActivityPace
    );
    // Closing it stays hers.
    const closed = send(revoked.state, alice, close(polls), at(3000));
    expect(errors(closed)).toEqual([]);
    expect(liveIds(closed.state)).toEqual([]);
  });

  it('keeps close and invite on entries others started with hosts and co-hosts', () => {
    const hostStarted = send(
      granting({ all: true }),
      host,
      start(polls),
      at(1000)
    );
    for (const message of [invite(polls), close(polls)])
      expect(errors(send(hostStarted.state, alice, message, at(3000)))).toEqual(
        ['permission_denied']
      );
  });

  it('clears every grant when the call ends, so the next call grants no one', () => {
    const state = granting({ all: true, userIds: [alice.userId] });
    const ended = send(state, host, { type: 'room.end' }, at(1000));
    expect(ended.state.ended).toBe(true);
    expect(ended.state.activityStartGrant).toBeUndefined();
    expect(activityStartGrants(ended.state)).toEqual({});
  });

  it('sends a joiner the grants with the live list', () => {
    const state = granting({ userIds: [alice.userId] });
    const joined = admitOrHold(state, token(30, 'speaker'), at(1000), on);
    expect(ofType(joined.reply, 'room.activities')[0]?.grant).toEqual({
      [polls]: { all: false, userIds: [alice.userId] },
    });
  });

  it('validates the frame strictly', () => {
    const parse = (value: object) =>
      meetRealtimeClientMessageSchema.safeParse({
        type: 'activity.live.grant',
        activityId: polls,
        ...value,
      }).success;
    expect(parse({ all: true, userIds: [alice.userId] })).toBe(true);
    expect(parse({})).toBe(true);
    expect(parse({ userIds: ['not-a-uuid'] })).toBe(false);
    expect(parse({ all: 'yes' })).toBe(false);
    expect(parse({ all: true, extra: 1 })).toBe(false);
    expect(parse({ activityId: 'whiteboard' })).toBe(false);
    expect(
      meetRealtimeClientMessageSchema.safeParse({
        type: 'activity.live.grant',
        all: true,
      }).success
    ).toBe(false);
    const ids = (n: number) =>
      Array.from({ length: n }, (_, i) => id(1000 + i));
    expect(parse({ userIds: ids(MEET_LIVE_ACTIVITY_GRANT_LIMIT) })).toBe(true);
    expect(parse({ userIds: ids(MEET_LIVE_ACTIVITY_GRANT_LIMIT + 1) })).toBe(
      false
    );
  });
});
