import { expect, it, vi } from 'vitest';
import {
  MIRA_ACCOUNT_CONFIRMATION_KEY,
  MIRA_ACCOUNT_CONFIRMATION_VERSION,
} from '../../features/live-assistant/account-confirmation';
import type { connectRoomVoiceProvider } from './provider';
import { type RoomVoiceTicket } from './contracts';
import { speechFrame, withMediaSockets } from './media-socket-fixtures';
import { MeetRoomVoiceDurableObject } from './session';

const operations = vi.hoisted(() => ({
  room: vi.fn(
    async (
      _env: unknown,
      _ticket: RoomVoiceTicket,
      _action: string
    ): Promise<unknown> => ({})
  ),
  adapter: vi.fn(
    async (
      _env: unknown,
      _ticket: RoomVoiceTicket,
      _input: {
        action: string;
        nonce?: string;
        source?: { sessionId: string };
        adapterId?: string;
      }
    ): Promise<unknown> => ({})
  ),
  connect: vi.fn(),
  begin: vi.fn(),
  settle: vi.fn(),
  authUser: vi.fn(),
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
vi.mock('../live/storage', async (load) => ({
  ...(await load<typeof import('../live/storage')>()),
  liveAuthUser: operations.authUser,
}));
vi.mock('./payer', () => ({ requireRoomVoicePayer: async () => undefined }));
vi.mock('../live/billing', () => ({
  beginLiveBilling: operations.begin,
  settleLiveBilling: operations.settle,
}));

function makeObject(
  data = new Map<string, unknown>(),
  requireConfirmation = false
) {
  const storage = {
    get: async (key: string) => structuredClone(data.get(key)),
    put: async (key: string, value: unknown) => {
      data.set(key, structuredClone(value));
    },
    delete: async (key: string) => data.delete(key),
    setAlarm: vi.fn(async (_scheduledTime: number) => undefined),
    deleteAlarm: vi.fn(async () => undefined),
    transaction: async (
      run: (txn: unknown) => Promise<unknown>
    ): Promise<unknown> => run(storage),
  };
  let loaded: Promise<unknown> = Promise.resolve();
  const background: Promise<unknown>[] = [];
  const object = new MeetRoomVoiceDurableObject(
    {
      storage,
      blockConcurrencyWhile: (run: () => Promise<unknown>) => {
        loaded = run();
      },
      waitUntil: (promise: Promise<unknown>) => {
        background.push(promise);
      },
    } as unknown as ConstructorParameters<typeof MeetRoomVoiceDurableObject>[0],
    {
      GOOGLE_GENERATIVE_AI_API_KEY: 'synthetic-provider-key',
      MEET_ROOM_VOICE_ENABLED: 'true',
      MEET_UX_V2: requireConfirmation ? 'true' : 'false',
      MEET_AI_DISABLED: 'false',
      MEET_AI_PROTECTED_WORKSPACE_IDS: '42529372-c669-4833-bb32-2cab1f4ffd83',
    } as ConstructorParameters<typeof MeetRoomVoiceDurableObject>[1]
  );
  const flush = async () => {
    while (background.length) await Promise.all(background.splice(0));
  };
  return { storage, object, data, loaded, flush };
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
    if (index === 4) {
      const nextMidnight =
        (Math.floor(Date.now() / 86_400_000) + 1) * 86_400_000;
      await expect(response.json()).resolves.toMatchObject({
        code: 'MIRA_ROOM_VOICE_DAILY_LIMIT',
        resetAt: new Date(nextMidnight).toISOString(),
      });
    }
    if (response.status === 202)
      await object.fetch(
        new Request('https://room-voice.internal/stop', {
          method: 'POST',
          body: JSON.stringify({ sessionId: ticket.id }),
        })
      );
  }
});

it('stops the provider and tears down media when a credit reservation runs out', async () => {
  const ticket = makeTicket();
  operations.room.mockImplementationOnce(async () => ({
    voice: {
      id: ticket.id,
      expiresAt: ticket.expiresAt,
      muted: false,
      speaking: false,
      mode: 'addressed',
    },
    sources: [{ sessionId: 'mic-session', trackName: 'speaker-audio' }],
  }));
  operations.room.mockImplementationOnce(async () => ({}));
  operations.room.mockImplementationOnce(async () => ({
    voice: {
      id: ticket.id,
      expiresAt: ticket.expiresAt,
      muted: false,
      speaking: false,
      mode: 'addressed',
    },
    sources: [{ sessionId: 'mic-session', trackName: 'speaker-audio' }],
  }));
  operations.adapter.mockResolvedValue({
    adapterId: 'media-id',
    closeProof: 'f'.repeat(64),
    sessionId: 'media-session',
  });
  operations.begin.mockResolvedValue({ usage: {}, incomplete: true });
  operations.settle.mockImplementation(
    async (_env, _claims, state, close: boolean) => ({
      ...state,
      exhausted: true,
      closed: close,
    })
  );
  const close = vi.fn();
  const callbacks: Array<
    Parameters<typeof connectRoomVoiceProvider>[0]['message']
  > = [];
  operations.connect.mockImplementationOnce(
    async ({ message }: Parameters<typeof connectRoomVoiceProvider>[0]) => {
      callbacks.push(message);
      return { close, sendRealtimeInput: vi.fn() };
    }
  );

  const { object, loaded, data } = makeObject();
  await loaded;
  expect(
    (
      await object.fetch(
        new Request('https://room-voice.internal/start', {
          method: 'POST',
          body: JSON.stringify(ticket),
        })
      )
    ).status
  ).toBe(202);
  await object.alarm();
  const handler = callbacks[0];
  if (!handler) throw new Error('Voice provider did not connect');
  handler({
    text: undefined,
    data: undefined,
    usageMetadata: { promptTokenCount: 1, responseTokenCount: 1 },
  });
  await object.alarm();
  expect(operations.settle.mock.calls.map((args) => args[3])).toEqual([
    false,
    true,
  ]);
  expect(close).toHaveBeenCalledOnce();
  expect(data.has('voice')).toBe(false);
  expect(operations.room).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    'end',
    { reason: 'budget' }
  );
});

it('tells the room why Mira left when the provider cannot connect', async () => {
  const ticket = makeTicket();
  const sync = {
    voice: {
      id: ticket.id,
      expiresAt: ticket.expiresAt,
      muted: false,
      speaking: false,
      mode: 'addressed',
    },
    sources: [{ sessionId: 'mic-session', trackName: 'speaker-audio' }],
  };
  operations.room.mockImplementation(async (_env, _ticket, action) =>
    action === 'sync' ? sync : {}
  );
  operations.adapter.mockResolvedValue({
    adapterId: 'media-id',
    closeProof: 'f'.repeat(64),
    sessionId: 'media-session',
  });
  operations.begin.mockResolvedValue({ usage: {}, incomplete: false });
  operations.settle.mockImplementation(async (_env, _claims, state) => ({
    ...state,
    closed: true,
  }));
  operations.connect.mockRejectedValueOnce(
    new Error('Room voice provider unavailable for someone@example.com')
  );
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { object, loaded } = makeObject();
  await loaded;
  await object.fetch(
    new Request('https://room-voice.internal/start', {
      method: 'POST',
      body: JSON.stringify(ticket),
    })
  );
  await object.alarm();
  expect(operations.room).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    'end',
    { reason: 'provider' }
  );
  expect(logged).toHaveBeenCalledWith('Meet room voice check failed', {
    reason: 'provider',
    errorClass: 'Error',
  });
  expect(JSON.stringify(logged.mock.calls)).not.toContain('example.com');
  logged.mockRestore();
});

it('computes the media lease after async connect so immediate audio is not dropped', async () => {
  vi.useFakeTimers();
  try {
    const startTime = 1_700_000_000_000;
    vi.setSystemTime(startTime);
    operations.room.mockClear();
    operations.adapter.mockClear();
    operations.connect.mockClear();
    operations.begin.mockClear();
    const ticket = makeTicket();
    operations.room.mockImplementation(async (_env, _t, action) =>
      action === 'sync'
        ? {
            voice: {
              id: ticket.id,
              expiresAt: ticket.expiresAt,
              muted: false,
              speaking: false,
              mode: 'addressed',
            },
            sources: [{ sessionId: 'mic-session', trackName: 'speaker-audio' }],
          }
        : {}
    );
    operations.adapter.mockResolvedValue({
      adapterId: 'media-id',
      closeProof: 'f'.repeat(64),
      sessionId: 'media-session',
    });
    operations.begin.mockResolvedValue({ usage: {}, incomplete: true });
    const sendRealtimeInput = vi.fn();
    operations.connect.mockImplementationOnce(async () => {
      // Simulate 5.5s across billing + adapter + provider setup.
      vi.advanceTimersByTime(5_500);
      return { close: vi.fn(), sendRealtimeInput };
    });
    const { object, loaded, storage } = makeObject();
    await loaded;
    await object.fetch(
      new Request('https://room-voice.internal/start', {
        method: 'POST',
        body: JSON.stringify(ticket),
      })
    );
    await object.alarm();
    const nextAlarm = storage.setAlarm.mock.calls.at(-1)?.[0];
    expect(nextAlarm).toBeGreaterThan(Date.now());
  } finally {
    vi.useRealTimers();
  }
});

function syncFor(ticket: RoomVoiceTicket, sources: unknown[] = []) {
  return {
    voice: {
      id: ticket.id,
      expiresAt: ticket.expiresAt,
      muted: false,
      speaking: false,
      mode: 'addressed',
    },
    sources,
  };
}

function command(
  object: MeetRoomVoiceDurableObject,
  action: string,
  body: unknown
) {
  return object.fetch(
    new Request(`https://room-voice.internal/${action}`, {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );
}

it('does not renew from a sync that began before a refresh', async () => {
  const ticket = makeTicket();
  let resolveSync!: (value: ReturnType<typeof syncFor>) => void;
  const pendingSync = new Promise<ReturnType<typeof syncFor>>((resolve) => {
    resolveSync = resolve;
  });
  let markSyncStarted!: () => void;
  const syncStarted = new Promise<void>((resolve) => {
    markSyncStarted = resolve;
  });
  operations.room.mockImplementationOnce(async () => {
    markSyncStarted();
    return pendingSync;
  });
  const { object, loaded, storage } = makeObject();
  await loaded;
  expect((await command(object, 'start', ticket)).status).toBe(202);
  const alarm = object.alarm();
  await syncStarted;
  await command(object, 'refresh', { sessionId: ticket.id });
  const refreshAlarm = storage.setAlarm.mock.calls.at(-1)?.[0];
  resolveSync(syncFor(ticket, []));
  await alarm;
  expect(storage.setAlarm.mock.calls.at(-1)?.[0]).toBe(refreshAlarm);
});

it('rechecks a live microphone account after its confirmation is withdrawn', async () => {
  operations.adapter.mockClear();
  const ticket = makeTicket();
  const accountId = crypto.randomUUID();
  const sync = syncFor(ticket, [
    { sessionId: 'mic-session', trackName: 'mic-audio', accountId },
  ]);
  operations.room.mockImplementation(async (_env, _ticket, action) =>
    action === 'sync' ? sync : {}
  );
  operations.adapter.mockImplementation(async (_env, _ticket, input) => ({
    adapterId: input.source?.sessionId ?? 'playback',
    closeProof: 'f'.repeat(64),
    sessionId: 'media-session',
  }));
  operations.authUser.mockResolvedValueOnce({
    id: accountId,
    app_metadata: {
      [MIRA_ACCOUNT_CONFIRMATION_KEY]: MIRA_ACCOUNT_CONFIRMATION_VERSION,
    },
  });
  operations.authUser.mockResolvedValueOnce({
    id: accountId,
    app_metadata: {},
  });
  const close = vi.fn();
  operations.connect.mockResolvedValueOnce({
    close,
    sendRealtimeInput: vi.fn(),
  });
  const { object, loaded } = makeObject(undefined, true);
  await loaded;
  expect((await command(object, 'start', ticket)).status).toBe(202);
  await object.alarm();
  expect(close).not.toHaveBeenCalled();
  await object.alarm();
  expect(operations.authUser.mock.calls.map(([, id]) => id)).toEqual([
    accountId,
    accountId,
  ]);
  expect(close).not.toHaveBeenCalled();
  expect(operations.adapter).toHaveBeenLastCalledWith(
    expect.anything(),
    ticket,
    expect.objectContaining({ action: 'close', adapterId: 'mic-session' })
  );
});

it('closes only the dropped mic adapter and keeps the same voice start', async () => {
  operations.adapter.mockClear();
  const ticket = makeTicket();
  const sync = syncFor(ticket, [
    { sessionId: 'one', trackName: 'mic-audio' },
    { sessionId: 'two', trackName: 'mic-audio' },
  ]);
  operations.room.mockImplementation(async (_env, _ticket, action) =>
    action === 'sync' ? sync : {}
  );
  operations.adapter.mockImplementation(async (_env, _ticket, input) => ({
    adapterId: input.source?.sessionId ?? 'playback',
    closeProof: 'f'.repeat(64),
    sessionId: 'playback',
  }));
  const close = vi.fn();
  operations.connect.mockResolvedValueOnce({
    close,
    sendRealtimeInput: vi.fn(),
  });
  const { object, data, loaded } = makeObject();
  await loaded;
  expect((await command(object, 'start', ticket)).status).toBe(202);
  await object.alarm();
  sync.sources.shift();
  await object.alarm();
  expect(close).not.toHaveBeenCalled();
  expect(
    operations.adapter.mock.calls.flatMap(([, , input]) =>
      input.action === 'close' ? [input.adapterId] : []
    )
  ).toEqual(['one']);
  expect(data.get('starts')).toMatchObject({ count: 1 });
  expect(data.get('voice')).toMatchObject({
    stopped: false,
    adapters: [{ adapterId: 'playback' }, { adapterId: 'two' }],
  });
});

it('bounds fresh account checks even when participant refreshes replace the alarm', async () => {
  operations.authUser.mockClear();
  const ticket = makeTicket();
  const accountId = crypto.randomUUID();
  const sync = syncFor(ticket, [
    { sessionId: 'mic-session', trackName: 'mic-audio', accountId },
  ]);
  operations.room.mockImplementation(async (_env, _ticket, action) =>
    action === 'sync' ? sync : {}
  );
  operations.authUser.mockResolvedValue({
    id: accountId,
    app_metadata: {
      [MIRA_ACCOUNT_CONFIRMATION_KEY]: MIRA_ACCOUNT_CONFIRMATION_VERSION,
    },
  });
  operations.adapter.mockResolvedValue({
    adapterId: 'media-id',
    closeProof: 'f'.repeat(64),
    sessionId: 'media-session',
  });
  const close = vi.fn();
  operations.connect.mockResolvedValueOnce({
    close,
    sendRealtimeInput: vi.fn(),
  });
  const { object, loaded, data } = makeObject(undefined, true);
  await loaded;
  expect((await command(object, 'start', ticket)).status).toBe(202);
  for (let index = 0; index < 122; index++) {
    await command(object, 'refresh', { sessionId: ticket.id });
    await object.alarm();
  }
  expect(operations.authUser).toHaveBeenCalledTimes(121);
  expect(close).toHaveBeenCalledOnce();
  expect(data.has('voice')).toBe(false);
});

it('connects the provider in the meeting language from the invite ticket', async () => {
  operations.room.mockReset();
  operations.adapter.mockReset();
  operations.connect.mockReset();
  const ticket: RoomVoiceTicket = { ...makeTicket(), language: 'vi-VN' };
  const sync = async () => ({
    voice: {
      id: ticket.id,
      expiresAt: ticket.expiresAt,
      muted: false,
      speaking: false,
      mode: 'addressed',
    },
    sources: [{ sessionId: 'mic-session', trackName: 'speaker-audio' }],
  });
  operations.room.mockImplementation(async (_env, _ticket, action) =>
    action === 'sync' ? sync() : {}
  );
  operations.adapter.mockResolvedValue({
    adapterId: 'media-id',
    closeProof: 'f'.repeat(64),
    sessionId: 'media-session',
  });
  operations.begin.mockResolvedValue({ usage: {}, incomplete: true });
  operations.settle.mockImplementation(async (_env, _claims, state) => state);
  operations.connect.mockResolvedValue({
    close: vi.fn(),
    sendRealtimeInput: vi.fn(),
  });
  const { object, loaded } = makeObject();
  await loaded;
  const started = await object.fetch(
    new Request('https://room-voice.internal/start', {
      method: 'POST',
      body: JSON.stringify(ticket),
    })
  );
  expect(started.status).toBe(202);
  await object.alarm();
  expect(operations.connect).toHaveBeenCalledWith(
    expect.objectContaining({ language: 'vi-VN' })
  );
});

it('closes only the dropped mic adapter on WebSocket close and aborts on playback error', async () => {
  await withMediaSockets(async (nextSocket, lastUpgrade) => {
    const openRoom = async () => {
      operations.room.mockReset();
      operations.adapter.mockReset();
      operations.connect.mockReset();
      operations.begin.mockReset();
      operations.settle.mockReset();
      operations.begin.mockResolvedValue({ usage: {}, incomplete: false });
      operations.settle.mockImplementation(async (_e, _c, state) => ({
        ...state,
        closed: true,
      }));
      const ticket = makeTicket();
      const nonces = new Map<string, string>();
      const sync = syncFor(ticket, [
        { sessionId: 'one', trackName: 'mic-audio' },
        { sessionId: 'two', trackName: 'mic-audio' },
      ]);
      operations.room.mockImplementation(async (_e, _t, a) =>
        a === 'sync' ? sync : {}
      );
      operations.adapter.mockImplementation(async (_e, _t, input) => {
        const key = input.source?.sessionId ?? 'playback';
        if (input.nonce) nonces.set(key, input.nonce);
        return { adapterId: key, closeProof: 'f'.repeat(64), sessionId: key };
      });
      const close = vi.fn();
      const send = vi.fn();
      let reply: ((message: unknown) => void) | undefined;
      operations.connect.mockImplementationOnce(
        async ({ message }: Parameters<typeof connectRoomVoiceProvider>[0]) => {
          reply = message as (message: unknown) => void;
          return { close, sendRealtimeInput: send };
        }
      );
      const ctx = makeObject();
      await ctx.loaded;
      expect((await command(ctx.object, 'start', ticket)).status).toBe(202);
      await ctx.object.alarm();
      const upgrade = async (key: string) => {
        const s = nextSocket();
        await ctx.object.fetch(
          new Request(
            `https://room-voice.internal/media/${ticket.id}/${nonces.get(key)}`,
            { headers: { Upgrade: 'websocket' } }
          )
        );
        expect(lastUpgrade()?.status).toBe(101);
        expect(lastUpgrade()?.webSocket).toBe(s.client);
        return s;
      };
      const say = (serverContent: object) => reply?.({ serverContent });
      return { ...ctx, ticket, close, send, upgrade, say };
    };

    const mic = await openRoom();
    await mic.upgrade('playback');
    const one = await mic.upgrade('one');
    const two = await mic.upgrade('two');
    const activity = (kind: 'activityStart' | 'activityEnd') =>
      mic.send.mock.calls.filter(([input]) => kind in input).length;
    // One microphone is mid-question when its socket drops.
    one.emit('message', { data: speechFrame() });
    expect(activity('activityStart')).toBe(1);
    expect(activity('activityEnd')).toBe(0);
    // Close and error both arrive before cleanup runs.
    one.emit('close');
    one.emit('error');
    expect(one.close).toHaveBeenCalledOnce();
    expect(activity('activityEnd')).toBe(1);
    await mic.flush();
    expect(mic.close).not.toHaveBeenCalled();
    expect(
      operations.adapter.mock.calls.flatMap(([, , i]) =>
        i.action === 'close' ? [i.adapterId] : []
      )
    ).toEqual(['one']);
    // The dropped question settles and the other microphone starts a turn.
    mic.say({ turnComplete: true });
    two.emit('message', { data: speechFrame() });
    expect(activity('activityStart')).toBe(2);
    expect(two.close).not.toHaveBeenCalled();
    expect(mic.data.get('voice')).toMatchObject({
      stopped: false,
      adapters: [{ adapterId: 'playback' }, { adapterId: 'two' }],
    });

    const out = await openRoom();
    (await out.upgrade('playback')).emit('error');
    await out.flush();
    expect(out.close).toHaveBeenCalledOnce();
    expect(out.data.has('voice')).toBe(false);
    expect(operations.room).toHaveBeenCalledWith(
      expect.anything(),
      out.ticket,
      'end',
      { reason: 'connect' }
    );
  });
});
