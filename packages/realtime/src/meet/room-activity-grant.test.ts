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
  grant,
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
import { MEET_LIVE_ACTIVITY_GRANT_LIMIT } from './room-activities-schema';
import { activityStartGrant } from './room-activity-grant';

const people = [
  host,
  alice,
  bob,
  viewer,
  guest,
  guestClaimingHost,
  guestClaimingCohost,
];
const guests: Array<[string, MeetRealtimeTokenPayload]> = [
  ['guest', guest],
  ['guest with a forged host role', guestClaimingHost],
  ['guest with a forged co-host scope', guestClaimingCohost],
];

/** The room after the host sets this grant. */
function granting(value: { all?: boolean; userIds?: string[] }) {
  const result = send(room(...people), host, grant(value));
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
    expect(activityStartGrant(state)).toEqual({ all: false, userIds: [] });
    const result = send(state, actor, start('tool:polls'));
    expect(errors(result)).toEqual(['permission_denied']);
    expect(result.state.roomActivities).toBeUndefined();
    expect(result.broadcast).toEqual([]);
  });

  it('with All, lets every admitted signed-in participant start', () => {
    const state = granting({ all: true });
    for (const [n, actor] of [alice, bob, viewer].entries()) {
      const result = send(state, actor, start(`tool:by-${n}`), at(1000));
      expect(errors(result)).toEqual([]);
      expect(result.state.roomActivities?.at(-1)?.startedBy).toBe(actor.userId);
    }
  });

  it.each(guests)('never covers a %s, even with All', (_label, actor) => {
    const state = granting({ all: true, userIds: [actor.userId] });
    const result = send(state, actor, start('tool:polls'), at(1000));
    expect(errors(result)).toEqual(['permission_denied']);
    expect(result.state.roomActivities).toBeUndefined();
  });

  it('covers only the people it lists', () => {
    const state = granting({ userIds: [alice.userId, alice.userId] });
    expect(activityStartGrant(state)).toEqual({
      all: false,
      userIds: [alice.userId],
    });
    expect(errors(send(state, alice, start('tool:polls'), at(1000)))).toEqual(
      []
    );
    expect(errors(send(state, bob, start('tool:polls'), at(1000)))).toEqual([
      'permission_denied',
    ]);
  });

  it('refuses grant changes from participants, granted participants and guests', () => {
    const state = granting({ userIds: [alice.userId] });
    for (const actor of [alice, bob, viewer, ...guests.map(([, g]) => g)]) {
      const result = send(
        state,
        actor,
        grant({ all: true, userIds: [actor.userId] }),
        at(1000)
      );
      expect(errors(result)).toEqual(['permission_denied']);
      expect(result.state.activityStartGrant).toBe(state.activityStartGrant);
      expect(result.broadcast).toEqual([]);
    }
  });

  it('broadcasts the whole grant, replacing the last one', () => {
    const state = granting({ all: true, userIds: [alice.userId] });
    const replaced = send(
      state,
      host,
      grant({ userIds: [bob.userId] }),
      at(1000)
    );
    expect(errors(replaced)).toEqual([]);
    expect(ofType(replaced.broadcast, 'room.activities')[0]?.grant).toEqual({
      all: false,
      userIds: [bob.userId],
    });
    expect(ofType(replaced.reply, 'room.activities')[0]?.requestId).toBe(
      'grant'
    );
  });

  it('applies a revoke on the next frame and keeps what is already live', () => {
    const state = granting({ userIds: [alice.userId] });
    const started = send(state, alice, start('tool:polls'), at(1000));
    expect(errors(started)).toEqual([]);
    const revoked = send(started.state, host, grant({}), at(2000));
    expect(errors(revoked)).toEqual([]);
    expect(liveIds(revoked.state)).toEqual(['tool:polls']);
    expect(
      errors(send(revoked.state, alice, start('tool:quiz'), at(3000)))
    ).toEqual(['permission_denied']);
    // What she started stays hers to invite to and close.
    const invited = send(revoked.state, alice, invite('tool:polls'), at(3000));
    expect(errors(invited)).toEqual([]);
    const closed = send(invited.state, alice, close('tool:polls'), at(3000));
    expect(errors(closed)).toEqual([]);
    expect(liveIds(closed.state)).toEqual([]);
  });

  it('keeps close and invite on entries others started with room admins', () => {
    const hostStarted = send(
      granting({ all: true }),
      host,
      start('tool:polls'),
      at(1000)
    );
    for (const message of [invite('tool:polls'), close('tool:polls')])
      expect(errors(send(hostStarted.state, alice, message, at(3000)))).toEqual(
        ['permission_denied']
      );
  });

  it('clears the grant when the call ends, so the next call grants no one', () => {
    const state = granting({ all: true, userIds: [alice.userId] });
    const ended = send(state, host, { type: 'room.end' }, at(1000));
    expect(ended.state.ended).toBe(true);
    expect(ended.state.activityStartGrant).toBeUndefined();
    expect(activityStartGrant(ended.state)).toEqual({
      all: false,
      userIds: [],
    });
  });

  it('sends a joiner the grant with the live list', () => {
    const state = granting({ userIds: [alice.userId] });
    const joined = admitOrHold(state, token(30, 'speaker'), at(1000), on);
    expect(ofType(joined.reply, 'room.activities')[0]?.grant).toEqual({
      all: false,
      userIds: [alice.userId],
    });
  });

  it('validates the frame strictly', () => {
    const parse = (value: object) =>
      meetRealtimeClientMessageSchema.safeParse({
        type: 'activity.live.grant',
        ...value,
      }).success;
    expect(parse({ all: true, userIds: [alice.userId] })).toBe(true);
    expect(parse({})).toBe(true);
    expect(parse({ userIds: ['not-a-uuid'] })).toBe(false);
    expect(parse({ all: 'yes' })).toBe(false);
    expect(parse({ all: true, activityId: 'board' })).toBe(false);
    const ids = (n: number) =>
      Array.from({ length: n }, (_, i) => id(1000 + i));
    expect(parse({ userIds: ids(MEET_LIVE_ACTIVITY_GRANT_LIMIT) })).toBe(true);
    expect(parse({ userIds: ids(MEET_LIVE_ACTIVITY_GRANT_LIMIT + 1) })).toBe(
      false
    );
  });
});
