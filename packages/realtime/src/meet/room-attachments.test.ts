import { afterEach, expect, it, vi } from 'vitest';
import {
  applyRoomAttachment,
  MEET_CHAT_ACTOR_BYTE_BUDGET,
  MEET_CHAT_ACTOR_FILE_LIMIT,
  MEET_CHAT_ROOM_BYTE_BUDGET,
  type ChatUploadDelete,
  MEET_CHAT_REAP_LIMIT,
  MEET_CHAT_UPLOAD_ORPHAN_TTL_MS,
  nextChatUploadAlarm,
} from './room-attachments';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { type RoomServiceState, roomService } from './room-service';

const uploader = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const hostId = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2692';
const otherId = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2693';
const fileId = '44444444-4444-4444-8444-444444444444';
const now = '2026-11-23T00:00:00Z';
const token = (userId: string, role: 'host' | 'speaker' = 'speaker') =>
  meetRealtimeTokenPayloadSchema.parse({
    exp: 2000000000,
    limits: {},
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    mode: 'call',
    role,
    roomId: 'room',
    scopes: ['meet:server'],
    userId,
    accountId: userId,
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
  });
const member = token(uploader);
const host = token(hostId, 'host');
const other = token(otherId);

function room(extra: Record<string, unknown> = {}): RoomServiceState {
  let state = createMeetRoomSnapshot();
  for (const entry of [member, host, other])
    state = admitOrHold(state, entry, now).state;
  state = roomService(state, member, reserve(fileId, 10)).state;
  const attached = roomService(state, member, {
    action: 'attach',
    attachment: {
      id: fileId,
      name: 'slide.png',
      size: 10,
      contentType: 'image/png',
      path: `Meet/x/Chat/${fileId}-slide.png`,
      storageWsId: member.wsId,
    },
  }).state;
  return {
    ...attached,
    attachments: {
      [fileId]: { ...attached.attachments![fileId]!, ...extra },
    },
  };
}

it('answers a read with what signing needs and nothing about the uploader', () => {
  const read = roomService(room({ published: true }), other, {
    action: 'attachment',
    id: fileId,
  });
  expect(read.status).toBeUndefined();
  expect(Object.keys(read.body as object).sort()).toEqual([
    'contentType',
    'id',
    'name',
    'path',
    'size',
    'storageWsId',
  ]);
  const raw = JSON.stringify(read.body);
  for (const field of ['ownerAccountId', 'published', 'discarded', uploader])
    expect(raw).not.toContain(field);
});

it('lets only hosts read a withheld file', () => {
  const state = room({ published: true, withheld: true });
  for (const reader of [other, member])
    expect(
      roomService(state, reader, { action: 'attachment', id: fileId }).status
    ).toBe(404);
  expect(
    roomService(state, host, { action: 'attachment', id: fileId }).status
  ).toBeUndefined();
});

it('lets the uploader or a host remove a released file, and nobody else', () => {
  const released = room({ discarded: true, released: true });
  expect(
    roomService(released, other, { action: 'attachment.discard', id: fileId })
      .status
  ).toBe(404);
  for (const remover of [member, host]) {
    const discarded = roomService(released, remover, {
      action: 'attachment.discard',
      id: fileId,
    });
    expect(discarded.body).toMatchObject({ storageWsId: member.wsId });
    const deleted = roomService(discarded.state, remover, {
      action: 'attachment.deleted',
      id: fileId,
    });
    expect(deleted.state.attachments?.[fileId]).toBeUndefined();
  }
  const unsent = roomService(room(), host, {
    action: 'attachment.discard',
    id: fileId,
  });
  expect(unsent.status).toBeUndefined();
  expect(unsent.body).toMatchObject({ storageWsId: member.wsId });
});

const reserve = (id: string, size: number) => ({
  action: 'attachment.reserve' as const,
  clientUploadId: id,
  size,
});

it('refuses storage commands unless the caller is in the active meeting', () => {
  let state = createMeetRoomSnapshot();
  state = admitOrHold(state, member, now).state;
  const absentHost = roomService(state, host, reserve(fileId, 10));
  expect(absentHost.status).toBe(403);
  expect(absentHost.state.chatFiles).toBeUndefined();
  const ended = roomService(
    { ...room(), ended: true },
    member,
    reserve(fileId, 10)
  );
  expect(ended.status).toBe(403);
  expect(
    roomService({ ...room(), ended: true }, member, {
      action: 'attachment',
      id: fileId,
    }).status
  ).toBe(403);
});

it('reserves meeting bytes and an actor slot, then refunds a failed upload', () => {
  const admitted = admitOrHold(createMeetRoomSnapshot(), member, now).state;
  const held = roomService(admitted, member, reserve(fileId, 20));
  expect(held.status).toBeUndefined();
  expect(held.state.chatFiles?.reservations?.[fileId]?.bytes).toBe(20);
  const again = roomService(held.state, member, reserve(fileId, 20));
  expect(again.status).toBe(409);
  expect(again.state).toBe(held.state);
  const released = roomService(held.state, member, {
    action: 'attachment.release',
    clientUploadId: fileId,
  });
  expect(released.state.chatFiles?.reservations?.[fileId]).toBeUndefined();
  expect(released.state.chatFiles?.actorFiles?.[uploader]).toEqual([]);
});

it('returns the same attachment when a committed upload is retried', () => {
  const admitted = admitOrHold(createMeetRoomSnapshot(), member, now).state;
  const held = roomService(admitted, member, reserve(fileId, 10)).state;
  const saved = roomService(held, member, {
    action: 'attach',
    attachment: {
      id: fileId,
      name: 'slide.png',
      size: 10,
      contentType: 'image/png',
      path: `Meet/x/Chat/${fileId}.png`,
      storageWsId: member.wsId,
    },
  }).state;
  const retry = roomService(saved, member, reserve(fileId, 10));
  expect(retry.body).toMatchObject({
    already: true,
    id: fileId,
    name: 'slide.png',
  });
  expect(retry.state).toBe(saved);
});

it('stops a meeting at 200 MB and an actor at 50 files an hour', () => {
  const chunk = 25 * 1024 * 1024;
  const fourth = token('9b5c036d-d38d-4c12-b8e8-2e0b2b4a2694');
  const fifth = token('9b5c036d-d38d-4c12-b8e8-2e0b2b4a2695');
  let state = createMeetRoomSnapshot();
  for (const person of [member, host, other, fourth, fifth])
    state = admitOrHold(state, person, now).state;
  let index = 0;
  for (const person of [member, host, other, fourth]) {
    for (let copy = 0; copy < MEET_CHAT_ACTOR_BYTE_BUDGET / chunk; copy += 1) {
      const id = `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      index += 1;
      const held = roomService(state, person, reserve(id, chunk));
      expect(held.status).toBeUndefined();
      state = held.state;
    }
  }
  expect(roomService(state, fifth, reserve(fileId, 1)).status).toBe(429);
  state = admitOrHold(createMeetRoomSnapshot(), member, now).state;
  for (let index = 0; index < MEET_CHAT_ACTOR_FILE_LIMIT; index += 1) {
    const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
    state = roomService(state, member, reserve(id, 1)).state;
  }
  const blocked = roomService(state, member, reserve(fileId, 1));
  expect(blocked.status).toBe(429);
  expect(blocked.state).toBe(state);
});

const upload = (id: string, size = 10) => ({
  id,
  name: 'a.png',
  size,
  contentType: 'image/png',
  path: `Meet/m/Chat/${id}.png`,
  storageWsId: member.wsId,
});
const caller = { accountId: uploader, admin: false, admitted: true };
const uid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

it('caps one person at 50 MB while the meeting still has room', () => {
  const chunk = 25 * 1024 * 1024;
  let state = admitOrHold(createMeetRoomSnapshot(), member, now).state;
  state = admitOrHold(state, other, now).state;
  for (let index = 0; index < 2; index += 1)
    state = roomService(state, member, reserve(uid(index), chunk)).state;
  expect(roomService(state, member, reserve(uid(2), chunk)).status).toBe(429);
  expect(
    roomService(state, other, reserve(uid(3), chunk)).status
  ).toBeUndefined();
  expect(MEET_CHAT_ACTOR_BYTE_BUDGET).toBe(MEET_CHAT_ROOM_BYTE_BUDGET / 4);
});

it('P1 refuses a second in-flight reservation of the same upload', () => {
  let state = createMeetRoomSnapshot();
  state = applyRoomAttachment(
    state,
    reserve(uid(1), 25 * 1024 * 1024),
    caller,
    1000
  ).state;
  expect(
    applyRoomAttachment(state, reserve(uid(1), 25 * 1024 * 1024), caller, 1001)
      .status
  ).toBeGreaterThanOrEqual(400);
});

it('P2b keeps the hourly slot after a committed upload is cancelled', () => {
  let state = createMeetRoomSnapshot();
  let writes = 0;
  for (let index = 0; index < 500; index += 1) {
    const id = uid(1000 + index);
    const at = 1000 + index;
    const reserved = applyRoomAttachment(state, reserve(id, 1), caller, at);
    if (reserved.status) break;
    state = reserved.state;
    writes += 1;
    state = applyRoomAttachment(
      state,
      { action: 'attach', attachment: upload(id, 1) },
      caller,
      at
    ).state;
    const released = applyRoomAttachment(
      state,
      { action: 'attachment.release', clientUploadId: id },
      caller,
      at
    );
    expect(released.body).toMatchObject({ path: upload(id, 1).path });
    state = applyRoomAttachment(
      released.state,
      { action: 'attachment.purged', clientUploadId: id },
      caller,
      at
    ).state;
    expect(state.chatFiles?.reservations?.[id]).toBeUndefined();
  }
  expect(writes).toBe(MEET_CHAT_ACTOR_FILE_LIMIT);
});

it('P3 rejects attach after the reservation was released', () => {
  let state = createMeetRoomSnapshot();
  state = applyRoomAttachment(state, reserve(uid(2), 10), caller, 1000).state;
  state = applyRoomAttachment(
    state,
    { action: 'attachment.release', clientUploadId: uid(2) },
    caller,
    1000
  ).state;
  expect(
    applyRoomAttachment(
      state,
      { action: 'attach', attachment: upload(uid(2)) },
      caller,
      1000
    ).status
  ).toBeGreaterThanOrEqual(400);
});

it('P5 lets the owner release an unsent file after leaving', () => {
  let state = createMeetRoomSnapshot();
  state = applyRoomAttachment(state, reserve(uid(4), 10), caller, 1000).state;
  state = applyRoomAttachment(
    state,
    { action: 'attach', attachment: upload(uid(4)) },
    caller,
    1000
  ).state;
  const released = applyRoomAttachment(
    state,
    { action: 'attachment.release', clientUploadId: uid(4) },
    { accountId: uploader, admin: false, admitted: false },
    1000
  );
  expect(released.status).toBeUndefined();
  expect(released.state.attachments?.[uid(4)]?.ownerAccountId).toBe(uploader);
});

it('P6 refuses a takeover of a published attachment with no ledger row', () => {
  const id = uid(5);
  const state = {
    ...createMeetRoomSnapshot(),
    attachments: {
      [id]: { ...upload(id), ownerAccountId: uploader, published: true },
    },
  };
  const intruder = { accountId: otherId, admin: false, admitted: true };
  const reserved = applyRoomAttachment(state, reserve(id, 10), intruder, 1000);
  const attached = applyRoomAttachment(
    reserved.state,
    { action: 'attach', attachment: upload(id) },
    intruder,
    1000
  );
  expect(reserved.status).toBeGreaterThanOrEqual(400);
  expect(attached.status).toBeGreaterThanOrEqual(400);
  expect(attached.state.attachments?.[id]).toMatchObject({
    ownerAccountId: uploader,
    published: true,
  });
});

it('expires an uncommitted reservation after 15 minutes', () => {
  let state = createMeetRoomSnapshot();
  state = applyRoomAttachment(
    state,
    reserve(uid(6), MEET_CHAT_ACTOR_BYTE_BUDGET),
    caller,
    0
  ).state;
  expect(
    applyRoomAttachment(state, reserve(uid(7), 1), caller, 60_000).status
  ).toBe(429);
  expect(
    applyRoomAttachment(state, reserve(uid(7), 1), caller, 16 * 60 * 1000)
      .status
  ).toBeUndefined();
});

it('drops one shared timestamp when one of two same-millisecond reservations is released', () => {
  let state = createMeetRoomSnapshot();
  state = applyRoomAttachment(state, reserve(uid(8), 1), caller, 5000).state;
  state = applyRoomAttachment(state, reserve(uid(9), 1), caller, 5000).state;
  state = applyRoomAttachment(
    state,
    { action: 'attachment.release', clientUploadId: uid(8) },
    caller,
    5000
  ).state;
  expect(state.chatFiles?.actorFiles?.[uploader]).toEqual([5000]);
});

it('frees an unsent reservation once its owner leaves the room', () => {
  let state = admitOrHold(createMeetRoomSnapshot(), member, now).state;
  state = admitOrHold(state, other, now).state;
  state = roomService(state, member, reserve(uid(10), 20)).state;
  const presence = { ...state.presence };
  for (const [key, person] of Object.entries(presence)) {
    if ((person.accountId ?? person.userId) === uploader) delete presence[key];
  }
  const swept = roomService({ ...state, presence }, other, reserve(uid(11), 1));
  expect(swept.state.chatFiles?.reservations?.[uid(10)]).toBeUndefined();
  expect(swept.state.chatFiles?.actorFiles?.[uploader]).toEqual([]);
});

it('hits the hourly cap when a cancel lands during the upload', () => {
  let state = createMeetRoomSnapshot();
  let writes = 0;
  for (let index = 0; index < MEET_CHAT_ACTOR_FILE_LIMIT + 10; index += 1) {
    const id = uid(2000 + index);
    const reserved = applyRoomAttachment(state, reserve(id, 1), caller, 1000);
    if (reserved.status) break;
    state = reserved.state;
    writes += 1;
    state = applyRoomAttachment(
      state,
      {
        action: 'attachment.writing',
        clientUploadId: id,
        generation: uid(3000 + index),
        path: `Meet/m/Chat/${id}.${uid(3000 + index)}.png`,
        storageWsId: member.wsId,
      },
      caller,
      1000
    ).state;
    state = applyRoomAttachment(
      state,
      { action: 'attachment.release', clientUploadId: id },
      caller,
      1000
    ).state;
    expect(
      applyRoomAttachment(
        state,
        {
          action: 'attachment.stored',
          clientUploadId: id,
          path: `Meet/m/Chat/${id}.png`,
          storageWsId: member.wsId,
        },
        caller,
        1000
      ).status
    ).toBe(409);
    state = applyRoomAttachment(
      state,
      { action: 'attachment.purged', clientUploadId: id },
      caller,
      1000
    ).state;
  }
  expect(writes).toBe(MEET_CHAT_ACTOR_FILE_LIMIT);
  expect(state.chatFiles?.actorFiles?.[uploader]).toHaveLength(
    MEET_CHAT_ACTOR_FILE_LIMIT
  );
});

it('counts an in-flight write against the actor byte budget', () => {
  const chunk = 25 * 1024 * 1024;
  let state = createMeetRoomSnapshot();
  state = applyRoomAttachment(
    state,
    reserve(uid(30), chunk),
    caller,
    1000
  ).state;
  state = applyRoomAttachment(
    state,
    {
      action: 'attachment.writing',
      clientUploadId: uid(30),
      generation: uid(90),
      path: `Meet/m/Chat/${uid(30)}.${uid(90)}.png`,
      storageWsId: member.wsId,
    },
    caller,
    1000
  ).state;
  state = applyRoomAttachment(
    state,
    reserve(uid(31), chunk),
    caller,
    1000
  ).state;
  state = applyRoomAttachment(
    state,
    { action: 'attachment.release', clientUploadId: uid(30) },
    caller,
    1000
  ).state;
  expect(
    applyRoomAttachment(state, reserve(uid(32), chunk), caller, 1000).status
  ).toBe(429);
});

it('PROBE-2 refuses to purge another person reservation', () => {
  let state = admitOrHold(createMeetRoomSnapshot(), member, now).state;
  state = admitOrHold(state, other, now).state;
  state = roomService(state, member, reserve(uid(1), 5)).state;
  const purged = roomService(state, other, {
    action: 'attachment.purged',
    clientUploadId: uid(1),
  });
  expect(purged.status).toBe(404);
  expect(purged.state.chatFiles?.reservations?.[uid(1)]).toBeDefined();
});

it('PROBE-3 expires a stored upload after a few minutes and keeps the slot', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-23T00:00:00Z'));
  let state = admitOrHold(createMeetRoomSnapshot(), member, now).state;
  state = admitOrHold(state, other, now).state;
  state = roomService(state, member, reserve(uid(1), 5)).state;
  state = roomService(state, member, {
    action: 'attachment.stored',
    clientUploadId: uid(1),
    path: `Meet/m/Chat/${uid(1)}.png`,
    storageWsId: member.wsId,
  }).state;
  vi.setSystemTime(new Date('2026-11-30T00:00:00Z'));
  state = roomService(state, other, reserve(uid(2), 1)).state;
  expect(state.chatFiles?.reservations?.[uid(1)]).toBeUndefined();
  expect(state.chatFiles?.pendingDeletes?.[uid(1)]).toMatchObject({
    path: `Meet/m/Chat/${uid(1)}.png`,
  });
  expect(state.chatFiles?.actorFiles?.[uploader]).toHaveLength(1);
  expect(MEET_CHAT_UPLOAD_ORPHAN_TTL_MS).toBeLessThan(60 * 60 * 1000);
  vi.useRealTimers();
});

it('PROBE-4 another actor cannot reserve, attach or release a reserved id', () => {
  let state = admitOrHold(createMeetRoomSnapshot(), member, now).state;
  state = admitOrHold(state, other, now).state;
  state = roomService(state, member, reserve(uid(1), 5)).state;
  expect(roomService(state, other, reserve(uid(1), 5)).status).toBe(404);
  expect(
    roomService(state, other, {
      action: 'attachment.stored',
      clientUploadId: uid(1),
      path: 'x',
      storageWsId: other.wsId,
    }).status
  ).toBe(409);
  expect(
    roomService(state, other, {
      action: 'attach',
      attachment: upload(uid(1)),
    }).status
  ).toBe(409);
  expect(
    roomService(state, other, {
      action: 'attachment.release',
      clientUploadId: uid(1),
    }).status
  ).toBe(404);
  state = roomService(state, member, {
    action: 'attach',
    attachment: upload(uid(1)),
  }).state;
  expect(roomService(state, other, reserve(uid(1), 5)).status).toBe(404);
  expect(
    roomService(state, other, { action: 'attachment.discard', id: uid(1) })
      .status
  ).toBe(404);
});

const generation = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const attempt = (id: string, n: number) => ({
  action: 'attachment.writing' as const,
  clientUploadId: id,
  generation: generation(n),
  path: `Meet/m/Chat/${id}.${generation(n)}.png`,
  storageWsId: member.wsId,
});

it('arms a deadline as soon as an upload is reserved', () => {
  let state = createMeetRoomSnapshot();
  expect(nextChatUploadAlarm(state, 1_000)).toBeUndefined();
  state = applyRoomAttachment(state, reserve(uid(40), 1), caller, 1_000).state;
  expect(nextChatUploadAlarm(state, 1_000)).toBe(1_000 + 15 * 60 * 1000);
});

it('keeps an in-flight write fenced at the short expiry', () => {
  let state = createMeetRoomSnapshot();
  state = applyRoomAttachment(
    state,
    reserve(uid(42), MEET_CHAT_ACTOR_BYTE_BUDGET),
    caller,
    1_000
  ).state;
  state = applyRoomAttachment(state, attempt(uid(42), 42), caller, 1_000).state;
  const later = applyRoomAttachment(
    state,
    reserve(uid(43), 1),
    caller,
    1_000 + MEET_CHAT_UPLOAD_ORPHAN_TTL_MS + 1
  );
  expect(later.status).toBe(429);
  expect(later.state.chatFiles?.reservations?.[uid(42)]?.writing).toBe(true);
});

it('holds expired bytes until the recorded key is deleted', () => {
  const chunk = 25 * 1024 * 1024;
  let state = createMeetRoomSnapshot();
  for (const [id, n] of [
    [uid(50), 50],
    [uid(51), 51],
  ] as const) {
    state = applyRoomAttachment(state, reserve(id, chunk), caller, 1_000).state;
    state = applyRoomAttachment(state, attempt(id, n), caller, 1_000).state;
    state = applyRoomAttachment(
      state,
      {
        action: 'attachment.stored',
        clientUploadId: id,
        path: `Meet/m/Chat/${id}.${generation(n)}.png`,
        storageWsId: member.wsId,
      },
      caller,
      1_000
    ).state;
  }
  const at = 1_000 + MEET_CHAT_UPLOAD_ORPHAN_TTL_MS + 1;
  const expired = applyRoomAttachment(
    state,
    { action: 'attachment.reap' },
    caller,
    at
  );
  expect(expired.state.chatFiles?.pendingDeletes?.[uid(50)]?.bytes).toBe(chunk);
  expect(
    applyRoomAttachment(expired.state, reserve(uid(52), 1), caller, at).status
  ).toBe(429);
  const acked = applyRoomAttachment(
    expired.state,
    { action: 'attachment.reaped', ids: [uid(50), uid(51)] },
    caller,
    at
  ).state;
  expect(
    applyRoomAttachment(acked, reserve(uid(52), chunk), caller, at).status
  ).toBe(undefined);
});

it('never reuses a storage key between attempts', () => {
  const id = uid(60);
  let state = createMeetRoomSnapshot();
  state = applyRoomAttachment(state, reserve(id, 10), caller, 1_000).state;
  state = applyRoomAttachment(state, attempt(id, 1), caller, 1_000).state;
  const failed = applyRoomAttachment(
    state,
    { action: 'attachment.failed', clientUploadId: id },
    caller,
    1_000
  );
  const first = (failed.body as { path?: string }).path;
  state = applyRoomAttachment(
    failed.state,
    reserve(id, 10),
    caller,
    1_000
  ).state;
  const second = applyRoomAttachment(state, attempt(id, 2), caller, 1_000);
  expect(second.body).toMatchObject({
    path: `Meet/m/Chat/${id}.${generation(2)}.png`,
  });
  expect(first).not.toBe((second.body as { path?: string }).path);
  expect(second.state.chatFiles?.pendingDeletes?.[id]?.path).toBe(first);
});

it('pages twenty-one expired objects without dropping the last', () => {
  let state = createMeetRoomSnapshot();
  const pendingDeletes: Record<string, ChatUploadDelete> = {};
  for (let index = 0; index < MEET_CHAT_REAP_LIMIT + 1; index += 1) {
    const id = uid(70 + index);
    pendingDeletes[id] = {
      path: `Meet/m/Chat/${id}.png`,
      storageWsId: member.wsId,
      accountId: uploader,
      attempts: 0,
      bytes: 1,
    };
  }
  state = { ...state, chatFiles: { pendingDeletes } };
  const first = applyRoomAttachment(
    state,
    { action: 'attachment.reap' },
    caller,
    1_000
  );
  const claimed = (first.body as { deletes: { id: string }[] }).deletes;
  expect(claimed).toHaveLength(MEET_CHAT_REAP_LIMIT);
  const acked = applyRoomAttachment(
    first.state,
    { action: 'attachment.reaped', ids: claimed.map((item) => item.id) },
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

afterEach(() => vi.useRealTimers());
