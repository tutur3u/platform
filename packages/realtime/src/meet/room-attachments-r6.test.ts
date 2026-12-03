import { expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  getMeetRealtimeScopesForRole,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { applyChatMessage } from './room-chat';
import type { MeetRoomSnapshot } from './room';
import {
  applyRoomAttachment,
  chatUploadCleanupAction,
  expireChatUploadReservations,
  MEET_CHAT_ACTOR_BYTE_BUDGET,
  MEET_CHAT_REAP_LIMIT,
  MEET_CHAT_UPLOAD_ORPHAN_TTL_MS,
  MEET_CHAT_UPLOAD_WRITING_TTL_MS,
  nextChatUploadAlarm,
  RESERVATION_TTL_MS,
  type ChatUploadDelete,
} from './room-attachments';
import { runChatUploadReaper } from './room-attachment-reaper';

const uploader = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const wsId = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const gen = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = '44444444-4444-4444-8444-444444444444';
const caller = { accountId: uploader, admin: false, admitted: true };
const token = meetRealtimeTokenPayloadSchema.parse({
  exp: 2000000000,
  limits: {},
  meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
  mode: 'call',
  role: 'speaker',
  roomId: 'room',
  scopes: [
    ...getMeetRealtimeScopesForRole('speaker'),
    'meet:server',
    'chat:write',
  ],
  userId: uploader,
  accountId: uploader,
  wsId,
});

function ready(generation = gen(1)) {
  let state = admitOrHold(
    createMeetRoomSnapshot(),
    token,
    '2026-11-23T00:00:00Z'
  ).state;
  const path = `Meet/m/Chat/${id}.${generation}.png`;
  state = applyRoomAttachment(
    state,
    { action: 'attachment.reserve', clientUploadId: id, size: 10 },
    caller,
    1_000
  ).state;
  state = applyRoomAttachment(
    state,
    {
      action: 'attachment.writing',
      clientUploadId: id,
      generation,
      path,
      storageWsId: wsId,
    },
    caller,
    1_000
  ).state;
  state = applyRoomAttachment(
    state,
    {
      action: 'attachment.stored',
      clientUploadId: id,
      path,
      storageWsId: wsId,
    },
    caller,
    1_000
  ).state;
  return applyRoomAttachment(
    state,
    {
      action: 'attach',
      attachment: {
        id,
        name: 'a.png',
        size: 10,
        contentType: 'image/png',
        path,
        storageWsId: wsId,
      },
    },
    caller,
    1_000
  ).state;
}

it('ignores a cleanup ack that does not match the current generation', () => {
  let state = createMeetRoomSnapshot();
  state = {
    ...state,
    chatFiles: {
      pendingDeletes: {
        [gen(1)]: {
          generation: gen(1),
          clientUploadId: id,
          path: `Meet/m/Chat/${id}.${gen(1)}.png`,
          storageWsId: wsId,
          accountId: uploader,
          attempts: 0,
          bytes: 25,
        },
        [gen(2)]: {
          generation: gen(2),
          clientUploadId: id,
          path: `Meet/m/Chat/${id}.${gen(2)}.png`,
          storageWsId: wsId,
          accountId: uploader,
          attempts: 0,
          bytes: 25,
        },
      },
    },
  };
  const acked = applyRoomAttachment(
    state,
    { action: 'attachment.reaped', acks: [{ generation: gen(1) }] },
    caller,
    1_000
  );
  expect(acked.state.chatFiles?.pendingDeletes?.[gen(1)]).toBeUndefined();
  expect(acked.state.chatFiles?.pendingDeletes?.[gen(2)]?.path).toContain(
    gen(2)
  );
  const stale = applyRoomAttachment(
    acked.state,
    { action: 'attachment.reaped', acks: [{ generation: gen(1) }] },
    caller,
    1_000
  );
  expect(stale.state.chatFiles?.pendingDeletes?.[gen(2)]?.bytes).toBe(25);
});

it('keeps the byte charge until the exact key is acknowledged', () => {
  const state = ready();
  const released = applyRoomAttachment(
    state,
    { action: 'attachment.release', clientUploadId: id },
    caller,
    1_000
  );
  expect(released.status).toBeUndefined();
  expect(released.state.attachments?.[id]?.deleting).toBe(true);
  expect(
    applyRoomAttachment(
      released.state,
      {
        action: 'attachment.reserve',
        clientUploadId: gen(9),
        size: MEET_CHAT_ACTOR_BYTE_BUDGET,
      },
      caller,
      1_000
    ).status
  ).toBe(429);
  const freed = applyRoomAttachment(
    released.state,
    { action: 'attachment.reaped', acks: [{ generation: gen(1) }] },
    caller,
    1_000
  ).state;
  expect(
    applyRoomAttachment(
      freed,
      { action: 'attachment.reserve', clientUploadId: gen(9), size: 10 },
      caller,
      1_000
    ).status
  ).toBeUndefined();
});

it('refuses to publish a file once release has claimed its key', () => {
  const released = applyRoomAttachment(
    ready(),
    { action: 'attachment.release', clientUploadId: id },
    caller,
    1_000
  ).state;
  const sent = applyChatMessage(
    released,
    {
      type: 'chat.message',
      body: 'see file',
      clientMessageId: gen(3),
      requestId: 'request',
      attachmentIds: [id],
    },
    token,
    '2026-11-23T00:00:00Z'
  );
  expect(sent.reply[0]).toMatchObject({ error: 'attachment_unavailable' });
  const published = applyChatMessage(
    ready(),
    {
      type: 'chat.message',
      body: 'see file',
      clientMessageId: gen(4),
      requestId: 'request',
      attachmentIds: [id],
    },
    token,
    '2026-11-23T00:00:00Z'
  ).state;
  expect(
    applyRoomAttachment(
      published,
      { action: 'attachment.release', clientUploadId: id },
      caller,
      1_000
    ).status
  ).toBe(409);
});

it('does not sweep a key while its write is still in flight', () => {
  let state = createMeetRoomSnapshot();
  state = applyRoomAttachment(
    state,
    { action: 'attachment.reserve', clientUploadId: id, size: 10 },
    caller,
    1_000
  ).state;
  state = applyRoomAttachment(
    state,
    {
      action: 'attachment.writing',
      clientUploadId: id,
      generation: gen(1),
      path: `Meet/m/Chat/${id}.${gen(1)}.png`,
      storageWsId: wsId,
    },
    caller,
    1_000
  ).state;
  const swept = expireChatUploadReservations(
    state,
    1_000 + RESERVATION_TTL_MS + 1
  );
  expect(swept.chatFiles?.reservations?.[id]?.writing).toBe(true);
  expect(swept.chatFiles?.pendingDeletes?.[gen(1)]).toBeUndefined();
});

it('keeps a delete alarm while an orphan remains, including after the room ends', () => {
  const state = {
    ...createMeetRoomSnapshot(),
    ended: true,
    chatFiles: {
      pendingDeletes: {
        [gen(1)]: {
          generation: gen(1),
          clientUploadId: id,
          path: `Meet/m/Chat/${id}.${gen(1)}.png`,
          storageWsId: wsId,
          accountId: uploader,
          attempts: 0,
          bytes: 10,
          nextAttemptAt: 5_000,
        },
      },
    },
  };
  expect(nextChatUploadAlarm(state, 1_000)).toBe(5_000);
  const done = applyRoomAttachment(
    state,
    { action: 'attachment.reaped', acks: [{ generation: gen(1) }] },
    caller,
    1_000
  ).state;
  expect(nextChatUploadAlarm(done, 1_000)).toBeUndefined();
  expect(chatUploadCleanupAction('attachment.reap')).toBe(true);
  expect(chatUploadCleanupAction('attachment.reserve')).toBe(false);
});

it('pages twenty-one expired objects without dropping the last', () => {
  const pendingDeletes: Record<string, ChatUploadDelete> = {};
  for (let index = 0; index < MEET_CHAT_REAP_LIMIT + 1; index += 1) {
    const key = gen(70 + index);
    pendingDeletes[key] = {
      generation: key,
      clientUploadId: id,
      path: `Meet/m/Chat/${key}.png`,
      storageWsId: wsId,
      accountId: uploader,
      attempts: 0,
      bytes: 1,
    };
  }
  const first = applyRoomAttachment(
    { ...createMeetRoomSnapshot(), chatFiles: { pendingDeletes } },
    { action: 'attachment.reap' },
    caller,
    1_000
  );
  const claimed = (first.body as { deletes: { generation: string }[] }).deletes;
  expect(claimed).toHaveLength(MEET_CHAT_REAP_LIMIT);
  const acked = applyRoomAttachment(
    first.state,
    {
      action: 'attachment.reaped',
      acks: claimed.map((item) => ({ generation: item.generation })),
    },
    caller,
    1_000
  ).state;
  const second = applyRoomAttachment(
    acked,
    { action: 'attachment.reap' },
    caller,
    1_000
  );
  expect((second.body as { deletes: unknown[] }).deletes).toHaveLength(1);
});

function pending(generation: string, bytes: number): ChatUploadDelete {
  return {
    generation,
    clientUploadId: id,
    path: `Meet/m/Chat/${id}.${generation}.png`,
    storageWsId: wsId,
    accountId: uploader,
    attempts: 0,
    bytes,
    nextAttemptAt: 1_000,
  };
}

it('drops only the generation storage confirmed', async () => {
  let state = {
    ...createMeetRoomSnapshot(),
    chatFiles: {
      pendingDeletes: {
        [gen(1)]: pending(gen(1), 10),
        [gen(2)]: pending(gen(2), 25),
      },
    },
  };
  const result = await runChatUploadReaper({
    env: {
      MEET_CHAT_UPLOADS: {
        fetch: async () => Response.json({ acked: [gen(1)] }),
      },
    },
    secret: 'secret',
    roomName: 'room',
    now: 1_000,
    read: () => state,
    commit: async (next) => {
      state = next;
    },
  });
  expect(result).toBe('ran');
  expect(state.chatFiles?.pendingDeletes?.[gen(1)]).toBeUndefined();
  expect(state.chatFiles?.pendingDeletes?.[gen(2)]).toMatchObject({
    attempts: 1,
    bytes: 25,
  });
});

it('keeps the charge when the delete worker cannot be reached', async () => {
  let state = {
    ...createMeetRoomSnapshot(),
    chatFiles: { pendingDeletes: { [gen(1)]: pending(gen(1), 10) } },
  };
  await runChatUploadReaper({
    env: {
      MEET_CHAT_UPLOADS: {
        fetch: async () => {
          throw new Error('unreachable');
        },
      },
    },
    secret: 'secret',
    roomName: 'room',
    now: 1_000,
    read: () => state,
    commit: async (next) => {
      state = next;
    },
  });
  expect(state.chatFiles?.pendingDeletes?.[gen(1)]).toMatchObject({
    attempts: 1,
    bytes: 10,
  });
});

it('persists the stop fence and does not delete', async () => {
  let fetched = false;
  let state: MeetRoomSnapshot = {
    ...createMeetRoomSnapshot(),
    chatFiles: { pendingDeletes: { [gen(1)]: pending(gen(1), 10) } },
  };
  const result = await runChatUploadReaper({
    env: {
      MEET_CHAT_UPLOAD_CLEANUP_DISABLED: 'true',
      MEET_CHAT_UPLOADS: {
        fetch: async () => {
          fetched = true;
          return Response.json({ acked: [gen(1)] });
        },
      },
    },
    secret: 'secret',
    roomName: 'room',
    now: 1_000,
    read: () => state,
    commit: async (next) => {
      state = next;
    },
  });
  expect(result).toBe('fenced');
  expect(fetched).toBe(false);
  expect(state.chatFiles?.cleanupStopped).toBe(true);
  expect(state.chatFiles?.pendingDeletes?.[gen(1)]?.bytes).toBe(10);
  expect(
    applyRoomAttachment(state, { action: 'attachment.reap' }, caller, 1_000)
      .body
  ).toEqual({ deletes: [] });
});

it('leaves an unpublished file in place until the meeting ends', () => {
  const file = {
    id,
    name: 'a.png',
    size: 10,
    contentType: 'image/png',
    path: `Meet/m/Chat/${id}.${gen(1)}.png`,
    storageWsId: wsId,
    ownerAccountId: uploader,
    generation: gen(1),
  };
  const open = expireChatUploadReservations(
    {
      ...createMeetRoomSnapshot(),
      attachments: { [id]: file },
    } as MeetRoomSnapshot,
    1_000
  );
  expect(open.attachments?.[id]?.deleting).toBeUndefined();
  const ended = expireChatUploadReservations(
    {
      ...createMeetRoomSnapshot(),
      ended: true,
      attachments: { [id]: file },
    } as MeetRoomSnapshot,
    1_000
  );
  expect(ended.attachments?.[id]?.deleting).toBe(true);
  expect(ended.chatFiles?.pendingDeletes?.[gen(1)]?.bytes).toBe(10);
});

function writing(at = 1_000) {
  let state = createMeetRoomSnapshot();
  state = applyRoomAttachment(
    state,
    { action: 'attachment.reserve', clientUploadId: id, size: 10 },
    caller,
    at
  ).state;
  return applyRoomAttachment(
    state,
    {
      action: 'attachment.writing',
      clientUploadId: id,
      generation: gen(1),
      path: `Meet/m/Chat/${id}.${gen(1)}.png`,
      storageWsId: wsId,
    },
    caller,
    at
  ).state;
}

it('turns a cancelled in-flight write into a pending delete when storage finishes', () => {
  const cancelled = applyRoomAttachment(
    writing(),
    { action: 'attachment.release', clientUploadId: id },
    caller,
    1_000
  );
  expect(cancelled.body).toEqual({ ok: true });
  expect(cancelled.state.chatFiles?.reservations?.[id]?.cancelled).toBe(true);
  const stored = applyRoomAttachment(
    cancelled.state,
    {
      action: 'attachment.stored',
      clientUploadId: id,
      path: `Meet/m/Chat/${id}.${gen(1)}.png`,
      storageWsId: wsId,
    },
    caller,
    2_000
  );
  expect(stored.status).toBeUndefined();
  expect(stored.body).toMatchObject({
    cancelled: true,
    path: `Meet/m/Chat/${id}.${gen(1)}.png`,
    generation: gen(1),
    storageWsId: wsId,
  });
  expect(stored.state.chatFiles?.reservations?.[id]).toBeUndefined();
  expect(stored.state.chatFiles?.pendingDeletes?.[gen(1)]?.bytes).toBe(10);
  const again = applyRoomAttachment(
    stored.state,
    { action: 'attachment.release', clientUploadId: id },
    caller,
    2_000
  );
  expect(again.body).toEqual({ ok: true });
});

it('deletes a write that never reports back once the writing ceiling passes', () => {
  const open = writing();
  const early = expireChatUploadReservations(
    open,
    1_000 + MEET_CHAT_UPLOAD_WRITING_TTL_MS
  );
  expect(early.chatFiles?.reservations?.[id]?.writing).toBe(true);
  expect(early.chatFiles?.pendingDeletes?.[gen(1)]).toBeUndefined();
  const late = expireChatUploadReservations(
    open,
    1_000 + MEET_CHAT_UPLOAD_WRITING_TTL_MS + 1
  );
  expect(late.chatFiles?.reservations?.[id]).toBeUndefined();
  expect(late.chatFiles?.pendingDeletes?.[gen(1)]?.bytes).toBe(10);
  expect(nextChatUploadAlarm(open, 1_000)).toBe(
    1_000 + MEET_CHAT_UPLOAD_WRITING_TTL_MS
  );
});

it('measures the orphan deadline from when storage finished', () => {
  const at = 1_000;
  const storedAt = at + 6 * 60 * 1000;
  const path = `Meet/m/Chat/${id}.${gen(1)}.png`;
  const stored = applyRoomAttachment(
    writing(at),
    {
      action: 'attachment.stored',
      clientUploadId: id,
      path,
      storageWsId: wsId,
    },
    caller,
    storedAt
  );
  expect(stored.status).toBeUndefined();
  expect(stored.state.chatFiles?.reservations?.[id]?.storedAt).toBe(storedAt);
  const attached = applyRoomAttachment(
    stored.state,
    {
      action: 'attach',
      attachment: {
        id,
        name: 'a.png',
        size: 10,
        contentType: 'image/png',
        path,
        storageWsId: wsId,
      },
    },
    caller,
    storedAt
  );
  expect(attached.status).toBeUndefined();
  const held = expireChatUploadReservations(
    stored.state,
    storedAt + MEET_CHAT_UPLOAD_ORPHAN_TTL_MS
  );
  expect(held.chatFiles?.reservations?.[id]?.stored).toBe(true);
  const swept = expireChatUploadReservations(
    stored.state,
    storedAt + MEET_CHAT_UPLOAD_ORPHAN_TTL_MS + 1
  );
  expect(swept.chatFiles?.pendingDeletes?.[gen(1)]?.path).toBe(path);
});

it('says a file is being removed when a delete is already in progress', () => {
  const released = applyRoomAttachment(
    ready(),
    { action: 'attachment.release', clientUploadId: id },
    caller,
    1_000
  ).state;
  expect(
    applyRoomAttachment(
      released,
      { action: 'attachment.release', clientUploadId: id },
      caller,
      1_000
    ).body
  ).toMatchObject({ error: 'Attachment is being removed' });
});

it('posts at most twenty due keys and skips a row that has used its attempts', async () => {
  const pendingDeletes: Record<string, ChatUploadDelete> = {
    [gen(200)]: { ...pending(gen(200), 1), attempts: 8 },
  };
  for (let index = 0; index < 25; index += 1)
    pendingDeletes[gen(80 + index)] = pending(gen(80 + index), 1);
  let posted: { generation: string }[] = [];
  let state: MeetRoomSnapshot = {
    ...createMeetRoomSnapshot(),
    chatFiles: { pendingDeletes },
  };
  await runChatUploadReaper({
    env: {
      MEET_CHAT_UPLOADS: {
        fetch: async (request: Request) => {
          posted = (
            (await request.json()) as { items: { generation: string }[] }
          ).items;
          return Response.json({ acked: [] });
        },
      },
    },
    secret: 'secret',
    roomName: 'room',
    now: 1_000,
    read: () => state,
    commit: async (next) => {
      state = next;
    },
  });
  expect(posted).toHaveLength(20);
  expect(posted.some((item) => item.generation === gen(200))).toBe(false);
});

it('does not re-arm pending deletes when no delete binding is configured', async () => {
  let state: MeetRoomSnapshot = {
    ...createMeetRoomSnapshot(),
    chatFiles: { pendingDeletes: { [gen(1)]: pending(gen(1), 10) } },
  };
  const result = await runChatUploadReaper({
    env: {},
    secret: 'secret',
    roomName: 'room',
    now: 1_000,
    read: () => state,
    commit: async (next) => {
      state = next;
    },
  });
  expect(result).toBe('unbound');
  expect(nextChatUploadAlarm(state, 1_000, { pending: false })).toBeUndefined();
});

it('uses the stored room name after eviction and does not re-arm without one', async () => {
  let state: MeetRoomSnapshot = {
    ...createMeetRoomSnapshot(),
    roomName: 'room-from-storage',
    chatFiles: { pendingDeletes: { [gen(1)]: pending(gen(1), 10) } },
  };
  let postedRoom = '';
  const woke = await runChatUploadReaper({
    env: {
      MEET_CHAT_UPLOADS: {
        fetch: async (request: Request) => {
          postedRoom = ((await request.json()) as { roomId: string }).roomId;
          return Response.json({ acked: [gen(1)] });
        },
      },
    },
    secret: 'secret',
    roomName: undefined,
    now: 1_000,
    read: () => state,
    commit: async (next) => {
      state = next;
    },
  });
  expect(woke).toBe('ran');
  expect(postedRoom).toBe('room-from-storage');
  const cold: MeetRoomSnapshot = {
    ...createMeetRoomSnapshot(),
    chatFiles: { pendingDeletes: { [gen(1)]: pending(gen(1), 10) } },
  };
  const missing = await runChatUploadReaper({
    env: {
      MEET_CHAT_UPLOADS: { fetch: async () => Response.json({ acked: [] }) },
    },
    secret: undefined,
    roomName: undefined,
    now: 1_000,
    read: () => cold,
    commit: async () => undefined,
  });
  expect(missing).toBe('unbound');
});
