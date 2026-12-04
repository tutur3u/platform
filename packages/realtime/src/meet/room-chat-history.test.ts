import { describe, expect, it } from 'vitest';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
  getMeetRealtimeScopesForRole,
  type MeetRealtimeTokenPayload,
  meetRealtimeTokenPayloadSchema,
  releaseParticipant,
} from './index';
import type { MeetRoomSnapshot } from './room';
import { MEET_CLASS_COHOST_SCOPE } from './room-admins';
import { applyRoomChatClear } from './room-chat-clear';
import { roomChatMessageCount, roomChatVisibleTo } from './room-chat-history';
import { roomService } from './room-service';

const base = Date.parse('2026-12-04T10:00:00.000Z');
const at = (minutes: number) => new Date(base + minutes * 60_000).toISOString();

function tokenFor(
  role: 'host' | 'speaker',
  userId: string,
  accountId: string,
  extra: Partial<MeetRealtimeTokenPayload> = {}
) {
  return meetRealtimeTokenPayloadSchema.parse({
    exp: base / 1000 + 86_400,
    limits: {},
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    mode: 'call',
    role,
    roomId: 'workspace:meeting',
    scopes: getMeetRealtimeScopesForRole(role),
    userId,
    accountId,
    displayName: role === 'host' ? 'Dan Dinh' : 'Late Joiner',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    ...extra,
  });
}

const host = tokenFor(
  'host',
  '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
  '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691'
);
const lateAccount = '4f0f3a7c-7a49-4a9d-9a8b-8d6f7e4c1b21';
const late = tokenFor(
  'speaker',
  'b7d8e1f2-6c3a-4c55-9e7b-0a1b2c3d4e5f',
  lateAccount
);
// The same person on a second connection (a new device id, same account).
const lateAgain = tokenFor(
  'speaker',
  'c1d2e3f4-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  lateAccount
);

function say(
  state: MeetRoomSnapshot,
  token: typeof host,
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

function roomWithHistory() {
  let state = admitOrHold(createMeetRoomSnapshot(), host, at(0)).state;
  state = say(state, host, 'before 1', at(1));
  state = say(state, host, 'before 2', at(2));
  return state;
}

describe('hide earlier chat from people who join later', () => {
  it('is on when the room has no stored setting', () => {
    const state = roomWithHistory();
    expect(state.settings?.hideEarlierChat).toBeUndefined();
    const joined = admitOrHold(state, late, at(3));
    expect(replayed(joined)).toEqual([]);
  });

  it('replays only messages from the first join on, through the socket and the history read', () => {
    let state = admitOrHold(roomWithHistory(), late, at(3)).state;
    state = say(state, host, 'after', at(4));
    const rejoin = admitOrHold(
      releaseParticipant(state, late.userId, late.roomId).state,
      late,
      at(5)
    );
    expect(replayed(rejoin)).toEqual(['after']);
    const read = roomService(
      rejoin.state,
      { ...late, scopes: [...late.scopes, 'meet:server'] },
      { action: 'read' }
    );
    expect(
      (read.body as { chat: { body: string }[] }).chat.map(({ body }) => body)
    ).toEqual(['after']);
  });

  it('keeps the original cutoff when the same account rejoins on another connection', () => {
    let state = admitOrHold(roomWithHistory(), late, at(3)).state;
    state = say(state, host, 'after', at(4));
    state = releaseParticipant(state, late.userId, late.roomId).state;
    const rejoined = admitOrHold(state, lateAgain, at(30));
    expect(rejoined.state.chatHistory?.firstJoinedAt?.[lateAccount]).toBe(
      Date.parse(at(3))
    );
    expect(replayed(rejoined)).toEqual(['after']);
  });

  it('shows hosts and room admins everything', () => {
    const state = admitOrHold(roomWithHistory(), late, at(3)).state;
    expect(roomChatVisibleTo(state, host).map(({ body }) => body)).toEqual([
      'before 1',
      'before 2',
    ]);
    const cohost = {
      ...late,
      scopes: [...late.scopes, MEET_CLASS_COHOST_SCOPE],
    };
    expect(roomChatVisibleTo(state, cohost)).toHaveLength(2);
    expect(roomChatVisibleTo(state, late)).toHaveLength(0);
  });

  it('shows the whole history when the host turns the setting off', () => {
    const state = roomWithHistory();
    const off = {
      ...state,
      settings: { shareNotes: false, hideEarlierChat: false },
    };
    expect(replayed(admitOrHold(off, late, at(3)))).toEqual([
      'before 1',
      'before 2',
    ]);
  });

  it('accepts the setting in a room settings patch from the host', () => {
    const state = roomWithHistory();
    const updated = applyMeetRoomCommand(state, {
      token: host,
      now: at(3),
      message: {
        type: 'room.settings.update',
        settings: { hideEarlierChat: false },
        requestId: 'settings',
      },
    });
    expect(updated.state.settings?.hideEarlierChat).toBe(false);
  });
});

describe('room admin clear chat', () => {
  it('refuses anyone but a room admin with 403', () => {
    const state = admitOrHold(roomWithHistory(), late, at(3)).state;
    const refused = applyRoomChatClear(state, late, { action: 'chat.clear' });
    expect(refused?.status).toBe(403);
    expect(refused?.state).toBe(state);
    const socket = applyMeetRoomCommand(state, {
      token: late,
      now: at(4),
      message: { type: 'chat.clear', requestId: 'clear' },
    });
    expect(socket.state.chat).toHaveLength(2);
    expect(socket.reply[0]).toMatchObject({
      type: 'error',
      error: 'permission_denied',
    });
  });

  it('clears live for everyone, fences reloads and keeps the counts', () => {
    let state = admitOrHold(roomWithHistory(), late, at(3)).state;
    state = say(state, late, 'mine', at(4));
    const cleared = applyMeetRoomCommand(state, {
      token: host,
      now: at(5),
      message: { type: 'chat.clear', requestId: 'clear' },
    });
    expect(cleared.reply[0]).toMatchObject({
      type: 'chat.cleared',
      by: 'Dan Dinh',
      requestId: 'clear',
    });
    expect(
      cleared.direct.map(({ userId, message }) => [userId, message.type])
    ).toEqual([
      [late.userId, 'chat.cleared'],
      [late.userId, 'chat.message'],
    ]);
    const line = cleared.state.chat?.[0];
    expect(cleared.state.chat).toHaveLength(1);
    expect(line).toMatchObject({
      system: { kind: 'chat.cleared', by: 'Dan Dinh' },
      body: 'Chat was cleared by Dan Dinh',
    });
    expect(JSON.stringify(cleared.state.chat)).not.toContain('before 1');
    expect(cleared.state.chatHistory).toMatchObject({
      clearedMessages: 3,
      clears: [
        {
          byAccountId: host.accountId,
          byName: 'Dan Dinh',
          messages: 3,
          at: Date.parse(at(5)),
        },
      ],
    });
    expect(roomChatMessageCount(cleared.state)).toBe(3);

    // A reload (rejoin) by anyone, the host included, shows nothing from before.
    let next = say(cleared.state, host, 'fresh', at(6));
    const hostRejoin = admitOrHold(
      releaseParticipant(next, host.userId, host.roomId).state,
      host,
      at(7)
    );
    expect(replayed(hostRejoin)).toEqual([
      'Chat was cleared by Dan Dinh',
      'fresh',
    ]);
    next = releaseParticipant(next, late.userId, late.roomId).state;
    expect(replayed(admitOrHold(next, late, at(8)))).toEqual([
      'Chat was cleared by Dan Dinh',
      'fresh',
    ]);
    expect(roomChatMessageCount(next)).toBe(4);
  });

  it('fences a stale entry that predates the clear', () => {
    const state = roomWithHistory();
    const cleared = applyRoomChatClear(
      state,
      host,
      { action: 'chat.clear' },
      Date.parse(at(5))
    )!.state;
    const stale = {
      ...cleared,
      chat: [...(state.chat ?? []), ...(cleared.chat ?? [])],
    };
    expect(roomChatVisibleTo(stale, host).map(({ body }) => body)).toEqual([
      'Chat was cleared by Dan Dinh',
    ]);
  });

  it('queues the files the cleared messages shared for deletion', () => {
    const state = {
      ...roomWithHistory(),
      attachments: {
        'a6f3a1d2-2c1b-4f6e-9a0d-1e2f3a4b5c6d': {
          id: 'a6f3a1d2-2c1b-4f6e-9a0d-1e2f3a4b5c6d',
          name: 'slides.pdf',
          size: 10,
          contentType: 'application/pdf',
          path: 'meet/slides.pdf',
          storageWsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
          ownerAccountId: host.accountId,
          generation: 'gen-1',
          published: true,
        },
      },
    };
    state.chat = state.chat?.map((entry, index) =>
      index === 0
        ? { ...entry, attachmentIds: ['a6f3a1d2-2c1b-4f6e-9a0d-1e2f3a4b5c6d'] }
        : entry
    );
    const cleared = applyRoomChatClear(state, host, { action: 'chat.clear' })!;
    expect(
      cleared.state.attachments?.['a6f3a1d2-2c1b-4f6e-9a0d-1e2f3a4b5c6d']
    ).toMatchObject({ discarded: true, deleting: true });
    expect(cleared.state.chatFiles?.pendingDeletes?.['gen-1']).toMatchObject({
      path: 'meet/slides.pdf',
    });
  });

  it('answers 403 through the room service for a participant', () => {
    const state = admitOrHold(roomWithHistory(), late, at(3)).state;
    expect(
      applyRoomChatClear(
        state,
        { ...late, scopes: [...late.scopes, 'meet:server'] },
        { action: 'chat.clear' }
      )?.status
    ).toBe(403);
  });
});
