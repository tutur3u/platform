import { resetRealtimeChallengeGate } from '@tuturuuu/internal-api/realtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import SupabaseProvider from '../supabase-provider';

// Real join path: SupabaseProvider -> internal-api createRealtimeClient ->
// CloudflareRealtimeClient -> fetch POST /api/v1/realtime/channels.
// Only fetch and WebSocket are fakes, so the counts are real join requests.

class Socket extends EventTarget {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 0;
  constructor(readonly url: string) {
    super();
    Socket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  send() {}
  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}

const json = (status: number, body: unknown, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
const challengeResponse = () =>
  json(
    403,
    {
      code: 'ABUSE_CHALLENGE_REQUIRED',
      error: 'Forbidden',
      message: 'Additional verification is required before retrying.',
    },
    { 'X-Abuse-Challenge': 'turnstile' }
  );
const unavailableResponse = () => json(503, { error: 'Realtime unavailable' });
const ticketResponse = () =>
  json(200, {
    endpoint: 'wss://realtime.example.com/channels',
    token: 'signed',
    role: 'editor',
    user: { id: 'u', user_metadata: {} },
  });

let respond: () => Response;
const fetchMock = vi.fn(
  async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/api/v1/realtime/channels')) return respond();
    throw new Error(`unexpected request ${url}`);
  }
);
const joinTokens = () =>
  fetchMock.mock.calls
    .filter(([input]) =>
      String(input instanceof Request ? input.url : input).includes(
        '/api/v1/realtime/channels'
      )
    )
    .map(([input, init]) =>
      (input instanceof Request
        ? input.headers
        : new Headers((init as RequestInit | undefined)?.headers)
      ).get('x-tuturuuu-turnstile-token')
    );
const joinRequests = () =>
  fetchMock.mock.calls.filter(([input]) =>
    String(input instanceof Request ? input.url : input).includes(
      '/api/v1/realtime/channels'
    )
  ).length;

function createProvider() {
  return new SupabaseProvider(new Y.Doc(), {} as never, {
    channel: 'task-editor-1',
    tableName: 'tasks',
    columnName: 'description_yjs_state',
    id: 'task-1',
    loadState: vi.fn().mockResolvedValue(null),
    saveState: vi.fn().mockResolvedValue(true),
    resyncInterval: false,
  });
}

describe('SupabaseProvider join refusals', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockClear();
    Socket.instances = [];
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('WebSocket', Socket);
  });
  afterEach(() => {
    resetRealtimeChallengeGate();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('stops the reconnect loop on a 403 challenge and reports blocked', async () => {
    respond = challengeResponse;
    const provider = createProvider();
    const states: string[] = [];
    provider.on('connection-state', (state: string) => states.push(state));

    // Inside the challenge park window, so no probe either.
    await vi.advanceTimersByTimeAsync(4 * 60_000);

    expect(joinRequests()).toBe(1);
    expect(provider.connectionState).toBe('blocked');
    expect(states).toEqual(['blocked']);
    expect(provider.lastJoinFailure).toMatchObject({
      kind: 'challenge',
      status: 403,
      code: 'ABUSE_CHALLENGE_REQUIRED',
    });
    expect(console.warn).toHaveBeenCalledWith(
      '[realtime] join failed',
      expect.objectContaining({
        channel: 'task-editor-1',
        kind: 'challenge',
        status: 403,
        code: 'ABUSE_CHALLENGE_REQUIRED',
      })
    );
    expect(Socket.instances).toHaveLength(0);

    // Neither the automatic restart nor a tab focus may resume the loop.
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    provider.resetAndReconnect();
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(joinRequests()).toBe(1);
    provider.destroy();
  });

  it('keeps retrying a 503 with backoff, then goes offline at the cap', async () => {
    respond = unavailableResponse;
    const provider = createProvider();

    await vi.advanceTimersByTimeAsync(0);
    expect(joinRequests()).toBe(1);
    // Provider backoff (jitter pinned to 0): 1 s, 2 s, 4 s ...
    await vi.advanceTimersByTimeAsync(1_000);
    expect(joinRequests()).toBe(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(joinRequests()).toBe(3);
    expect(provider.connectionState).toBe('reconnecting');
    expect(provider.lastJoinFailure).toMatchObject({
      kind: 'server',
      status: 503,
    });
    expect(
      vi
        .mocked(console.warn)
        .mock.calls.filter(([label]) => label === '[realtime] join failed')
    ).toHaveLength(3);

    // 1+2+4+8+16+30*5 s = 181 s for the 10 retries, then offline; the slow
    // cycle waits a minute after that.
    await vi.advanceTimersByTimeAsync(200_000);
    expect(joinRequests()).toBe(11);
    expect(provider.connectionState).toBe('offline');

    // The slow automatic restart starts a fresh cycle from offline.
    provider.resetAndReconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(joinRequests()).toBe(12);
    expect(provider.connectionState).toBe('reconnecting');
    provider.destroy();
  });

  it('recovers once the solved Turnstile token is sent with the retry', async () => {
    respond = challengeResponse;
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(provider.connectionState).toBe('blocked');

    respond = ticketResponse;
    provider.retryConnection('solved-token');
    expect(provider.connectionState).toBe('connecting');
    await vi.advanceTimersByTimeAsync(0);
    expect(joinRequests()).toBe(2);
    expect(joinTokens()).toEqual([null, 'solved-token']);
    Socket.instances.at(-1)!.open();
    await vi.advanceTimersByTimeAsync(0);

    expect(provider.connected).toBe(true);
    expect(provider.connectionState).toBe('connected');
    expect(provider.lastJoinFailure).toBeNull();
    provider.destroy();
  });

  it('returns to blocked, without looping, when the retry is refused again', async () => {
    respond = challengeResponse;
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(60_000);
    provider.retryConnection('rejected-token');
    await vi.advanceTimersByTimeAsync(8 * 60_000);
    expect(joinRequests()).toBe(2);
    expect(provider.connectionState).toBe('blocked');
    provider.destroy();
  });

  it('logs an auth refusal as auth, not as a challenge, and stops', async () => {
    respond = () => json(401, { message: 'Unauthorized' });
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(provider.lastJoinFailure).toMatchObject({
      kind: 'auth',
      status: 401,
    });
    expect(provider.connectionState).toBe('stopped');
    expect(joinRequests()).toBe(1);
    provider.destroy();
  });
});
