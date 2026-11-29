import { docsRoomKey, Y } from '@tuturuuu/realtime/documents/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { roomFixture, type RoomSocket, updateFrame } from './room-test-fixture';

function applyRoomEvent(
  doc: Y.Doc,
  socket: RoomSocket,
  event: 'docs-snapshot' | 'docs-delta',
  cursor: number
) {
  const payloads = socket.events().flatMap((message) => {
    const frame = message as {
      event: string;
      payload: { cursor: number; update: number[] };
    };
    return frame.event === event ? [frame.payload] : [];
  });
  expect(payloads).toHaveLength(1);
  expect(payloads[0]).toMatchObject({ cursor, update: expect.any(Array) });
  Y.applyUpdate(doc, Uint8Array.from(payloads[0]!.update));
}

function addParagraph(doc: Y.Doc, value: string) {
  const paragraph = new Y.XmlElement('paragraph');
  const text = new Y.XmlText();
  paragraph.insert(0, [text]);
  doc.getXmlFragment('prosemirror').insert(0, [paragraph]);
  text.insert(0, value);
}

// Use a longer fixture ticket so the retry tests exercise the storage fence.
function retryTestExpiry() {
  return Math.floor(Date.now() / 1000) + 300;
}

type FlushFixture = Awaited<ReturnType<typeof roomFixture>>;

async function fireFlush(
  { room, storage, fireAlarm }: FlushFixture,
  delay: number
) {
  const at = Date.now() + delay;
  expect(await storage.getAlarm()).toBe(at);
  await vi.advanceTimersByTimeAsync(delay);
  expect(vi.getTimerCount()).toBe(1);
  await fireAlarm(room);
}

const retryDelays = [950, 1900, 3800, 7600, 15_200, 30_400, 57_000];

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  vi.setSystemTime(new Date('2026-11-29T00:00:00Z'));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('converges concurrent editors through live deltas and a durable reconnect snapshot', async () => {
  const { room, request, restart, sockets, storage, fireAlarm } =
    await roomFixture();
  const left = new Y.Doc();
  const right = new Y.Doc();
  const reconnected = new Y.Doc();
  try {
    expect((await room.fetch(request('socket'))).status).toBe(101);
    expect((await room.fetch(request('socket'))).status).toBe(101);
    const [first, second] = sockets;
    applyRoomEvent(left, first!, 'docs-snapshot', 0);
    applyRoomEvent(right, second!, 'docs-snapshot', 0);

    addParagraph(left, 'Left draft');
    addParagraph(right, 'Right draft');
    await room.webSocketMessage(
      first!.asSocket(),
      updateFrame(1, Array.from(Y.encodeStateAsUpdate(left)))
    );
    await room.webSocketMessage(
      second!.asSocket(),
      updateFrame(1, Array.from(Y.encodeStateAsUpdate(right)))
    );
    first!.close();
    await room.webSocketClose(first!.asSocket());
    await vi.advanceTimersByTimeAsync(1000);
    await fireAlarm(room);

    applyRoomEvent(right, second!, 'docs-delta', 1);
    expect(storage.transaction).toHaveBeenCalledOnce();
    const restarted = await restart();
    expect((await restarted.fetch(request('socket'))).status).toBe(101);
    applyRoomEvent(reconnected, sockets[2]!, 'docs-snapshot', 1);
    expect(Y.encodeStateAsUpdate(reconnected)).toEqual(
      Y.encodeStateAsUpdate(right)
    );
    expect(
      reconnected.getXmlFragment('prosemirror').toArray().map(String).sort()
    ).toEqual([
      '<paragraph>Left draft</paragraph>',
      '<paragraph>Right draft</paragraph>',
    ]);
  } finally {
    left.destroy();
    right.destroy();
    reconnected.destroy();
  }
});

it('acknowledges a replay of a durable edit without charging another update or write', async () => {
  const {
    room,
    request,
    restart,
    sockets,
    storage,
    update,
    persistedMeta,
    fireAlarm,
  } = await roomFixture();
  expect((await room.fetch(request('socket'))).status).toBe(101);
  const first = sockets[0]!;
  await room.webSocketMessage(first.asSocket(), updateFrame(1, update));
  await vi.advanceTimersByTimeAsync(1000);
  await fireAlarm(room);
  first.close();
  await room.webSocketClose(first.asSocket());

  const restarted = await restart();
  expect((await restarted.fetch(request('socket'))).status).toBe(101);
  const retry = sockets[1]!;
  const writes = storage.put.mock.calls.length;
  const schedules = storage.setAlarm.mock.calls.length;
  await restarted.webSocketMessage(retry.asSocket(), updateFrame(2, update));

  expect(retry.events()).toContainEqual({
    type: 'broadcast',
    event: 'docs-ack',
    payload: { id: 2, cursor: 1 },
  });
  expect(storage.put).toHaveBeenCalledTimes(writes);
  expect(storage.setAlarm).toHaveBeenCalledTimes(schedules);
  expect(storage.transaction).toHaveBeenCalledOnce();
  expect(await persistedMeta()).toMatchObject({
    cursor: 1,
    updates: 1,
    bytes: update.length,
  });
});

it('logs only room and batch metadata when a flush fails', async () => {
  const { room, request, sockets, storage, update, persistedMeta, fireAlarm } =
    await roomFixture();
  await room.fetch(request('socket'));
  await room.webSocketMessage(sockets[0]!.asSocket(), updateFrame(1, update));
  await vi.advanceTimersByTimeAsync(1000);
  storage.transaction.mockRejectedValueOnce(new Error(JSON.stringify(update)));
  await fireAlarm(room);

  expect(vi.mocked(console.error).mock.calls).toEqual([
    [
      'Docs room flush failed',
      {
        room: docsRoomKey(await persistedMeta()),
        cursor: 0,
        pendingCount: 1,
        pendingBytes: update.length,
      },
    ],
  ]);
});

it('keeps a failed flush alive and unacknowledged until the armed retry commits', async () => {
  const {
    room,
    request,
    sockets,
    storage,
    snapshot,
    update,
    persistedMeta,
    fireAlarm,
  } = await roomFixture(() => ({ cursor: 1, checkpointAt: Date.now() + 1000 }));
  const platform = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', platform);
  expect((await room.fetch(request('socket'))).status).toBe(101);
  const first = sockets[0]!;
  await room.webSocketMessage(first.asSocket(), updateFrame(1, update));
  await vi.advanceTimersByTimeAsync(1000);
  storage.transaction.mockRejectedValueOnce(new Error('Storage unavailable'));
  await fireAlarm(room);
  expect(platform).not.toHaveBeenCalled();
  const retryAt = Date.now() + 950;
  expect(await storage.getAlarm()).toBe(retryAt);
  await vi.advanceTimersByTimeAsync(500);
  expect(vi.getTimerCount()).toBe(1);

  expect(first.events()).toHaveLength(1);
  expect(await storage.get('snapshot')).toEqual(snapshot);
  expect(await persistedMeta()).toMatchObject({
    cursor: 1,
    updates: 0,
    bytes: 0,
  });
  expect((await room.fetch(request('socket'))).status).toBe(101);
  const second = sockets[1]!;
  expect(second.events()).toEqual([
    {
      type: 'broadcast',
      event: 'docs-snapshot',
      payload: { update: Array.from(snapshot), cursor: 1, published: 0 },
    },
  ]);

  await vi.advanceTimersByTimeAsync(retryAt - Date.now());
  expect(vi.getTimerCount()).toBe(1);
  await fireAlarm(room);
  expect(vi.getTimerCount()).toBe(0);
  expect(first.events()).toContainEqual({
    type: 'broadcast',
    event: 'docs-ack',
    payload: { id: 1, cursor: 2 },
  });
  expect(second.events()).toContainEqual({
    type: 'broadcast',
    event: 'docs-delta',
    payload: { update, cursor: 2 },
  });
  expect(await persistedMeta()).toMatchObject({
    cursor: 2,
    updates: 1,
    bytes: update.length,
  });
});

it('bounds retries and recovers the committed room through a fresh initialize', async () => {
  const checkpointAt = Date.now() + 30_000;
  const fixture = await roomFixture(() => ({ cursor: 1, checkpointAt }));
  const {
    room,
    request,
    restart,
    sockets,
    storage,
    snapshot,
    update,
    persistedMeta,
    fireAlarm,
  } = fixture;
  const platform = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', platform);
  expect((await room.fetch(request('socket', retryTestExpiry()))).status).toBe(
    101
  );
  const socket = sockets[0]!;
  await room.webSocketMessage(socket.asSocket(), updateFrame(1, update));
  storage.transaction.mockRejectedValue(new Error('Storage unavailable'));
  for (const delay of [1000, ...retryDelays]) await fireFlush(fixture, delay);

  expect(socket.events()).toHaveLength(1);
  expect(socket.close).toHaveBeenCalledExactlyOnceWith(
    1013,
    'Room storage unavailable'
  );
  expect(await storage.get('snapshot')).toEqual(snapshot);
  expect(await persistedMeta()).toMatchObject({
    cursor: 1,
    updates: 0,
    bytes: 0,
    flushBlocked: true,
  });
  expect(await storage.getAlarm()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  expect(storage.transaction).toHaveBeenCalledTimes(8);
  const writes = storage.put.mock.calls.length;
  const schedules = storage.setAlarm.mock.calls.length;
  await room.webSocketClose(socket.asSocket());
  const fenced = await restart();
  expect(
    (await fenced.fetch(request('socket', retryTestExpiry()))).status
  ).toBe(409);
  await vi.advanceTimersByTimeAsync(30_000);
  await fireAlarm(room);
  await fireAlarm(fenced);
  expect(platform).not.toHaveBeenCalled();
  expect(storage.transaction).toHaveBeenCalledTimes(8);
  expect(storage.put).toHaveBeenCalledTimes(writes);
  expect(storage.setAlarm).toHaveBeenCalledTimes(schedules);

  expect((await fenced.fetch(request('initialize'))).status).toBe(503);
  expect(await storage.getAlarm()).toBeNull();
  expect(
    (await fenced.fetch(request('socket', retryTestExpiry()))).status
  ).toBe(409);
  storage.transaction.mockReset();
  const initialize = new Request(request('initialize'), {
    method: 'POST',
    body: Uint8Array.from(update),
  });
  expect((await fenced.fetch(initialize)).status).toBe(204);
  expect((await persistedMeta()).flushBlocked).toBeUndefined();
  expect(await storage.get('snapshot')).toEqual(snapshot);

  const recovered = await restart();
  expect(
    (await recovered.fetch(request('socket', retryTestExpiry()))).status
  ).toBe(101);
  const rejoined = sockets[1]!;
  expect(rejoined.events()).toContainEqual({
    type: 'broadcast',
    event: 'docs-snapshot',
    payload: { update: Array.from(snapshot), cursor: 1, published: 0 },
  });
  await recovered.webSocketMessage(rejoined.asSocket(), updateFrame(1, update));
  await vi.advanceTimersByTimeAsync(1000);
  await fireAlarm(recovered);
  expect(rejoined.events()).toContainEqual({
    type: 'broadcast',
    event: 'docs-ack',
    payload: { id: 1, cursor: 2 },
  });
  expect(await persistedMeta()).toMatchObject({
    cursor: 2,
    updates: 1,
    bytes: update.length,
  });
});

it('rejects reopening a flush-blocked room without a committed snapshot', async () => {
  const { room, request, storage, persistedMeta } = await roomFixture(
    () => ({ flushBlocked: true }),
    { hasSnapshot: false }
  );

  expect((await room.fetch(request('initialize'))).status).toBe(409);
  expect((await persistedMeta()).flushBlocked).toBe(true);
  expect(storage.transaction).not.toHaveBeenCalled();
  expect(storage.put).not.toHaveBeenCalled();
});

it('clears the flush keepalive without writing or rescheduling when the room expires during backoff', async () => {
  const expiresAt = Date.now() + 1500;
  const fixture = await roomFixture(() => ({ expiresAt }));
  const { room, request, sockets, storage, update } = fixture;
  expect((await room.fetch(request('socket'))).status).toBe(101);
  await room.webSocketMessage(sockets[0]!.asSocket(), updateFrame(1, update));
  storage.transaction.mockRejectedValueOnce(new Error('Storage unavailable'));
  await fireFlush(fixture, 1000);
  expect(storage.transaction).toHaveBeenCalledOnce();
  storage.transaction.mockClear();
  storage.put.mockClear();
  storage.setAlarm.mockClear();
  storage.deleteAlarm.mockClear();

  await fireFlush(fixture, 500);

  expect(vi.getTimerCount()).toBe(0);
  expect(storage.transaction).not.toHaveBeenCalled();
  expect(storage.put).not.toHaveBeenCalled();
  expect(storage.setAlarm).not.toHaveBeenCalled();
  expect(storage.deleteAlarm).not.toHaveBeenCalled();
  expect(await storage.getAlarm()).toBeNull();
});

it('fences a late retry without transacting when the retry window has elapsed', async () => {
  const fixture = await roomFixture();
  const { room, request, sockets, storage, persistedMeta, fireAlarm, update } =
    fixture;
  await room.fetch(request('socket', retryTestExpiry()));
  await room.webSocketMessage(sockets[0]!.asSocket(), updateFrame(1, update));
  storage.transaction.mockRejectedValue(new Error('Storage unavailable'));
  await fireFlush(fixture, 1000);

  vi.setSystemTime(Date.now() + 120_001);
  await fireAlarm(room);
  expect(storage.transaction).toHaveBeenCalledOnce();
  expect((await persistedMeta()).flushBlocked).toBe(true);
  expect(await storage.getAlarm()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

it('stops the live room when persisting the flush fence fails', async () => {
  const fixture = await roomFixture();
  const { room, request, sockets, storage, persistedMeta, fireAlarm, update } =
    fixture;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await room.fetch(request('socket', retryTestExpiry()));
  const socket = sockets[0]!;
  await room.webSocketMessage(socket.asSocket(), updateFrame(1, update));
  storage.transaction.mockRejectedValue(new Error('Storage unavailable'));
  storage.put.mockRejectedValueOnce(new Error('Fence write unavailable'));
  for (const delay of [1000, ...retryDelays]) await fireFlush(fixture, delay);

  expect(warn).toHaveBeenCalledExactlyOnceWith(
    'Docs room flush fence could not be persisted',
    {
      room: docsRoomKey(await persistedMeta()),
    }
  );
  expect((await persistedMeta()).flushBlocked).toBeUndefined();
  expect(socket.close).toHaveBeenCalledExactlyOnceWith(
    1013,
    'Room storage unavailable'
  );
  expect(await storage.getAlarm()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  expect((await room.fetch(request('socket', retryTestExpiry()))).status).toBe(
    409
  );
  await room.webSocketClose(socket.asSocket());
  await fireAlarm(room);
  expect(storage.transaction).toHaveBeenCalledTimes(8);
  expect(await storage.getAlarm()).toBeNull();
});

function secondEdit() {
  const doc = new Y.Doc();
  addParagraph(doc, 'second batch');
  const update = Array.from(Y.encodeStateAsUpdate(doc));
  doc.destroy();
  return update;
}

it('commits an edit received during backoff exactly once without shortening the retry', async () => {
  const fixture = await roomFixture();
  const { room, request, sockets, storage, persistedMeta, update } = fixture;
  await room.fetch(request('socket'));
  const socket = sockets[0]!;
  const next = secondEdit();
  storage.transaction
    .mockRejectedValueOnce(new Error('Storage unavailable'))
    .mockRejectedValueOnce(new Error('Storage unavailable'));
  await room.webSocketMessage(socket.asSocket(), updateFrame(1, update));
  await fireFlush(fixture, 1000);
  await fireFlush(fixture, retryDelays[0]!);
  await room.webSocketMessage(socket.asSocket(), updateFrame(2, next));
  expect(socket.events()).toHaveLength(1);
  await fireFlush(fixture, retryDelays[1]!);

  const ack = (id: number) => ({
    type: 'broadcast',
    event: 'docs-ack',
    payload: { id, cursor: 1 },
  });
  expect(socket.events().slice(1)).toEqual([ack(1), ack(2)]);
  expect(storage.transaction).toHaveBeenCalledTimes(3);
  expect(await persistedMeta()).toMatchObject({
    cursor: 1,
    updates: 2,
    bytes: update.length + next.length,
  });
  const committed = new Y.Doc();
  try {
    Y.applyUpdate(committed, (await storage.get('snapshot')) as Uint8Array);
    expect(
      committed.getXmlFragment('prosemirror').toArray().map(String).sort()
    ).toEqual([
      '<paragraph>hello</paragraph>',
      '<paragraph>second batch</paragraph>',
    ]);
  } finally {
    committed.destroy();
  }
});

it('resets the retry delay and window when a batch commits', async () => {
  const fixture = await roomFixture(() => ({
    checkpointAt: Date.now() + 180_000,
  }));
  const { room, request, sockets, storage, update, persistedMeta } = fixture;
  await room.fetch(request('socket', retryTestExpiry()));
  const socket = sockets[0]!;

  const updates = [update, secondEdit()];
  for (const [index, batch] of updates.entries()) {
    const id = index + 1;
    await room.webSocketMessage(socket.asSocket(), updateFrame(id, batch));
    storage.transaction.mockRejectedValueOnce(new Error('Storage unavailable'));
    await fireFlush(fixture, 1000);
    await fireFlush(fixture, retryDelays[0]!);
    expect(socket.events()).toContainEqual({
      type: 'broadcast',
      event: 'docs-ack',
      payload: { id, cursor: id },
    });
    // The second batch starts beyond the first retry window.
    if (id === 1) vi.setSystemTime(Date.now() + 120_001);
  }
  expect(socket.close).not.toHaveBeenCalled();
  expect(storage.transaction).toHaveBeenCalledTimes(4);
  expect(await persistedMeta()).toMatchObject({ cursor: 2, updates: 2 });
});

it('persists checkpoint attempts before dispatch and stops at three failures across restarts', async () => {
  const {
    room,
    request,
    restart,
    sockets,
    storage,
    update,
    persistedMeta,
    fireAlarm,
  } = await roomFixture();
  const reservations: number[] = [];
  const platform = vi.fn(async () => {
    reservations.push((await persistedMeta()).retry?.attempts ?? 0);
    return new Response(null, { status: 503 });
  });
  vi.stubGlobal('fetch', platform);
  expect((await room.fetch(request('socket'))).status).toBe(101);
  await room.webSocketMessage(sockets[0]!.asSocket(), updateFrame(1, update));
  await vi.advanceTimersByTimeAsync(1000);
  await fireAlarm(room);
  expect(platform).not.toHaveBeenCalled();

  for (let attempt = 1; attempt <= 3; attempt++) {
    await vi.advanceTimersByTimeAsync(30_000);
    await fireAlarm(await restart());
    expect(platform).toHaveBeenCalledTimes(attempt);
  }
  expect(reservations).toEqual([1, 2, 3]);
  expect(await persistedMeta()).toMatchObject({
    cursor: 1,
    published: 0,
    blocked: true,
  });
  expect(await storage.getAlarm()).toBeNull();

  const fenced = await restart();
  const freshExpiry = Math.floor(Date.now() / 1000) + 45;
  expect((await fenced.fetch(request('socket', freshExpiry))).status).toBe(429);
  await vi.advanceTimersByTimeAsync(120_000);
  await fireAlarm(fenced);
  expect(platform).toHaveBeenCalledTimes(3);
  expect(await storage.getAlarm()).toBeNull();
});
