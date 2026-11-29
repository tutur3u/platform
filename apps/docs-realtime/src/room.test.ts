import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { roomFixture, updateFrame } from './room-test-fixture';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-29T00:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('persists the final allowed upgrade and rejects the next one after reconstruction', async () => {
  const { room, request, restart, sockets, storage, persistedMeta } =
    await roomFixture(() => ({ joins: 239 }));

  expect((await room.fetch(request('socket'))).status).toBe(101);
  expect(sockets).toHaveLength(1);
  expect(await persistedMeta()).toMatchObject({ joins: 240 });

  sockets[0]!.close();
  await room.webSocketClose(sockets[0]!.asSocket());
  const restarted = await restart();

  expect((await restarted.fetch(request('socket'))).status).toBe(429);
  expect(sockets).toHaveLength(1);
  expect(storage.put).toHaveBeenCalledOnce();
  expect(storage.setAlarm).toHaveBeenCalledOnce();
  expect(storage.deleteAlarm).toHaveBeenCalledOnce();
  expect(await storage.getAlarm()).toBeNull();
});

it.each(['updates', 'bytes'] as const)(
  'counts pending %s against the persisted room budget before flushing',
  async (budget) => {
    const byteLimit = 16 * 1024 * 1024;
    const {
      room,
      request,
      restart,
      sockets,
      storage,
      update,
      persistedMeta,
      fireAlarm,
    } = await roomFixture((length) =>
      budget === 'bytes' ? { bytes: byteLimit - length } : { updates: 11_999 }
    );
    const platform = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', platform);

    expect((await room.fetch(request('socket'))).status).toBe(101);
    expect((await room.fetch(request('socket'))).status).toBe(101);
    const [allowed, rejected] = sockets;
    const writes = storage.put.mock.calls.length;
    const schedules = storage.setAlarm.mock.calls.length;
    await room.webSocketMessage(allowed!.asSocket(), updateFrame(1, update));
    expect(await storage.getAlarm()).toBe(Date.now() + 1000);
    await room.webSocketMessage(rejected!.asSocket(), updateFrame(2, update));

    expect(rejected!.close).toHaveBeenCalledExactlyOnceWith(
      1008,
      'Room capacity'
    );
    expect(rejected!.events()).toContainEqual({
      type: 'broadcast',
      event: 'docs-unavailable',
      payload: null,
    });
    expect(storage.transaction).not.toHaveBeenCalled();
    expect(storage.put).toHaveBeenCalledTimes(writes);
    expect(storage.setAlarm).toHaveBeenCalledTimes(schedules + 1);

    await vi.advanceTimersByTimeAsync(1000);
    await fireAlarm(room);

    expect(storage.transaction).toHaveBeenCalledOnce();
    expect(storage.put).toHaveBeenCalledTimes(writes + 1);
    expect(storage.put.mock.lastCall?.[0]).toEqual({
      snapshot: expect.any(Uint8Array),
      meta: expect.objectContaining({ cursor: 1 }),
    });
    const persisted = await persistedMeta();
    expect(persisted.cursor).toBe(1);
    expect(persisted.updates).toBe(budget === 'updates' ? 12_000 : 1);
    expect(persisted.bytes).toBe(
      budget === 'bytes' ? byteLimit : update.length
    );
    expect(allowed!.events()).toContainEqual({
      type: 'broadcast',
      event: 'docs-ack',
      payload: { id: 1, cursor: 1 },
    });
    const restarted = await restart();
    expect((await restarted.fetch(request('socket'))).status).toBe(101);
    const rejoined = sockets[2]!;
    await restarted.webSocketMessage(
      rejoined.asSocket(),
      updateFrame(1, update)
    );
    expect(rejoined.close).toHaveBeenCalledExactlyOnceWith(
      1008,
      'Room capacity'
    );
    expect(storage.put).toHaveBeenCalledTimes(writes + 2);
    expect(storage.transaction).toHaveBeenCalledOnce();
    expect(platform).not.toHaveBeenCalled();
  }
);

it('keeps a failed platform stop fenced locally after reconstruction', async () => {
  const {
    room,
    request,
    restart,
    sockets,
    storage,
    persistedMeta,
    fireAlarm,
    update,
    snapshot,
  } = await roomFixture(() => ({
    cursor: 1,
    checkpointAt: Date.now() + 30_000,
  }));
  const platform = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', platform);

  expect((await room.fetch(request('socket'))).status).toBe(101);
  const socket = sockets[0]!;
  await room.webSocketMessage(socket.asSocket(), updateFrame(1, update));
  expect(await storage.getAlarm()).toBe(Date.now() + 1000);

  expect((await room.fetch(request('stop'))).status).toBe(503);
  expect(await persistedMeta()).toMatchObject({
    stopped: true,
    fenced: false,
    cursor: 1,
  });
  expect(await storage.get('snapshot')).toEqual(snapshot);
  expect(socket.close).toHaveBeenCalledExactlyOnceWith(
    1008,
    'Room or ticket expired'
  );
  expect(storage.deleteAlarm).toHaveBeenCalledOnce();
  expect(await storage.getAlarm()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);

  const restarted = await restart();
  expect((await restarted.fetch(request('socket'))).status).toBe(409);
  const writes = storage.put.mock.calls.length;
  const schedules = storage.setAlarm.mock.calls.length;
  const sends = socket.send.mock.calls.length;
  await vi.advanceTimersByTimeAsync(120_000);
  await fireAlarm(restarted);
  await restarted.webSocketClose(socket.asSocket());

  expect(platform).toHaveBeenCalledOnce();
  expect(storage.put).toHaveBeenCalledTimes(writes);
  expect(storage.setAlarm).toHaveBeenCalledTimes(schedules);
  expect(storage.transaction).not.toHaveBeenCalled();
  expect(socket.send).toHaveBeenCalledTimes(sends);
  expect(await storage.getAlarm()).toBeNull();
});
