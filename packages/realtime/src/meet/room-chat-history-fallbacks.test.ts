import { describe, expect, it } from 'vitest';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
  getMeetRealtimeScopesForRole,
  type MeetRealtimeTokenPayload,
  meetRealtimeTokenPayloadSchema,
} from './index';
import type { MeetRoomSnapshot } from './room';
import {
  MEET_CHAT_JOIN_LIMIT,
  roomChatVisibleTo,
  stampChatFirstJoin,
} from './room-chat-history';

const base = Date.parse('2026-12-05T08:00:00.000Z');
const at = (minutes: number) => new Date(base + minutes * 60_000).toISOString();

function tokenFor(
  role: 'host' | 'speaker',
  userId: string,
  accountId: string,
  displayName: string
) {
  return meetRealtimeTokenPayloadSchema.parse({
    exp: base / 1000 + 86_400,
    limits: {},
    meetingId: '6a0c4d55-6f1e-4b8e-9d3c-2b7f0e1a9c44',
    mode: 'call',
    role,
    roomId: 'workspace:meeting',
    scopes: getMeetRealtimeScopesForRole(role),
    userId,
    accountId,
    displayName,
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
  });
}

const HOST = '1d2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const LATE_ACCOUNT = '2e3f4a5b-6c7d-4e8f-9a0b-1c2d3e4f5a6b';
const LATE_DEVICE = '3f4a5b6c-7d8e-4f9a-8b1c-2d3e4f5a6b7c';
const host = tokenFor('host', HOST, HOST, 'Dan Dinh');
const late = tokenFor('speaker', LATE_DEVICE, LATE_ACCOUNT, 'Late Joiner');

function say(
  state: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload,
  body: string,
  now: string
) {
  return applyMeetRoomCommand(state, {
    token,
    now,
    message: { type: 'chat.message', body, requestId: `r-${body}` },
  }).state;
}

function replayed(outcome: ReturnType<typeof admitOrHold>) {
  return outcome.reply
    .filter((message) => message.type === 'chat.message')
    .map((message) => (message as { body: string }).body);
}

/** Host chat at minutes 1, 2 and 5, before anyone else joins. */
function roomWithChat() {
  let state = admitOrHold(createMeetRoomSnapshot(), host, at(0)).state;
  state = say(state, host, 'one', at(1));
  state = say(state, host, 'two', at(2));
  state = say(state, host, 'five', at(5));
  return state;
}

const bodies = (state: MeetRoomSnapshot, viewer: MeetRealtimeTokenPayload) =>
  roomChatVisibleTo(state, viewer).map(({ body }) => body);

describe('late-joiner cutoff in rooms without a first-join stamp', () => {
  it('uses the earliest attendance the account already has', () => {
    const state: MeetRoomSnapshot = {
      ...roomWithChat(),
      attendance: [
        {
          sourceKey: `${LATE_DEVICE}:${at(4)}`,
          deviceUserId: LATE_DEVICE,
          kind: 'member',
          userId: LATE_ACCOUNT,
          displayName: 'Late Joiner',
          joinedAt: at(4),
        },
        {
          sourceKey: `old-device:${at(2)}`,
          deviceUserId: 'old-device',
          kind: 'member',
          userId: LATE_ACCOUNT,
          displayName: 'Late Joiner',
          joinedAt: at(2),
          leftAt: at(3),
        },
      ],
    };
    expect(state.chatHistory?.firstJoinedAt?.[LATE_ACCOUNT]).toBeUndefined();

    expect(bodies(state, late)).toEqual(['two', 'five']);
    expect(
      stampChatFirstJoin(state, late, Date.parse(at(30)))?.firstJoinedAt?.[
        LATE_ACCOUNT
      ]
    ).toBe(Date.parse(at(2)));
  });

  it('gives a viewer the room never saw no earlier chat', () => {
    expect(bodies(roomWithChat(), late)).toEqual([]);
  });

  it('still shows the host every message', () => {
    expect(bodies(roomWithChat(), host)).toEqual(['one', 'two', 'five']);
  });
});

describe('late-joiner cutoff once the first-join map is full', () => {
  function fullRoom() {
    const state = roomWithChat();
    const firstJoinedAt: Record<string, number> = {
      ...state.chatHistory?.firstJoinedAt,
    };
    for (
      let index = 0;
      Object.keys(firstJoinedAt).length < MEET_CHAT_JOIN_LIMIT;
      index++
    )
      firstJoinedAt[`person-${index}`] = base;
    return { ...state, chatHistory: { ...state.chatHistory, firstJoinedAt } };
  }

  it('records no new stamp and falls back to the live join time', () => {
    const joined = admitOrHold(fullRoom(), late, at(3));

    expect(
      joined.state.chatHistory?.firstJoinedAt?.[LATE_ACCOUNT]
    ).toBeUndefined();
    expect(
      Object.keys(joined.state.chatHistory?.firstJoinedAt ?? {})
    ).toHaveLength(MEET_CHAT_JOIN_LIMIT);
    expect(replayed(joined)).toEqual(['five']);
    expect(bodies(joined.state, late)).toEqual(['five']);
  });
});
