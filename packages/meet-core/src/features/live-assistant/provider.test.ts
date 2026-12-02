import type { LiveServerMessage, Session } from '@google/genai/web';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  memory: vi.fn(),
  providerOptions: vi.fn(),
}));
vi.mock('@google/genai/web', () => ({
  Modality: { AUDIO: 'AUDIO' },
  ThinkingLevel: { MINIMAL: 'MINIMAL' },
  Type: { OBJECT: 'OBJECT', STRING: 'STRING', ARRAY: 'ARRAY' },
  GoogleGenAI: class {
    constructor(options: unknown) {
      mocks.providerOptions(options);
    }
    live = { connect: mocks.connect };
  },
}));
vi.mock('../../cloudflare/live/storage', () => ({
  readLiveMemory: mocks.memory,
}));

import { connectLiveProvider } from '../../cloudflare/live/provider';
import { EMPTY_LIVE_JOURNAL } from './context';

type Callbacks = {
  onmessage: (message: LiveServerMessage) => void;
  onerror: () => void;
  onclose: () => void;
};
const input = () => ({
  env: {
    MEET_AI_DISABLED: 'false',
    GOOGLE_GENERATIVE_AI_API_KEY: 'fixture-legacy-key',
  } as Parameters<typeof connectLiveProvider>[0]['env'],
  claims: {
    billingWorkspaceId: 'fixture-payer',
    ownerId: 'fixture-actor',
    mode: 'personal',
    inputSource: 'private-microphone',
    consentVersion: 'synthetic-v1',
    consentRevision: 1,
    workspaceAuthority: 'verified-personal',
  } as Parameters<typeof connectLiveProvider>[0]['claims'],
  timezone: 'UTC',
  sharedContext: '',
  journal: structuredClone(EMPTY_LIVE_JOURNAL),
  onMessage: vi.fn(),
  onClose: vi.fn(),
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.memory.mockResolvedValue({ enabled: false, memories: [] });
});
afterEach(() => vi.useRealTimers());
it('does not expose a connected provider before setupComplete', async () => {
  let callbacks!: Callbacks;
  const session = { close: vi.fn() } as unknown as Session;
  mocks.connect.mockImplementation((options: { callbacks: Callbacks }) => {
    callbacks = options.callbacks;
    return Promise.resolve(session);
  });
  let ready = false;
  const connection = connectLiveProvider(input()).then((value) => {
    ready = true;
    return value;
  });
  await vi.advanceTimersByTimeAsync(1);
  expect(ready).toBe(false);
  callbacks.onmessage({ setupComplete: {} } as LiveServerMessage);
  expect(await connection).toBe(session);
});

it('reports an error followed by close as one disconnected generation', async () => {
  let callbacks!: Callbacks;
  const session = { close: vi.fn() } as unknown as Session;
  mocks.connect.mockImplementation((options: { callbacks: Callbacks }) => {
    callbacks = options.callbacks;
    return Promise.resolve(session);
  });
  const options = input();
  const connection = connectLiveProvider(options);
  await vi.advanceTimersByTimeAsync(1);
  callbacks.onmessage({ setupComplete: {} } as LiveServerMessage);
  await connection;
  callbacks.onerror();
  callbacks.onclose();
  expect(options.onClose).toHaveBeenCalledOnce();
});
it('closes a connection that arrives after the setup deadline', async () => {
  let resolve!: (session: Session) => void;
  mocks.connect.mockReturnValue(
    new Promise<Session>((done) => {
      resolve = done;
    })
  );
  const connection = connectLiveProvider(input());
  const rejected = expect(connection).rejects.toThrow('live_setup_timeout');
  await vi.advanceTimersByTimeAsync(20001);
  await rejected;
  const close = vi.fn();
  resolve({ close } as unknown as Session);
  await vi.advanceTimersByTimeAsync(1);
  expect(close).toHaveBeenCalledOnce();
});

it('denies room and absent-switch provider paths before SDK connection', async () => {
  const room = input();
  room.claims.mode = 'room';
  await expect(connectLiveProvider(room)).rejects.toThrow(
    'Private Mira is unavailable'
  );
  const absent = input();
  delete absent.env.MEET_AI_DISABLED;
  await expect(connectLiveProvider(absent)).rejects.toThrow(
    'Private Mira is unavailable'
  );
  expect(mocks.connect).not.toHaveBeenCalled();
});

it('connects with a managed ephemeral token when the broker is bound', async () => {
  const options = input();
  const mintMeetLiveKeyToken = vi.fn().mockResolvedValue({
    status: 'ok',
    token: 'auth_tokens/managed-fixture',
  });
  options.env.AI_PROVIDER_BROKER = {
    fetch: vi.fn(),
    resolveAiProvider: vi.fn().mockResolvedValue({
      status: 'ok',
      resolution: { platform: { state: 'active', keyRef: 'platform:1' } },
    }),
    mintMeetLiveKeyToken,
  };
  const session = { close: vi.fn() } as unknown as Session;
  mocks.connect.mockImplementation(
    ({ callbacks }: { callbacks: Callbacks }) => {
      callbacks.onmessage({ setupComplete: {} } as LiveServerMessage);
      return Promise.resolve(session);
    }
  );
  await expect(connectLiveProvider(options)).resolves.toBe(session);
  expect(mintMeetLiveKeyToken).toHaveBeenCalledWith({
    wsId: 'fixture-payer',
    actorId: 'fixture-actor',
    keyRef: 'platform:1',
    source: 'platform',
    feature: 'meet_live_private',
  });
  expect(mocks.providerOptions).toHaveBeenCalledWith({
    apiKey: 'auth_tokens/managed-fixture',
    httpOptions: { apiVersion: 'v1alpha' },
  });
});
