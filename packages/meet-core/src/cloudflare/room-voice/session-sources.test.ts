import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RoomVoiceTicket } from './contracts';
import { MeetRoomVoiceDurableObject } from './session';
import {
  RoomVoiceSourceBackoff,
  SOURCE_RETRY_MAX_MS,
  SOURCE_RETRY_MS,
} from './source-backoff';

type AdapterInput = {
  action: string;
  source?: { sessionId: string };
  adapterId?: string;
};

const operations = vi.hoisted(() => ({
  room: vi.fn(
    async (
      _env: unknown,
      _ticket: RoomVoiceTicket,
      _action: string,
      _data?: unknown
    ): Promise<unknown> => ({})
  ),
  adapter: vi.fn(
    async (
      _env: unknown,
      _ticket: RoomVoiceTicket,
      _input: AdapterInput
    ): Promise<unknown> => ({})
  ),
  connect: vi.fn(),
  begin: vi.fn(),
  settle: vi.fn(),
}));

vi.mock('./room', async (load) => ({
  ...(await load<typeof import('./room')>()),
  roomVoiceRequest: operations.room,
  roomVoiceAdapterRequest: operations.adapter,
}));
vi.mock('./provider', () => ({ connectRoomVoiceProvider: operations.connect }));
vi.mock('../live/private-grant', () => ({
  liveWorkspaceRefusal: async () => null,
}));
vi.mock('./payer', () => ({ requireRoomVoicePayer: async () => undefined }));
vi.mock('../live/billing', () => ({
  beginLiveBilling: operations.begin,
  settleLiveBilling: operations.settle,
}));

const START = 1_700_000_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  for (const mock of Object.values(operations)) mock.mockReset();
  operations.begin.mockResolvedValue({ usage: {}, incomplete: false });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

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
    expiresAt: START + 240_000,
    payer: { kind: 'host_workspace', workspaceId, actorId },
  };
}

async function startRoom(sources: { sessionId: string; trackName: string }[]) {
  const ticket = makeTicket();
  const sync = {
    voice: {
      id: ticket.id,
      expiresAt: ticket.expiresAt,
      muted: false,
      speaking: false,
      mode: 'addressed',
    },
    sources,
  };
  operations.room.mockImplementation(async (_env, _ticket, action) =>
    action === 'sync' ? sync : {}
  );
  const close = vi.fn();
  operations.connect.mockResolvedValue({ close, sendRealtimeInput: vi.fn() });
  const data = new Map<string, unknown>();
  const storage = {
    get: async (key: string) => structuredClone(data.get(key)),
    put: async (key: string, value: unknown) => {
      data.set(key, structuredClone(value));
    },
    delete: async (key: string) => data.delete(key),
    setAlarm: vi.fn(async () => undefined),
    deleteAlarm: vi.fn(async () => undefined),
    transaction: async (run: (txn: unknown) => Promise<unknown>) =>
      run(storage),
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
      GOOGLE_GENERATIVE_AI_API_KEY: 'synthetic-provider-key',
      MEET_ROOM_VOICE_ENABLED: 'true',
      MEET_UX_V2: 'false',
      MEET_AI_DISABLED: 'false',
      MEET_AI_PROTECTED_WORKSPACE_IDS: '42529372-c669-4833-bb32-2cab1f4ffd83',
    } as ConstructorParameters<typeof MeetRoomVoiceDurableObject>[1]
  );
  await loaded;
  const started = await object.fetch(
    new Request('https://room-voice.internal/start', {
      method: 'POST',
      body: JSON.stringify(ticket),
    })
  );
  expect(started.status).toBe(202);
  return { object, data, sync, close };
}

/** The media service refuses every egress for `refused`, opens the rest. */
function refuseTrack(refused: string, error = 'live_room_502') {
  operations.adapter.mockImplementation(async (_env, _ticket, input) => {
    if (input.action === 'egress' && input.source?.sessionId === refused)
      throw new Error(error);
    return {
      adapterId: input.source?.sessionId ?? 'playback',
      closeProof: 'f'.repeat(64),
      sessionId: 'playback',
    };
  });
}

const egressFor = (sessionId: string) =>
  operations.adapter.mock.calls.filter(
    ([, , input]) =>
      input.action === 'egress' && input.source?.sessionId === sessionId
  ).length;

const roomEnds = () =>
  operations.room.mock.calls.filter(([, , action]) => action === 'end');

it.each(['live_room_502', 'live_room_409'])(
  'keeps Mira for the room when %s refuses one person’s track',
  async (error) => {
    refuseTrack('host', error);
    const { object, data, close } = await startRoom([
      { sessionId: 'guest', trackName: 'mic-audio' },
      { sessionId: 'host', trackName: 'mic-audio' },
    ]);
    await object.alarm();
    expect(close).not.toHaveBeenCalled();
    expect(roomEnds()).toEqual([]);
    expect(data.get('voice')).toMatchObject({
      stopped: false,
      adapters: [{ adapterId: 'playback' }, { adapterId: 'guest' }],
    });
    // The room is told only the healthy source is heard.
    expect(
      operations.room.mock.calls.filter(
        ([, , action]) => action === 'source-slots'
      )
    ).toEqual([
      [
        expect.anything(),
        expect.anything(),
        'source-slots',
        {
          slots: [{ sessionId: 'guest', trackName: 'mic-audio' }],
          atCapacity: false,
        },
      ],
    ]);
  }
);

it('keeps the healthy source while the refused one waits, then retries it', async () => {
  refuseTrack('host');
  const { object, data, close } = await startRoom([
    { sessionId: 'guest', trackName: 'mic-audio' },
    { sessionId: 'host', trackName: 'mic-audio' },
  ]);
  await object.alarm();
  vi.setSystemTime(START + SOURCE_RETRY_MS - 1);
  await object.alarm();
  expect(egressFor('host')).toBe(1);
  expect(egressFor('guest')).toBe(1);
  vi.setSystemTime(START + SOURCE_RETRY_MS);
  await object.alarm();
  expect(egressFor('host')).toBe(2);
  expect(close).not.toHaveBeenCalled();
  // Every attempt, refused or not, spends one bounded adapter claim.
  expect(data.get('voice')).toMatchObject({ stopped: false, mediaClaims: 4 });
});

it('never reopens a refused source the room withdrew while it waited', async () => {
  refuseTrack('host');
  const { object, sync } = await startRoom([
    { sessionId: 'guest', trackName: 'mic-audio' },
    { sessionId: 'host', trackName: 'mic-audio' },
  ]);
  await object.alarm();
  sync.sources = sync.sources.filter(({ sessionId }) => sessionId !== 'host');
  vi.setSystemTime(START + SOURCE_RETRY_MAX_MS);
  await object.alarm();
  vi.setSystemTime(START + 2 * SOURCE_RETRY_MAX_MS);
  await object.alarm();
  expect(egressFor('host')).toBe(1);
});

it('still ends the session when Mira’s own playback cannot open', async () => {
  operations.adapter.mockImplementation(async (_env, _ticket, input) => {
    if (input.action === 'ingest') throw new Error('live_room_502');
    return { adapterId: 'mic', closeProof: 'f'.repeat(64) };
  });
  const { object, data } = await startRoom([
    { sessionId: 'guest', trackName: 'mic-audio' },
  ]);
  await object.alarm();
  expect(data.get('voice')).toMatchObject({
    stopped: true,
    endReason: 'connect',
  });
  expect(roomEnds()).toEqual([
    [expect.anything(), expect.anything(), 'end', { reason: 'connect' }],
  ]);
});

it('doubles the wait for repeated refusals up to a cap and forgets withdrawn sources', () => {
  const backoff = new RoomVoiceSourceBackoff();
  const error = new Error('live_room_502');
  backoff.refuse('a', error, 0);
  expect(backoff.isParked('a', SOURCE_RETRY_MS - 1)).toBe(true);
  expect(backoff.isParked('a', SOURCE_RETRY_MS)).toBe(false);
  backoff.refuse('a', error, 0);
  expect(backoff.isParked('a', 2 * SOURCE_RETRY_MS - 1)).toBe(true);
  for (let index = 0; index < 10; index++) backoff.refuse('a', error, 0);
  expect(backoff.isParked('a', SOURCE_RETRY_MAX_MS)).toBe(false);
  backoff.forget([]);
  backoff.refuse('a', error, 0);
  expect(backoff.isParked('a', SOURCE_RETRY_MS)).toBe(false);
});
