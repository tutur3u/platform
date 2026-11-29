import { Y } from '@tuturuuu/realtime/documents/server';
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

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-29T00:00:00Z'));
});

afterEach(() => {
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

it('keeps a failed flush unacknowledged and retries it before exposing the new cursor', async () => {
  const {
    room,
    request,
    sockets,
    storage,
    snapshot,
    update,
    persistedMeta,
    fireAlarm,
  } = await roomFixture();
  expect((await room.fetch(request('socket'))).status).toBe(101);
  const first = sockets[0]!;
  await room.webSocketMessage(first.asSocket(), updateFrame(1, update));
  await vi.advanceTimersByTimeAsync(1000);
  storage.transaction.mockRejectedValueOnce(new Error('Storage unavailable'));
  await expect(fireAlarm(room)).rejects.toThrow('Storage unavailable');

  expect(first.events()).toHaveLength(1);
  expect(await storage.get('snapshot')).toEqual(snapshot);
  expect(await persistedMeta()).toMatchObject({
    cursor: 0,
    updates: 0,
    bytes: 0,
  });
  expect((await room.fetch(request('socket'))).status).toBe(101);
  const second = sockets[1]!;
  expect(second.events()).toEqual([
    {
      type: 'broadcast',
      event: 'docs-snapshot',
      payload: { update: Array.from(snapshot), cursor: 0, published: 0 },
    },
  ]);

  await fireAlarm(room);
  expect(first.events()).toContainEqual({
    type: 'broadcast',
    event: 'docs-ack',
    payload: { id: 1, cursor: 1 },
  });
  expect(second.events()).toContainEqual({
    type: 'broadcast',
    event: 'docs-delta',
    payload: { update, cursor: 1 },
  });
  expect(await persistedMeta()).toMatchObject({
    cursor: 1,
    updates: 1,
    bytes: update.length,
  });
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
