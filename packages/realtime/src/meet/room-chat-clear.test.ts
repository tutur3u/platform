import { describe, expect, it } from 'vitest';
import { applyMeetClassService } from './class-service';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
  getMeetRealtimeScopesForRole,
  type MeetRealtimeTokenPayload,
  meetRealtimeTokenPayloadSchema,
} from './index';
import type { MeetRoomSnapshot } from './room';
import { MEET_CLASS_COHOST_SCOPE } from './room-admins';
import { applyRoomChatClear } from './room-chat-clear';
import { eraseChatHistorySubject } from './room-chat-history';
import { type RoomServiceState, roomService } from './room-service';

const base = Date.parse('2026-12-04T10:00:00.000Z');
const at = (minutes: number) => new Date(base + minutes * 60_000).toISOString();
const HOST = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const LATE = '4f0f3a7c-7a49-4a9d-9a8b-8d6f7e4c1b21';
const COHOST = '6a1e2f3b-4c5d-4e6f-8a7b-9c0d1e2f3a4b';
const GUEST = '7b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e';

function tokenFor(
  role: 'host' | 'speaker',
  id: string,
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
    userId: id,
    accountId: id,
    displayName: role === 'host' ? 'Dan Dinh' : 'Late Joiner',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    ...extra,
  });
}
const host = tokenFor('host', HOST);
const late = tokenFor('speaker', LATE);
const server = (token: MeetRealtimeTokenPayload) => ({
  ...token,
  scopes: [...token.scopes, 'meet:server'],
});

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

/** The host chats before the late joiner arrives, then once after. */
function room() {
  let state = admitOrHold(createMeetRoomSnapshot(), host, at(0)).state;
  state = say(state, host, 'secret plan', at(1));
  state = admitOrHold(state, late, at(2)).state;
  state = say(state, host, 'welcome', at(3));
  return state as RoomServiceState;
}

const bodies = (chat: unknown) =>
  (chat as { body: string }[]).map(({ body }) => body);

describe('room Mira context follows what the asker can see', () => {
  it('live.context gives a late joiner only messages from their first join', () => {
    const state = room();
    const context = roomService(state, server(late), {
      action: 'live.context',
    });
    expect(context.status).toBeUndefined();
    expect(bodies((context.body as { chat: unknown }).chat)).toEqual([
      'welcome',
    ]);
    const hostContext = roomService(state, server(host), {
      action: 'live.context',
    });
    expect(bodies((hostContext.body as { chat: unknown }).chat)).toEqual([
      'secret plan',
      'welcome',
    ]);
  });

  it('ai.reserve sends room Mira only the asker-visible chat', () => {
    let state = room();
    state = say(
      state,
      late,
      '@ttr what did I miss?',
      at(4)
    ) as RoomServiceState;
    const question = state.chat?.at(-1);
    const reserved = roomService(state, server(late), {
      action: 'ai.reserve',
      messageId: question!.id,
    });
    expect(reserved.status).toBeUndefined();
    expect(bodies((reserved.body as { chat: unknown }).chat)).toEqual([
      'welcome',
      '@ttr what did I miss?',
    ]);
  });

  it('live.context after a clear carries nothing from before it', () => {
    const cleared = applyRoomChatClear(
      room(),
      host,
      { action: 'chat.clear' },
      Date.parse(at(5))
    )!.state;
    const context = roomService(cleared, server(host), {
      action: 'live.context',
    });
    expect(bodies((context.body as { chat: unknown }).chat)).toEqual([
      'Chat was cleared by Dan Dinh',
    ]);
  });
});

describe('room Mira after a clear', () => {
  function reservedThenCleared() {
    const state = {
      ...room(),
      aiRequests: {
        'question-1': {
          userId: LATE,
          status: 'pending' as const,
          startedAt: Date.parse(at(4)),
        },
        'question-2': {
          userId: HOST,
          status: 'done' as const,
          startedAt: Date.parse(at(4)),
          review: {
            text: 'Draft summary of the secret plan',
            continuation: 'secret plan continuation',
            approvals: [],
            workspaceId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
            workspaceName: 'Workspace',
            timezone: 'Asia/Ho_Chi_Minh',
            status: 'ready' as const,
            revision: 1,
          },
        },
      },
    } as RoomServiceState;
    return applyRoomChatClear(
      state,
      host,
      { action: 'chat.clear' },
      Date.parse(at(5))
    )!.state as RoomServiceState;
  }

  it('drops an answer to a request reserved before the clear', () => {
    const cleared = reservedThenCleared();
    const finished = roomService(cleared, server(late), {
      action: 'ai.finish',
      messageId: 'question-1',
      body: 'You missed the secret plan',
      costUsd: 0.01,
    });
    expect(finished.status).toBeUndefined();
    expect(finished.body).toEqual({ ok: true, dropped: 'chat_cleared' });
    expect(finished.messages).toEqual([]);
    expect(bodies(finished.state.chat)).toEqual([
      'Chat was cleared by Dan Dinh',
    ]);
    expect(finished.state.aiRequests?.['question-1']).toMatchObject({
      status: 'done',
      costUsd: 0.01,
    });
  });

  it('erases Mira review drafts written from the cleared chat', () => {
    const cleared = reservedThenCleared();
    expect(cleared.aiRequests?.['question-2']?.review).toMatchObject({
      text: '',
      continuation: '',
      approvals: [],
      status: 'discarded',
    });
    expect(JSON.stringify(cleared)).not.toContain('secret plan');
  });

  it('refuses a review draft saved for a request reserved before the clear', () => {
    const cleared = reservedThenCleared();
    const saved = roomService(cleared, server(late), {
      action: 'ai.review.save',
      messageId: 'question-1',
      review: {
        text: 'Late draft from the secret plan',
        continuation: 'more',
        approvals: [],
        workspaceId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
        workspaceName: 'Workspace',
        timezone: 'Asia/Ho_Chi_Minh',
      },
      costUsd: null,
    });
    expect(saved.status).toBe(409);
    expect(JSON.stringify(saved.state)).not.toContain('Late draft');
  });

  it('still posts an answer to a request reserved after the clear', () => {
    const cleared = reservedThenCleared();
    const state = {
      ...cleared,
      aiRequests: {
        ...cleared.aiRequests,
        'question-3': {
          userId: LATE,
          status: 'pending' as const,
          startedAt: Date.parse(at(6)),
        },
      },
    };
    const finished = roomService(state, server(late), {
      action: 'ai.finish',
      messageId: 'question-3',
      body: 'A fresh answer',
    });
    expect(bodies(finished.state.chat)).toEqual([
      'Chat was cleared by Dan Dinh',
      'A fresh answer',
    ]);
  });
});

describe('clear chat authorization over the socket', () => {
  const clear = (state: MeetRoomSnapshot, token: MeetRealtimeTokenPayload) =>
    applyMeetRoomCommand(state, {
      token,
      now: at(5),
      message: { type: 'chat.clear', requestId: 'clear' },
    });

  it('refuses a host who is not in the room', () => {
    const state = room();
    const absent = { ...state, presence: { [LATE]: state.presence[LATE]! } };
    const result = clear(absent, host);
    expect(result.reply[0]).toMatchObject({ error: 'permission_denied' });
    expect(result.state.chat).toHaveLength(2);
  });

  it('refuses a guest, whatever role or scope it claims', () => {
    const guest = tokenFor('host', GUEST, {
      guest: true,
      participantKind: 'guest',
      scopes: [
        ...getMeetRealtimeScopesForRole('host'),
        MEET_CLASS_COHOST_SCOPE,
      ],
    });
    // Seated directly: a guest who got past the lobby is still no room admin.
    const seated = room();
    const state = {
      ...seated,
      presence: {
        ...seated.presence,
        [GUEST]: {
          ...seated.presence[LATE]!,
          userId: GUEST,
          accountId: GUEST,
          guest: true as const,
          participantKind: 'guest' as const,
        },
      },
    };
    const result = clear(state, guest);
    expect(result.reply[0]).toMatchObject({ error: 'permission_denied' });
    expect(
      applyRoomChatClear(state, guest, { action: 'chat.clear' })?.status
    ).toBe(403);
  });

  it('refuses a co-host whose grant the room revoked', () => {
    const cohost = tokenFor('speaker', COHOST, {
      scopes: [
        ...getMeetRealtimeScopesForRole('speaker'),
        MEET_CLASS_COHOST_SCOPE,
      ],
    });
    const state = admitOrHold(room(), cohost, at(4)).state;
    // The room grant list no longer names this account.
    const revoked = { ...state, roomAdmins: [] };
    expect(
      applyRoomChatClear(revoked, cohost, { action: 'chat.clear' })?.status
    ).toBe(403);
    const granted = { ...state, roomAdmins: [COHOST] };
    expect(
      applyRoomChatClear(granted, cohost, { action: 'chat.clear' })?.status
    ).toBeUndefined();
  });
});

describe('clear chat erasure details', () => {
  const fileId = 'a6f3a1d2-2c1b-4f6e-9a0d-1e2f3a4b5c6d';
  const attachment = {
    id: fileId,
    name: 'secret-plan.pdf',
    size: 10,
    contentType: 'application/pdf',
    path: `Meet/m/Chat/${fileId}.pdf`,
    storageWsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    published: true,
  };
  function withFile(file: Record<string, unknown>) {
    const state = room();
    return {
      ...state,
      attachments: { [fileId]: { ...attachment, ...file } },
      chat: state.chat?.map((entry, index) =>
        index === 0 ? { ...entry, attachmentIds: [fileId] } : entry
      ),
    } as RoomServiceState;
  }

  it('drops a file with no generation when its path is not a room chat key', () => {
    const cleared = applyRoomChatClear(withFile({}), host, {
      action: 'chat.clear',
    })!.state;
    expect(cleared.attachments?.[fileId]).toBeUndefined();
    expect(cleared.chatFiles?.pendingDeletes ?? {}).toEqual({});
    expect(JSON.stringify(cleared)).not.toContain('secret-plan');
  });

  it('keeps a legacy chat file hidden once its message is evicted', () => {
    const legacy = {
      ...withFile({ generation: 'gen-1', ownerAccountId: HOST }),
      chat: [],
    } as RoomServiceState;
    const read = (state: RoomServiceState, token: MeetRealtimeTokenPayload) =>
      roomService(state, server(token), { action: 'attachment', id: fileId })
        .status;
    expect(read(legacy, late)).toBe(404);
    expect(read(legacy, host)).toBeUndefined();
    const shown = {
      ...legacy,
      settings: { shareNotes: false, hideEarlierChat: false },
    } as RoomServiceState;
    expect(read(shown, late)).toBeUndefined();
    const cleared = {
      ...shown,
      chatHistory: { ...shown.chatHistory, clearedAt: base },
    } as RoomServiceState;
    expect(read(cleared, late)).toBe(404);
  });

  it('erases a chat file on clear after its message was evicted', () => {
    const state = {
      ...withFile({
        generation: 'gen-1',
        ownerAccountId: HOST,
        sharedAt: at(1),
      }),
    };
    state.chat = state.chat?.slice(1);
    const cleared = applyRoomChatClear(state, host, {
      action: 'chat.clear',
    })!.state;
    expect(cleared.attachments?.[fileId]).toMatchObject({
      name: '',
      discarded: true,
      deleting: true,
    });
    expect(cleared.chatFiles?.pendingDeletes?.['gen-1']).toBeDefined();
  });

  it('hides a file shared before the cutoff after its message is evicted', () => {
    let state: MeetRoomSnapshot = admitOrHold(
      createMeetRoomSnapshot(),
      host,
      at(0)
    ).state;
    state = {
      ...state,
      attachments: {
        [fileId]: { ...attachment, published: false, ownerAccountId: HOST },
      },
    };
    state = applyMeetRoomCommand(state, {
      token: host,
      now: at(1),
      message: {
        type: 'chat.message',
        body: 'the plan',
        requestId: 'r-file',
        attachmentIds: [fileId],
      },
    }).state;
    expect(state.attachments?.[fileId]?.sharedAt).toBe(at(1));
    state = admitOrHold(state, late, at(2)).state;
    // The sharing message has left the retained chat window.
    const evicted = { ...state, chat: [] } as RoomServiceState;
    const read = (token: MeetRealtimeTokenPayload) =>
      roomService(evicted, server(token), { action: 'attachment', id: fileId })
        .status;
    expect(read(late)).toBe(404);
    expect(read(host)).toBeUndefined();
  });

  it('keeps a late joiner from reading a file shared in hidden chat', () => {
    const state = withFile({ generation: 'gen-1', ownerAccountId: HOST });
    const read = (token: MeetRealtimeTokenPayload) =>
      roomService(state, server(token), { action: 'attachment', id: fileId });
    expect(read(late).status).toBe(404);
    expect(read(host).status).toBeUndefined();
    const shown = { ...state, settings: { hideEarlierChat: false } };
    expect(
      roomService(shown as RoomServiceState, server(late), {
        action: 'attachment',
        id: fileId,
      }).status
    ).toBeUndefined();
  });

  it('keeps only the storage key the reaper needs for a stored file', () => {
    const cleared = applyRoomChatClear(
      withFile({ generation: 'gen-1', ownerAccountId: HOST }),
      host,
      { action: 'chat.clear' }
    )!.state;
    expect(cleared.attachments?.[fileId]).toMatchObject({
      name: '',
      published: false,
      deleting: true,
    });
    expect(cleared.chatFiles?.pendingDeletes?.['gen-1']?.path).toBe(
      attachment.path
    );
  });

  it('counts only people’s messages, not Mira lines or system lines', () => {
    const state = room();
    const withMira = {
      ...state,
      chat: [
        ...(state.chat ?? []),
        {
          type: 'chat.message' as const,
          id: 'mira-1',
          userId: 'mira',
          displayName: 'Mira',
          assistant: true,
          body: 'An answer',
          createdAt: at(4),
        },
      ],
    };
    const cleared = applyRoomChatClear(withMira, host, {
      action: 'chat.clear',
    })!;
    expect(cleared.body).toEqual({ ok: true, cleared: 2 });
    expect(cleared.state.chatHistory?.clearedMessages).toBe(2);
    const again = applyRoomChatClear(cleared.state, host, {
      action: 'chat.clear',
    })!;
    // The first clear's system line is not a message anyone wrote.
    expect(again.state.chatHistory?.clearedMessages).toBe(2);
  });
});

describe('attendance erasure covers chat history', () => {
  function clearedRoom() {
    return applyRoomChatClear(room(), host, { action: 'chat.clear' })!
      .state as RoomServiceState;
  }

  it('drops the subject first-join time and anonymises clears they made', () => {
    const state = clearedRoom();
    expect(state.chatHistory?.firstJoinedAt?.[LATE]).toBeDefined();
    const erasedLate = eraseChatHistorySubject(state, { userId: LATE });
    expect(erasedLate.chatHistory?.firstJoinedAt?.[LATE]).toBeUndefined();
    expect(erasedLate.chatHistory?.firstJoinedAt?.[HOST]).toBeDefined();
    const erasedHost = eraseChatHistorySubject(state, { userId: HOST });
    expect(erasedHost.chatHistory?.clears).toEqual([
      expect.objectContaining({ byAccountId: null, byName: null, messages: 2 }),
    ]);
    expect(erasedHost.chatHistory?.clearedMessages).toBe(2);
    expect(eraseChatHistorySubject(state, { guestId: GUEST })).toBe(state);
  });

  it('blanks the clearer on the clear line once they are erased', () => {
    const state = clearedRoom();
    expect(JSON.stringify(state.chat)).toContain('Dan Dinh');
    const erased = eraseChatHistorySubject(state, { userId: HOST });
    expect(erased.chat).toEqual([
      expect.objectContaining({
        userId: '',
        displayName: '',
        body: 'Chat was cleared',
        system: { kind: 'chat.cleared', by: '' },
      }),
    ]);
    expect(erased.chat?.[0]).not.toHaveProperty('accountId');
    const kept = JSON.stringify([erased.chat, erased.chatHistory]);
    expect(kept).not.toContain('Dan Dinh');
    expect(kept).not.toContain(HOST);
  });

  it('erases first-join times under guest and device ids too', () => {
    const device = 'c3d4e5f6-0a1b-4c2d-8e3f-4a5b6c7d8e9f';
    const state = {
      ...clearedRoom(),
      attendance: [
        {
          sourceKey: `${device}:${at(0)}`,
          deviceUserId: device,
          kind: 'guest' as const,
          guestId: GUEST,
          displayName: 'Guest',
          joinedAt: at(0),
        },
      ],
    };
    state.chatHistory = {
      ...state.chatHistory,
      firstJoinedAt: {
        ...state.chatHistory?.firstJoinedAt,
        [GUEST]: base,
        [device]: base,
      },
    };
    const erased = eraseChatHistorySubject(state, { guestId: GUEST });
    const keys = Object.keys(erased.chatHistory?.firstJoinedAt ?? {});
    expect(keys).not.toContain(GUEST);
    expect(keys).not.toContain(device);
    expect(keys).toEqual(expect.arrayContaining([HOST, LATE]));
  });

  it('applies through the attendance erase service for a subject and a meeting', () => {
    const state = clearedRoom();
    const erase = (claims: Record<string, unknown>) =>
      applyMeetClassService(
        state,
        {
          aud: 'meet-service',
          purpose: 'attendance-erase',
          roomId: 'room',
          exp: 1_800_000_000,
          generation: 1,
          ...claims,
        } as Parameters<typeof applyMeetClassService>[1],
        { attendance: false, timer: false },
        at(10)
      ).snapshot as RoomServiceState;
    const subject = erase({ erase: 'subject', userId: HOST });
    expect(subject.chatHistory?.clears?.[0]).toMatchObject({
      byAccountId: null,
      byName: null,
    });
    expect(subject.chatHistory?.firstJoinedAt?.[HOST]).toBeUndefined();
    expect(subject.chatHistory?.firstJoinedAt?.[LATE]).toBeDefined();
    const meeting = erase({ erase: 'meeting' });
    expect(meeting.chatHistory?.firstJoinedAt).toEqual({});
    expect(meeting.chatHistory?.clears?.[0]).toMatchObject({
      byAccountId: null,
      messages: 2,
    });
  });
});
