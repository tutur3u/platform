import { describe, expect, it } from 'vitest';
import type { MeetRealtimeClientMessage } from './messages';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import {
  alice,
  at,
  errors,
  granted,
  host,
  off,
  room,
  send,
  start,
} from './room-activities.fixtures';

/** The room with live activities on, Polls live, and `settings` applied. */
function personalRoom(settings: Record<string, unknown>) {
  const started = send(room(host, alice, granted), host, start('tool:polls'));
  expect(errors(started)).toEqual([]);
  const set = send(
    started.state,
    host,
    { type: 'room.settings.update', settings } as MeetRealtimeClientMessage,
    at(1000)
  );
  expect(errors(set)).toEqual([]);
  return set.state;
}

function open(
  state: MeetRoomSnapshot,
  actor: MeetRealtimeTokenPayload,
  activeActivityId: string | null,
  features = undefined as Parameters<typeof send>[4]
) {
  return send(
    state,
    actor,
    {
      type: 'presence.update',
      media: state.presence[actor.userId]!.media,
      activeActivityId,
    } as MeetRealtimeClientMessage,
    at(2000),
    features
  );
}

describe('"Just for me" activities', () => {
  it('lets people open any activity for themselves by default', () => {
    const state = personalRoom({});
    const result = open(state, alice, 'tool:timer');
    expect(errors(result)).toEqual([]);
    expect(result.state.presence[alice.userId]?.activeActivityId).toBe(
      'tool:timer'
    );
  });

  it('keeps a participant to the live activities when the switch is off', () => {
    const state = personalRoom({ personalActivities: false });
    const refused = open(state, alice, 'tool:timer');
    expect(errors(refused)).toEqual(['personal_activities_off']);
    expect(refused.state.presence[alice.userId]?.activeActivityId).toBe(
      state.presence[alice.userId]?.activeActivityId
    );
    expect(refused.broadcast).toEqual([]);
    // A live activity still opens, and leaving one is always allowed.
    const joined = open(state, alice, 'tool:polls');
    expect(errors(joined)).toEqual([]);
    expect(joined.state.presence[alice.userId]?.activeActivityId).toBe(
      'tool:polls'
    );
    const left = open(joined.state, alice, null);
    expect(errors(left)).toEqual([]);
    expect(left.state.presence[alice.userId]?.activeActivityId).toBeUndefined();
  });

  it('lets the host and co-hosts open anything with the switch off', () => {
    const state = personalRoom({ personalActivities: false });
    for (const actor of [host, granted])
      expect(errors(open(state, actor, 'tool:timer'))).toEqual([]);
  });

  it('applies only while the room runs live activities', () => {
    const state = personalRoom({ personalActivities: false });
    expect(errors(open(state, alice, 'tool:timer', off))).toEqual([]);
  });

  it('is set by the host and co-hosts only', () => {
    const state = room(host, alice, granted);
    const change = {
      type: 'room.settings.update',
      settings: { personalActivities: false },
    } as MeetRealtimeClientMessage;
    expect(errors(send(state, alice, change))).toEqual(['permission_denied']);
    const byCoHost = send(state, granted, change);
    expect(errors(byCoHost)).toEqual([]);
    expect(byCoHost.state.settings?.personalActivities).toBe(false);
  });
});
