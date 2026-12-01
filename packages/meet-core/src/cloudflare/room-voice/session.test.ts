import { expect, it, vi } from 'vitest';
import { type RoomVoiceTicket } from './contracts';
import { MeetRoomVoiceDurableObject } from './session';

const operations = vi.hoisted(() => ({
  room: vi.fn(async () => ({})),
  adapter: vi.fn(async () => ({})),
  connect: vi.fn(),
}));

vi.mock('./room', async (load) => ({
  ...(await load<typeof import('./room')>()),
  roomVoiceRequest: operations.room,
  roomVoiceAdapterRequest: operations.adapter,
}));
vi.mock('./provider', () => ({ connectRoomVoiceProvider: operations.connect }));

function makeObject(data = new Map<string, unknown>()) {
  const storage = {
    get: async (key: string) => structuredClone(data.get(key)),
    put: async (key: string, value: unknown) => {
      data.set(key, structuredClone(value));
    },
    delete: async (key: string) => data.delete(key),
    setAlarm: vi.fn(async () => undefined),
    deleteAlarm: vi.fn(async () => undefined),
    transaction: async (
      run: (txn: unknown) => Promise<unknown>
    ): Promise<unknown> => run(storage),
  };
  let loaded: Promise<unknown> = Promise.resolve();
  const object = new MeetRoomVoiceDurableObject(
    {
      storage,
      blockConcurrencyWhile: (run: () => Promise<unknown>) => {
        loaded = run();
      },
      waitUntil: () => undefined,
    } as unknown as ConstructorParameters<typeof MeetRoomVoiceDurableObject>[0],
    {
      MEET_ROOM_VOICE_ENABLED: 'true',
      MEET_AI_DISABLED: 'false',
      MEET_AI_PROTECTED_WORKSPACE_IDS: '42529372-c669-4833-bb32-2cab1f4ffd83',
    } as ConstructorParameters<typeof MeetRoomVoiceDurableObject>[1]
  );
  return { storage, object, data, loaded };
}

function makeTicket(): RoomVoiceTicket {
  const workspaceId = crypto.randomUUID();
  const actorId = crypto.randomUUID();
  return {
    id: crypto.randomUUID(),
    workspaceId,
    ownerId: actorId,
    meetingId: crypto.randomUUID(),
    displayName: 'Host',
    isHost: true,
    mode: 'addressed',
    expiresAt: Date.now() + 120_000,
    payer: { kind: 'host_workspace', workspaceId, actorId },
  };
}

it('cleans committed adapter state on a cold start without reopening media', async () => {
  operations.room.mockClear();
  operations.adapter.mockClear();
  operations.connect.mockClear();
  const ticket = makeTicket();
  const closeProof = 'a'.repeat(64);
  const data = new Map<string, unknown>([
    [
      'voice',
      {
        ticket,
        stopped: false,
        mediaClaims: 2,
        adapters: [
          { adapterId: 'out', closeProof },
          { adapterId: 'mic', closeProof },
        ],
        roomReleased: false,
        cleanupAttempts: 0,
      },
    ],
  ]);
  const { object, loaded } = makeObject(data);
  await loaded;
  await object.alarm();
  expect(operations.connect).not.toHaveBeenCalled();
  expect(operations.room).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    ticket,
    'end'
  );
  expect(operations.adapter.mock.calls).toEqual([
    [
      expect.anything(),
      ticket,
      { action: 'close', adapterId: 'out', voiceId: ticket.id, closeProof },
    ],
    [
      expect.anything(),
      ticket,
      { action: 'close', adapterId: 'mic', voiceId: ticket.id, closeProof },
    ],
  ]);
  expect(data.has('voice')).toBe(false);
});

it('keeps the daily start budget after a successful teardown', async () => {
  const { object, loaded } = makeObject();
  await loaded;
  for (let index = 0; index < 5; index++) {
    const ticket = makeTicket();
    const response = await object.fetch(
      new Request('https://room-voice.internal/start', {
        method: 'POST',
        body: JSON.stringify(ticket),
      })
    );
    expect(response.status).toBe(index === 4 ? 429 : 202);
    if (response.status === 202)
      await object.fetch(
        new Request('https://room-voice.internal/stop', {
          method: 'POST',
          body: JSON.stringify({ sessionId: ticket.id }),
        })
      );
  }
});
