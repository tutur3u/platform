import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { connectRoomVoiceProvider } from './provider';
import type { RoomVoiceTicket } from './contracts';
import { USAGE_TAIL_MS } from './reply-usage-tail';
import { ROOM_VOICE_SILENCE_MS, type RoomVoiceTurn } from './turn';
import { MeetRoomVoiceDurableObject } from './session';

type ConnectInput = Parameters<typeof connectRoomVoiceProvider>[0];
type AdapterInput = {
  action: string;
  source?: { sessionId: string };
  adapterId?: string;
};

const operations = vi.hoisted(() => ({
  room: vi.fn(),
  adapter: vi.fn(),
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

function setup() {
  const data = new Map<string, unknown>();
  const storage = {
    get: async (key: string) => structuredClone(data.get(key)),
    put: async (key: string, value: unknown) => {
      data.set(key, structuredClone(value));
    },
    delete: async (key: string) => data.delete(key),
    setAlarm: vi.fn(async (_time: number) => undefined),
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
  const room = { muted: false };
  operations.room.mockImplementation(async (_env, _ticket, action: string) =>
    action === 'sync'
      ? {
          voice: {
            id: ticket.id,
            expiresAt: ticket.expiresAt,
            muted: room.muted,
            speaking: false,
            mode: 'addressed',
          },
          sources: [{ sessionId: 'mic-session', trackName: 'speaker-audio' }],
        }
      : {}
  );
  operations.adapter.mockImplementation(
    async (_env, _ticket, input: AdapterInput) => ({
      adapterId: input.source?.sessionId ?? 'playback',
      closeProof: 'f'.repeat(64),
      sessionId: 'playback',
    })
  );
  operations.begin.mockImplementation(async () => ({
    id: crypto.randomUUID(),
    usage: {},
    incomplete: true,
  }));
  operations.settle.mockImplementation(
    async (_env, _claims, state, close: boolean) => ({
      ...state,
      closed: close,
    })
  );
  const providers: Array<{
    input: ConnectInput;
    close: () => void;
    sendRealtimeInput: (input: unknown) => void;
  }> = [];
  operations.connect.mockImplementation(async (input: ConnectInput) => {
    const provider = { input, close: vi.fn(), sendRealtimeInput: vi.fn() };
    providers.push(provider);
    return provider;
  });
  const start = async () => {
    await loaded;
    const response = await object.fetch(
      new Request('https://room-voice.internal/start', {
        method: 'POST',
        body: JSON.stringify(ticket),
      })
    );
    expect(response.status).toBe(202);
  };
  const adapterCalls = (action: string) =>
    operations.adapter.mock.calls.flatMap((call) => {
      const input = call[2] as AdapterInput;
      return input.action === action
        ? [input.adapterId ?? input.source?.sessionId ?? 'playback']
        : [];
    });
  const roomCalls = (action: string) =>
    operations.room.mock.calls.filter(([, , name]) => name === action).length;
  const roomData = (action: string) =>
    operations.room.mock.calls.flatMap(([, , name, data]) =>
      name === action ? [data ?? {}] : []
    );
  return {
    object,
    data,
    ticket,
    room,
    providers,
    start,
    adapterCalls,
    roomCalls,
    roomData,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  for (const operation of Object.values(operations)) operation.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

it('closes the provider, microphone capture and billing while paused, then resumes', async () => {
  const voice = setup();
  await voice.start();
  await voice.object.alarm();
  expect(voice.providers).toHaveLength(1);
  expect(voice.adapterCalls('egress')).toEqual(['mic-session']);
  expect(voice.adapterCalls('ingest')).toEqual(['playback']);
  expect(operations.begin).toHaveBeenCalledOnce();

  voice.room.muted = true;
  await voice.object.alarm();
  expect(voice.providers[0]?.close).toHaveBeenCalledOnce();
  // The paused provider's connection is aborted, not merely detached.
  expect(voice.providers[0]?.input.signal?.aborted).toBe(true);
  // Only the participant microphone closes; Mira's playback stays published.
  expect(voice.adapterCalls('close')).toEqual(['mic-session']);
  expect(operations.settle.mock.calls.map((call) => call[3])).toEqual([true]);
  expect(voice.data.get('voice')).toMatchObject({
    stopped: false,
    adapters: [{ adapterId: 'playback' }],
  });
  expect(voice.data.get('voice')).not.toHaveProperty('billing');

  // A provider close that arrives after the pause does not end Mira.
  voice.providers[0]?.input.close();
  // A long pause is not idle silence: Mira is still in the room afterwards.
  for (let index = 0; index < 30; index++) {
    vi.advanceTimersByTime(2_500);
    await voice.object.alarm();
  }
  expect(voice.roomCalls('end')).toBe(0);
  expect(voice.providers).toHaveLength(1);
  expect(operations.begin).toHaveBeenCalledOnce();
  expect(voice.adapterCalls('egress')).toEqual(['mic-session']);

  voice.room.muted = false;
  await voice.object.alarm();
  expect(voice.providers).toHaveLength(2);
  expect(operations.begin).toHaveBeenCalledTimes(2);
  expect(voice.adapterCalls('egress')).toEqual(['mic-session', 'mic-session']);
  // Resume reuses the playback publication instead of publishing again.
  expect(voice.adapterCalls('ingest')).toEqual(['playback']);
  expect(voice.roomCalls('track')).toBe(1);
  expect(voice.data.get('voice')).toMatchObject({
    stopped: false,
    adapters: [{ adapterId: 'playback' }, { adapterId: 'mic-session' }],
  });

  // Idle timing restarts at resume rather than counting the paused minutes.
  vi.advanceTimersByTime(2_500);
  await voice.object.alarm();
  expect(voice.roomCalls('end')).toBe(0);
});

it('cuts an in-flight reply when the room pauses Mira mid-turn', async () => {
  const voice = setup();
  await voice.start();
  await voice.object.alarm();
  const provider = voice.providers[0];
  if (!provider) throw new Error('Voice provider did not connect');
  // The room sends refresh on pause; the lease drops before the next sync.
  await voice.object.fetch(
    new Request('https://room-voice.internal/refresh', {
      method: 'POST',
      body: JSON.stringify({ sessionId: voice.ticket.id }),
    })
  );
  voice.room.muted = true;
  await voice.object.alarm();
  expect(provider.close).toHaveBeenCalledOnce();
  expect(operations.settle.mock.calls.map((call) => call[3])).toEqual([true]);

  // Resume opens a fresh provider; the old one closing late leaves it alone.
  voice.room.muted = false;
  vi.advanceTimersByTime(2_500);
  await voice.object.alarm();
  expect(voice.providers).toHaveLength(2);
  provider.input.close();
  vi.advanceTimersByTime(2_500);
  await voice.object.alarm();
  expect(voice.providers[1]?.close).not.toHaveBeenCalled();
  expect(voice.providers[1]?.input.signal?.aborted).toBe(false);
  expect(voice.roomCalls('end')).toBe(0);
});

it('bounds reopened microphone adapters across repeated pause and resume', async () => {
  const voice = setup();
  await voice.start();
  await voice.object.alarm();
  for (let cycle = 0; cycle < 40; cycle++) {
    voice.room.muted = !voice.room.muted;
    vi.advanceTimersByTime(2_500);
    await voice.object.alarm();
  }
  // 16 durable claims: playback plus 15 microphone opens, then teardown.
  expect(voice.adapterCalls('ingest')).toHaveLength(1);
  expect(voice.adapterCalls('egress')).toHaveLength(15);
  expect(voice.roomCalls('end')).toBe(1);
  // The room is told why, so participants see the limit instead of silence.
  expect(voice.roomData('end')).toEqual([{ reason: 'reopen-limit' }]);
  expect(voice.data.has('voice')).toBe(false);
});

it('still ends Mira when the room rejects the end reason', async () => {
  const voice = setup();
  const room = operations.room.getMockImplementation();
  operations.room.mockImplementation(async (env, ticket, action, data) => {
    if (action === 'end' && data?.reason) throw new Error('live_room_400');
    return room?.(env, ticket, action, data);
  });
  await voice.start();
  await voice.object.alarm();
  for (let cycle = 0; cycle < 40; cycle++) {
    voice.room.muted = !voice.room.muted;
    vi.advanceTimersByTime(2_500);
    await voice.object.alarm();
  }
  expect(voice.roomData('end')).toEqual([{ reason: 'reopen-limit' }, {}]);
  expect(voice.data.has('voice')).toBe(false);
});

const EMPTY_USAGE = {
  inputAudioTokens: 0,
  inputImageTokens: 0,
  inputTextTokens: 0,
  inputVideoTokens: 0,
  outputAudioTokens: 0,
  outputTextTokens: 0,
  searchQueries: 0,
  thinkingTokens: 0,
};

async function midReply(seedProviderFrame = true) {
  const voice = setup();
  operations.begin.mockImplementation(async () => ({
    id: crypto.randomUUID(),
    sequence: 0,
    usage: { ...EMPTY_USAGE },
    costUsd: 0,
    incomplete: false,
  }));
  await voice.start();
  await voice.object.alarm();
  const provider = voice.providers[0];
  if (!provider) throw new Error('Voice provider did not connect');
  if (seedProviderFrame)
    provider.input.message({
      serverContent: { modelTurn: { parts: [] } },
    } as never);
  else {
    // A participant speaks, falls silent and the turn sends activityEnd;
    // the provider has not answered with any frame yet.
    const turn = (voice.object as unknown as { turn?: RoomVoiceTurn }).turn;
    turn?.push('mic-session/speaker-audio', Uint8Array.of(0, 16), Date.now());
    vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
    expect(provider.sendRealtimeInput).toHaveBeenLastCalledWith({
      activityEnd: {},
    });
  }
  voice.room.muted = true;
  return { voice, provider, paused: voice.object.alarm() };
}

it('bills the usage an in-flight reply reports before the pause closes it', async () => {
  const { provider, paused } = await midReply();
  await vi.advanceTimersByTimeAsync(USAGE_TAIL_MS / 2);
  // The provider stays open while the reply's usage is outstanding.
  expect(provider.close).not.toHaveBeenCalled();
  expect(operations.settle).not.toHaveBeenCalled();
  provider.input.message({
    serverContent: { turnComplete: true },
    usageMetadata: {
      responseTokenCount: 40,
      responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 40 }],
    },
  } as never);
  await paused;
  expect(provider.close).toHaveBeenCalledOnce();
  expect(operations.settle).toHaveBeenCalledOnce();
  const [, , billed, close] = operations.settle.mock.calls[0] ?? [];
  expect(close).toBe(true);
  expect(billed.usage.outputAudioTokens).toBe(40);
  expect(billed.incomplete).toBe(false);
});

it('marks the bill incomplete when a paused reply never reports usage', async () => {
  const { voice, provider, paused } = await midReply();
  await vi.advanceTimersByTimeAsync(USAGE_TAIL_MS - 1);
  expect(provider.close).not.toHaveBeenCalled();
  // The provider closing while it drains is part of the pause, not a failure.
  provider.input.close();
  await vi.advanceTimersByTimeAsync(1);
  await paused;
  expect(provider.close).toHaveBeenCalledOnce();
  const [, , billed] = operations.settle.mock.calls[0] ?? [];
  expect(billed.usage.outputAudioTokens).toBe(0);
  expect(billed.incomplete).toBe(true);
  expect(voice.roomCalls('end')).toBe(0);
});

it('waits for usage when a pause lands before the provider answers a turn', async () => {
  const { voice, provider, paused } = await midReply(false);
  await vi.advanceTimersByTimeAsync(USAGE_TAIL_MS - 1);
  // The awaited reply keeps the provider open for its usage frame.
  expect(provider.close).not.toHaveBeenCalled();
  expect(operations.settle).not.toHaveBeenCalled();
  provider.input.message({
    serverContent: { turnComplete: true },
    usageMetadata: {
      responseTokenCount: 12,
      responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 12 }],
    },
  } as never);
  await paused;
  expect(provider.close).toHaveBeenCalledOnce();
  const [, , billed] = operations.settle.mock.calls[0] ?? [];
  expect(billed.usage.outputAudioTokens).toBe(12);
  expect(billed.incomplete).toBe(false);
  expect(voice.roomCalls('end')).toBe(0);
});

it('marks the bill incomplete when an awaited turn never reports usage', async () => {
  const { provider, paused } = await midReply(false);
  await vi.advanceTimersByTimeAsync(USAGE_TAIL_MS);
  await paused;
  expect(provider.close).toHaveBeenCalledOnce();
  const [, , billed] = operations.settle.mock.calls[0] ?? [];
  expect(billed.incomplete).toBe(true);
});

it('keeps a usage gap on the reservation that had it after a resume', async () => {
  const { voice, paused } = await midReply();
  await vi.advanceTimersByTimeAsync(USAGE_TAIL_MS);
  await paused;

  voice.room.muted = false;
  await voice.object.alarm();
  expect(operations.begin).toHaveBeenCalledTimes(2);
  const resumed = voice.providers[1];
  if (!resumed) throw new Error('Voice provider did not reconnect');
  resumed.input.message({
    serverContent: { turnComplete: true },
    usageMetadata: {
      responseTokenCount: 8,
      responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 8 }],
    },
  } as never);
  voice.room.muted = true;
  await voice.object.alarm();

  const closes = operations.settle.mock.calls.filter((call) => call[3]);
  expect(closes.map((call) => call[2].incomplete)).toEqual([true, false]);
  expect(closes[1]?.[2].usage.outputAudioTokens).toBe(8);
});
