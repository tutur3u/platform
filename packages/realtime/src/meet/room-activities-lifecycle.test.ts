import { describe, expect, it } from 'vitest';
import { meetRealtimeClientMessageSchema } from './messages';
import { createMeetPresence, releaseParticipant } from './room';
import { gateRoomActivities } from './room-activities';
import { admitOrHold } from './room-admission';
import {
  alice,
  at,
  bob,
  close,
  errors,
  granted,
  guest,
  host,
  id,
  invite,
  liveIds,
  now,
  ofType,
  on,
  room,
  roomId,
  send,
  start,
  token,
} from './room-activities.fixtures';
import {
  MEET_LIVE_ACTIVITIES_FEATURE,
  MEET_LIVE_ACTIVITY_LIMIT,
} from './room-activities-schema';

/** Scenario A: the host starts Polls, then Whiteboard. */
function scenarioA() {
  const polls = send(room(host, alice, bob), host, start('tool:polls'));
  const board = send(
    polls.state,
    host,
    start('board', { boardId: '3f1c6a52-9b1d-4e0a-8f7e-2d3c4b5a6978' }),
    at(1000)
  );
  expect(errors(polls)).toEqual([]);
  expect(errors(board)).toEqual([]);
  return { polls, board, state: board.state };
}

/** The frames after `room.settings` in a join reply, in order. */
function afterSettings(messages: { type: string }[]) {
  const index = messages.findIndex(
    (message) => message.type === 'room.settings'
  );
  expect(index).toBeGreaterThanOrEqual(0);
  return messages.slice(index + 1);
}

describe('live activity lifecycle', () => {
  it('starts an activity for everyone and broadcasts the room list', () => {
    const { polls, state } = scenarioA();
    const [broadcast] = ofType(polls.broadcast, 'room.activities');
    expect(broadcast).toEqual({
      type: 'room.activities',
      live: [
        {
          id: 'tool:polls',
          startedBy: host.userId,
          startedAt: Date.parse(now),
        },
      ],
      grant: {},
      serverNow: now,
    });
    expect(ofType(polls.reply, 'room.activities')[0]?.requestId).toBe(
      'start-tool:polls'
    );
    expect(state.roomActivities).toEqual([
      { id: 'tool:polls', startedBy: host.userId, startedAt: Date.parse(now) },
      {
        id: 'board',
        startedBy: host.userId,
        startedAt: Date.parse(at(1000)),
        boardId: '3f1c6a52-9b1d-4e0a-8f7e-2d3c4b5a6978',
      },
    ]);
  });

  it('scenario A: a late joiner gets both live activities right after room.settings, then one Summon for the newest', () => {
    const { state } = scenarioA();
    const late = token(20, 'speaker');
    const joined = admitOrHold(state, late, at(2000), on);
    const [settings] = ofType(joined.reply, 'room.settings');
    expect(settings?.features).toContain(MEET_LIVE_ACTIVITIES_FEATURE);
    const [list, invited] = afterSettings(joined.reply);
    expect(list).toMatchObject({
      type: 'room.activities',
      live: [{ id: 'tool:polls' }, { id: 'board' }],
      serverNow: at(2000),
    });
    // Older clients show Join / Not now for the newest entry only.
    expect(invited).toEqual({
      type: 'navigation',
      mode: 'summon',
      from: host.userId,
      view: { surface: 'board' },
      forced: true,
      ask: true,
      createdAt: at(2000),
    });
    expect(ofType(joined.reply, 'navigation')).toEqual([invited]);
  });

  it('sends a joiner no Summon while nothing is live', () => {
    const joiner = token(22, 'speaker');
    const gated = gateRoomActivities(room(host), joiner, on);
    const joined = admitOrHold(gated, joiner, now, on);
    expect(ofType(joined.reply, 'room.activities')[0]?.live).toEqual([]);
    expect(ofType(joined.reply, 'navigation')).toEqual([]);
  });

  it('scenario A: a joiner admitted from the lobby gets the list right after room.settings', () => {
    const { state } = scenarioA();
    const waiting = token(21, 'speaker', { admission: 'lobby' });
    const held = admitOrHold(state, waiting, at(2000), on);
    expect(held.state.waiting[waiting.userId]).toBeDefined();
    const admitted = send(
      held.state,
      host,
      { type: 'admission.decide', admit: true, userId: waiting.userId },
      at(3000)
    );
    const toJoiner = admitted.direct
      .filter((entry) => entry.userId === waiting.userId)
      .map((entry) => entry.message);
    const [list, invited] = afterSettings(toJoiner);
    expect(list).toMatchObject({
      type: 'room.activities',
      live: [{ id: 'tool:polls' }, { id: 'board' }],
    });
    expect(invited).toMatchObject({
      type: 'navigation',
      mode: 'summon',
      view: { surface: 'board' },
      ask: true,
    });
    expect(ofType(toJoiner, 'navigation')).toHaveLength(1);
  });

  it('D-Q1: a declined invite changes nothing and the activity stays open to reopen until Close for everyone', () => {
    const { state } = scenarioA();
    // Not now is local to the client: no frame reaches the room. Time passes
    // and Alice goes on with the call.
    const elsewhere = send(
      state,
      alice,
      {
        type: 'presence.update',
        media: {
          audioEnabled: true,
          videoEnabled: false,
          screenEnabled: false,
        },
        activeActivityId: null,
      },
      at(60_000)
    );
    expect(errors(elsewhere)).toEqual([]);
    expect(elsewhere.state.roomActivities).toEqual(state.roomActivities);
    // Later she reopens it from the live list, as does Bob who joined it.
    const reopened = send(
      elsewhere.state,
      alice,
      {
        type: 'presence.update',
        media: {
          audioEnabled: true,
          videoEnabled: false,
          screenEnabled: false,
        },
        activeActivityId: 'tool:polls',
      },
      at(120_000)
    );
    expect(errors(reopened)).toEqual([]);
    expect(reopened.state.presence[alice.userId]?.activeActivityId).toBe(
      'tool:polls'
    );
    expect(liveIds(reopened.state)).toEqual(['tool:polls', 'board']);

    const closed = send(reopened.state, host, close('tool:polls'), at(180_000));
    expect(errors(closed)).toEqual([]);
    expect(liveIds(closed.state)).toEqual(['board']);
    expect(ofType(closed.broadcast, 'room.activities')[0]?.live).toEqual([
      expect.objectContaining({ id: 'board' }),
    ]);
    // Only the people inside are sent back to the call.
    expect(closed.direct).toEqual([
      {
        userId: alice.userId,
        message: {
          type: 'navigation',
          mode: 'activity.close',
          from: host.userId,
          view: { surface: 'tool', toolId: 'polls' },
          forced: true,
          createdAt: at(180_000),
        },
      },
    ]);
  });

  it('keeps an activity when its starter leaves; a room admin can still close it', () => {
    const { state } = scenarioA();
    const admitted = {
      ...state,
      presence: {
        ...state.presence,
        [granted.userId]: createMeetPresence(granted, now),
      },
    };
    const left = releaseParticipant(
      admitted,
      host.userId,
      roomId,
      at(2000),
      on
    );
    expect(left.state.presence[host.userId]).toBeUndefined();
    expect(liveIds(left.state)).toEqual(['tool:polls', 'board']);
    expect(left.state.roomActivityPace?.[host.userId]).toBeDefined();
    const closed = send(left.state, granted, close('board'), at(3000));
    expect(errors(closed)).toEqual([]);
    expect(liveIds(closed.state)).toEqual(['tool:polls']);
    // Pacing keeps only people still in the room.
    expect(closed.state.roomActivityPace?.[host.userId]).toBeUndefined();
  });

  it('accepts only a UUID board id, and only on the board activity', () => {
    const board = '3f1c6a52-9b1d-4e0a-8f7e-2d3c4b5a6978';
    const parse = (activityId: string, boardId: unknown) =>
      meetRealtimeClientMessageSchema.safeParse({
        type: 'activity.live.start',
        activityId,
        boardId,
      }).success;
    expect(parse('board', board)).toBe(true);
    for (const boardId of [
      '',
      'board-1',
      `${board}x`,
      `${board}${'0'.repeat(4096)}`,
      '<img src=x onerror=alert(1)>',
      board.replaceAll('-', ''),
      42,
    ])
      expect(parse('board', boardId)).toBe(false);
    expect(parse('tool:polls', board)).toBe(false);
  });

  it('clears the list when the call ends', () => {
    const { state } = scenarioA();
    const ended = send(state, host, { type: 'room.end' }, at(2000));
    expect(ended.state.ended).toBe(true);
    expect(ended.state.roomActivities).toBeUndefined();
    expect(ended.state.roomActivityPace).toBeUndefined();
  });

  it(`caps the room at ${MEET_LIVE_ACTIVITY_LIMIT} live activities`, () => {
    let state = room(host, alice);
    for (let n = 0; n < MEET_LIVE_ACTIVITY_LIMIT; n++) {
      const result = send(state, host, start(`tool:tool-${n}`), at(n * 1000));
      expect(errors(result)).toEqual([]);
      state = result.state;
    }
    const full = send(state, host, start('tool:one-more'), at(10_000));
    expect(errors(full)).toEqual(['activity_live_full']);
    expect(full.state.roomActivities).toBe(state.roomActivities);
    expect(full.broadcast).toEqual([]);
    const freed = send(state, host, close('tool:tool-0'), at(10_000));
    expect(
      errors(send(freed.state, host, start('tool:one-more'), at(10_200)))
    ).toEqual([]);
  });

  it('refuses a second start of a live activity, closing one that is not live, and bursts', () => {
    const { state } = scenarioA();
    expect(errors(send(state, host, start('tool:polls'), at(5000)))).toEqual([
      'activity_live_exists',
    ]);
    expect(errors(send(state, host, close('document'), at(5000)))).toEqual([
      'activity_not_live',
    ]);
    expect(errors(send(state, host, start('document'), at(1100)))).toEqual([
      'activity_live_rate_limited',
    ]);
  });
});

describe('older clients', () => {
  it('start sends today’s Summon with ask to everyone else, so older clients show Join / Not now', () => {
    const { polls, board } = scenarioA();
    const summon = (toolOrSurface: object, time: string) => ({
      type: 'navigation',
      mode: 'summon',
      from: host.userId,
      view: toolOrSurface,
      forced: true,
      ask: true,
      createdAt: time,
    });
    expect(polls.direct).toEqual([
      {
        userId: alice.userId,
        message: summon({ surface: 'tool', toolId: 'polls' }, now),
      },
      {
        userId: bob.userId,
        message: summon({ surface: 'tool', toolId: 'polls' }, now),
      },
    ]);
    expect(board.direct.map((entry) => entry.message)).toEqual([
      summon({ surface: 'board' }, at(1000)),
      summon({ surface: 'board' }, at(1000)),
    ]);
  });

  it('an invite sends the same Summon to the chosen people still in the room', () => {
    const { state } = scenarioA();
    const invited = send(
      state,
      host,
      invite('board', [bob.userId, id(99), host.userId]),
      at(3000)
    );
    expect(invited.state.roomActivities).toBe(state.roomActivities);
    expect(invited.broadcast).toEqual([]);
    expect(invited.direct).toEqual([
      {
        userId: bob.userId,
        message: expect.objectContaining({
          mode: 'summon',
          view: { surface: 'board' },
          ask: true,
          forced: true,
        }),
      },
    ]);
    expect(
      errors(send(state, host, invite('board', [id(99)]), at(3000)))
    ).toEqual(['activity_no_targets']);
  });

  it('any admitted participant, a guest too, may open a live activity', () => {
    const { state } = scenarioA();
    const withGuest = room(host, alice, bob, guest);
    const opened = send(
      {
        ...withGuest,
        roomActivities: state.roomActivities,
        roomActivitiesEnabled: true,
      },
      guest,
      {
        type: 'presence.update',
        media: {
          audioEnabled: false,
          videoEnabled: false,
          screenEnabled: false,
        },
        activeActivityId: 'tool:polls',
      },
      at(3000)
    );
    expect(errors(opened)).toEqual([]);
    expect(opened.state.presence[guest.userId]?.activeActivityId).toBe(
      'tool:polls'
    );
  });
});

describe('starting again right after a close', () => {
  it('waits out the invite pace, since a start summons the room', () => {
    const started = send(room(host, alice, bob), host, start('tool:polls'));
    const closed = send(started.state, host, close('tool:polls'), at(300));
    expect(errors(closed)).toEqual([]);
    const restarted = send(closed.state, host, start('tool:polls'), at(600));
    expect(errors(restarted)).toEqual(['activity_invite_rate_limited']);
    const later = send(closed.state, host, start('tool:polls'), at(1000));
    expect(errors(later)).toEqual([]);
  });
});
