import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RoomVoiceTicket } from './contracts';
import { MeetRoomVoiceDurableObject } from './session';
import { CHECK_MS, IDLE_MS, LEASE_MS } from './session-types';
import { encodeSfuPcm } from './sfu-pcm';
import { ROOM_VOICE_SILENCE_MS } from './turn';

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
      _input: { action: string; source?: { sessionId: string } }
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
const MAX_ALARMS = 40;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  for (const mock of Object.values(operations)) mock.mockReset();
  operations.begin.mockResolvedValue({ usage: {}, incomplete: false });
  operations.connect.mockResolvedValue({
    close: vi.fn(),
    sendRealtimeInput: vi.fn(),
  });
  operations.adapter.mockImplementation(async (_env, _ticket, input) => ({
    adapterId: input.source?.sessionId ?? 'playback',
    closeProof: 'f'.repeat(64),
    sessionId: 'playback',
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function startRoom(sources: { sessionId: string; trackName: string }[]) {
  const workspaceId = crypto.randomUUID();
  const actorId = crypto.randomUUID();
  const ticket: RoomVoiceTicket = {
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
  return { object, data, storage, ticket };
}

const actions = () => operations.room.mock.calls.map(([, , action]) => action);

/** Runs the alarm loop on its own cadence until the session ends. */
async function runUntilEnded(object: MeetRoomVoiceDurableObject) {
  let alarms = 0;
  while (!actions().includes('end') && alarms < MAX_ALARMS) {
    await object.alarm();
    alarms += 1;
    if (!actions().includes('end')) vi.advanceTimersByTime(CHECK_MS);
  }
  return alarms;
}

it('ends as connect when a granted microphone never delivers audio', async () => {
  const { object } = await startRoom([
    { sessionId: 'host', trackName: 'mic-audio' },
  ]);
  const alarms = await runUntilEnded(object);
  const ends = operations.room.mock.calls.filter(([, , a]) => a === 'end');
  expect(ends).toEqual([
    [expect.anything(), expect.anything(), 'end', { reason: 'connect' }],
  ]);
  // The loop ends at the same idle deadline as before: one sync per check,
  // one microphone and one playback adapter, and nothing after the end.
  const checks = Math.ceil(IDLE_MS / CHECK_MS) + 1;
  expect(alarms).toBe(checks);
  expect(actions().filter((a) => a === 'sync')).toHaveLength(checks - 1);
  expect(actions().indexOf('end')).toBe(actions().length - 1);
  expect(
    operations.adapter.mock.calls.map(([, , input]) => input.action)
  ).toEqual(['ingest', 'egress', 'close', 'close']);
  expect(operations.connect).toHaveBeenCalledTimes(1);
  // A later alarm does no further room or adapter work.
  const before = [
    operations.room.mock.calls.length,
    operations.adapter.mock.calls.length,
  ];
  vi.advanceTimersByTime(CHECK_MS);
  await object.alarm();
  expect([
    operations.room.mock.calls.length,
    operations.adapter.mock.calls.length,
  ]).toEqual(before);
  expect(warn).toHaveBeenCalledWith('Meet room voice heard', {
    reason: 'connect',
    frames: 0,
    speech: 0,
    unused: 0,
    playbackMissed: 0,
  });
});

it('still ends as idle when nobody granted Mira a microphone', async () => {
  const { object } = await startRoom([]);
  const alarms = await runUntilEnded(object);
  expect(operations.room.mock.calls.filter(([, , a]) => a === 'end')).toEqual([
    [expect.anything(), expect.anything(), 'end', { reason: 'idle' }],
  ]);
  expect(alarms).toBe(Math.ceil(IDLE_MS / CHECK_MS) + 1);
  expect(operations.adapter).not.toHaveBeenCalled();
});

/** One 20 ms stereo SFU frame at a constant level. */
function sfuFrame(level: number) {
  const pcm = new Uint8Array(3840);
  const view = new DataView(pcm.buffer);
  for (let offset = 0; offset < pcm.length; offset += 2)
    view.setInt16(offset, level, true);
  const packet = encodeSfuPcm(pcm);
  return packet.buffer.slice(
    packet.byteOffset,
    packet.byteOffset + packet.byteLength
  );
}

/**
 * Opens the media socket the SFU would open for `nonce`. The Workers socket
 * pair and 101 response do not exist in Node, so both are stood in for the
 * duration of the upgrade; the listener the object registers is returned.
 */
async function openMediaSocket(
  object: MeetRoomVoiceDurableObject,
  voiceId: string,
  nonce: string
) {
  const listeners = new Map<string, (event: { data: unknown }) => void>();
  const server = {
    binaryType: '',
    readyState: 1,
    accept: vi.fn(),
    close: vi.fn(),
    send: vi.fn(),
    addEventListener: (type: string, listener: () => void) =>
      listeners.set(type, listener),
  };
  vi.stubGlobal(
    'WebSocketPair',
    class {
      0 = {};
      1 = server;
    }
  );
  const RealResponse = Response;
  vi.stubGlobal(
    'Response',
    class {
      status: number;
      constructor(_body: unknown, init?: { status?: number }) {
        this.status = init?.status ?? 200;
      }
    }
  );
  try {
    const opened = await object.fetch(
      new Request(`https://room-voice.internal/media/${voiceId}/${nonce}`, {
        headers: { Upgrade: 'websocket' },
      })
    );
    expect(opened.status).toBe(101);
  } finally {
    vi.stubGlobal('Response', RealResponse);
  }
  const message = listeners.get('message');
  if (!message) throw new Error('No media listener');
  return (data: ArrayBuffer) => message({ data });
}

it('ends as connect when speech reached Mira while she could not use it', async () => {
  const { object, ticket } = await startRoom([
    { sessionId: 'host', trackName: 'mic-audio' },
  ]);
  await object.alarm();
  const egress = operations.adapter.mock.calls.find(
    ([, , input]) => input.action === 'egress'
  )?.[2] as { nonce: string } | undefined;
  if (!egress) throw new Error('No microphone adapter');
  const deliver = await openMediaSocket(object, ticket.id, egress.nonce);
  // The media lease lapses before the next check renews it.
  vi.advanceTimersByTime(LEASE_MS + 1);
  for (let frame = 0; frame < 50; frame++) {
    deliver(sfuFrame(3000));
    vi.advanceTimersByTime(20);
  }
  // Silence keeps arriving afterwards, so the connection itself works.
  let alarms = 1;
  while (!actions().includes('end') && alarms < MAX_ALARMS) {
    vi.advanceTimersByTime(CHECK_MS);
    deliver(sfuFrame(0));
    await object.alarm();
    alarms += 1;
  }
  expect(operations.room.mock.calls.filter(([, , a]) => a === 'end')).toEqual([
    [expect.anything(), expect.anything(), 'end', { reason: 'connect' }],
  ]);
  expect(warn).toHaveBeenCalledWith(
    'Meet room voice heard',
    expect.objectContaining({ reason: 'connect', speech: 50, unused: 50 })
  );
});

it('counts a reply Mira could not play when her playback socket never opened', async () => {
  const { object, ticket } = await startRoom([
    { sessionId: 'host', trackName: 'mic-audio' },
  ]);
  await object.alarm();
  const egress = operations.adapter.mock.calls.find(
    ([, , input]) => input.action === 'egress'
  )?.[2] as { nonce: string } | undefined;
  if (!egress) throw new Error('No microphone adapter');
  const deliver = await openMediaSocket(object, ticket.id, egress.nonce);
  for (let frame = 0; frame < 25; frame++) {
    deliver(sfuFrame(3000));
    vi.advanceTimersByTime(20);
  }
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  const provider = operations.connect.mock.calls[0]?.[0] as
    | { message: (message: unknown) => void }
    | undefined;
  if (!provider) throw new Error('No provider connection');
  provider.message({
    serverContent: {
      inputTranscription: { text: 'Mira, can you hear me?' },
      outputTranscription: { text: 'Yes' },
      modelTurn: {
        parts: [
          { inlineData: { data: 'AhA=', mimeType: 'audio/pcm;rate=24000' } },
        ],
      },
      turnComplete: true,
    },
  });
  vi.advanceTimersByTime(1_000);
  await runUntilEnded(object);
  expect(warn).toHaveBeenCalledWith(
    'Meet room voice heard',
    expect.objectContaining({ speech: 25, unused: 0, playbackMissed: 1 })
  );
});
