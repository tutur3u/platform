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
const joinRequests = () =>
  fetchMock.mock.calls.filter(([input]) =>
    String(input instanceof Request ? input.url : input).includes(
      '/api/v1/realtime/channels'
    )
  ).length;

function createProvider(loadState = vi.fn().mockResolvedValue(null)) {
  return new SupabaseProvider(new Y.Doc(), {} as never, {
    channel: 'task-editor-1',
    tableName: 'tasks',
    columnName: 'description_yjs_state',
    id: 'task-1',
    loadState,
    saveState: vi.fn().mockResolvedValue(true),
    resyncInterval: false,
  });
}
const gatewayTimeout = () =>
  Object.assign(new Error('Gateway Timeout'), { status: 504 });
/** Opens the newest socket and lets hydration and onConnect settle. */
async function openSocket() {
  await vi.advanceTimersByTimeAsync(0);
  Socket.instances.at(-1)!.open();
  await vi.advanceTimersByTimeAsync(0);
}

describe('SupabaseProvider recovery after transient failures', () => {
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('retries a failed description read (504) and goes live once it recovers', async () => {
    respond = ticketResponse;
    const loadState = vi
      .fn()
      .mockRejectedValueOnce(gatewayTimeout())
      .mockRejectedValueOnce(gatewayTimeout())
      .mockRejectedValueOnce(gatewayTimeout())
      .mockResolvedValue(null);
    const provider = createProvider(loadState);
    await openSocket();

    // The channel is up but the read failed: not live, with a typed reason.
    expect(provider.connected).toBe(false);
    expect(provider.lastJoinFailure).toMatchObject({
      kind: 'hydration',
      status: 504,
    });
    expect(console.warn).toHaveBeenCalledWith(
      '[realtime] document load failed',
      expect.objectContaining({ kind: 'hydration', status: 504 })
    );

    // Backoff 1 s, 2 s: the third retry succeeds.
    await vi.advanceTimersByTimeAsync(3_000);
    expect(provider.connected).toBe(true);
    expect(provider.connectionState).toBe('connected');
    expect(provider.lastJoinFailure).toBeNull();
    expect(joinRequests()).toBe(1);
    provider.destroy();
  });

  it('stops retrying the description read at its budget and reports offline', async () => {
    respond = ticketResponse;
    const loadState = vi.fn().mockRejectedValue(gatewayTimeout());
    const provider = createProvider(loadState);
    const failed = vi.fn();
    provider.on('reconnect-failed', failed);
    await openSocket();
    const first = loadState.mock.calls.length;

    // 1 s doubling to 30 s: the eight retries take 121 s; the slow offline
    // cycle starts a minute after that.
    await vi.advanceTimersByTimeAsync(150_000);
    expect(loadState.mock.calls.length - first).toBe(8);
    expect(provider.connectionState).toBe('offline');
    expect(failed).toHaveBeenCalledTimes(1);
    expect(provider.connected).toBe(false);
    provider.destroy();
  });

  it('abandons a hung description read and retries it', async () => {
    respond = ticketResponse;
    const loadState = vi
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue(null);
    const provider = createProvider(loadState);
    await openSocket();
    expect(provider.connected).toBe(false);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(provider.lastJoinFailure).toMatchObject({
      kind: 'hydration_timeout',
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(provider.connected).toBe(true);
    provider.destroy();
  });

  it('re-joins after the room drops the socket and goes live again', async () => {
    respond = ticketResponse;
    const provider = createProvider();
    await openSocket();
    expect(provider.connected).toBe(true);

    Socket.instances.at(-1)!.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.connected).toBe(false);
    expect(provider.connectionState).toBe('reconnecting');

    await vi.advanceTimersByTimeAsync(1_000);
    expect(joinRequests()).toBe(2);
    await openSocket();
    expect(provider.connected).toBe(true);
    expect(provider.connectionState).toBe('connected');
    provider.destroy();
  });

  it.each([
    ['503', () => json(503, { error: 'Realtime unavailable' }), 'server'],
    ['429', () => json(429, { error: 'Too many requests' }), 'rate_limited'],
  ])(
    'retries a %s join and goes live once the server recovers',
    async (_label, failure, kind) => {
      let failures = 2;
      respond = () => (failures-- > 0 ? failure() : ticketResponse());
      const provider = createProvider();
      await vi.advanceTimersByTimeAsync(0);
      expect(provider.lastJoinFailure).toMatchObject({ kind });
      expect(provider.connectionState).toBe('reconnecting');

      // 1 s, then 2 s backoff; the third join succeeds.
      await vi.advanceTimersByTimeAsync(3_000);
      expect(joinRequests()).toBe(3);
      await openSocket();
      expect(provider.connected).toBe(true);
      expect(provider.connectionState).toBe('connected');
      provider.destroy();
    }
  );

  it.each([
    ['403 role', () => json(403, { error: 'Access denied' }), 'forbidden'],
    ['401', () => json(401, { message: 'Unauthorized' }), 'auth'],
  ])(
    'stops on a %s join and goes live after a manual retry',
    async (_label, failure, kind) => {
      respond = failure;
      const provider = createProvider();
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(provider.lastJoinFailure).toMatchObject({ kind });
      expect(provider.connectionState).toBe('stopped');
      expect(joinRequests()).toBe(1);

      respond = ticketResponse;
      provider.retryConnection();
      await vi.advanceTimersByTimeAsync(0);
      expect(joinRequests()).toBe(2);
      await openSocket();
      expect(provider.connected).toBe(true);
      expect(provider.connectionState).toBe('connected');
      provider.destroy();
    }
  );
});
