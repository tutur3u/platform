import { resetRealtimeChallengeGate } from '@tuturuuu/internal-api/realtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_OFFLINE_CYCLES,
  OFFLINE_RETRY_DELAY_MS,
} from '../supabase-provider-connection';
import {
  challengeResponse,
  createProvider,
  fetchMock,
  joinRequests,
  joinTokens,
  json,
  Socket,
  server,
  setPageVisible,
  ticketResponse,
} from './provider-join-fakes';

const HOUR = 60 * 60_000;
/** Inside the challenge park window: no window-end probe yet. */
const PARK_WINDOW_INSIDE = 9 * 60_000;
/** One backoff cycle: the attempt that opens it plus ten retries. */
const CYCLE_JOINS = 11;

describe('SupabaseProvider retry policy', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockClear();
    Socket.instances = [];
    server.respond = ticketResponse;
    setPageVisible(true);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('WebSocket', Socket);
  });
  afterEach(() => {
    resetRealtimeChallengeGate();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each([
    ['401', () => json(401, { message: 'Unauthorized' }), 'auth'],
    [
      '403 without access',
      () => json(403, { code: 'FORBIDDEN', message: 'No access' }),
      'forbidden',
    ],
  ])(
    'stops on a %s and joins again only on a manual retry',
    async (_label, refusal, kind) => {
      server.respond = refusal;
      const provider = createProvider();
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(joinRequests()).toBe(1);
      expect(provider.connectionState).toBe('stopped');
      expect(provider.lastJoinFailure).toMatchObject({ kind });
      expect(console.warn).toHaveBeenCalledWith(
        '[realtime] join failed',
        expect.objectContaining({ kind })
      );

      provider.resetAndReconnect();
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(joinRequests()).toBe(1);

      provider.retryConnection();
      await vi.advanceTimersByTimeAsync(0);
      expect(joinRequests()).toBe(2);
      expect(provider.connectionState).toBe('stopped');
      provider.destroy();
    }
  );

  it('does not restart a stopped provider when the tab becomes visible', async () => {
    server.respond = () => json(401, { message: 'Unauthorized' });
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.connectionState).toBe('stopped');
    // Only the visibility path: no resetAndReconnect call in this test.
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(joinRequests()).toBe(1);
    provider.destroy();
  });

  it.each([
    ['429', () => json(429, { error: 'Too many requests' })],
    ['503', () => json(503, { error: 'Realtime unavailable' })],
  ])(
    'bounds a %s to capped slow cycles, then stops',
    async (_label, refusal) => {
      server.respond = refusal;
      const provider = createProvider();
      // The first cycle: 1+2+4+8+16+30*5 s of backoff, then offline.
      await vi.advanceTimersByTimeAsync(181_000);
      expect(joinRequests()).toBe(CYCLE_JOINS);
      expect(provider.connectionState).toBe('offline');

      // Nothing for a minute, then a fresh cycle.
      await vi.advanceTimersByTimeAsync(OFFLINE_RETRY_DELAY_MS - 1);
      expect(joinRequests()).toBe(CYCLE_JOINS);
      await vi.advanceTimersByTimeAsync(1);
      expect(joinRequests()).toBe(CYCLE_JOINS + 1);
      expect(provider.connectionState).toBe('reconnecting');

      await vi.advanceTimersByTimeAsync(5 * HOUR);
      expect(joinRequests()).toBe(CYCLE_JOINS * (1 + MAX_OFFLINE_CYCLES));
      expect(provider.connectionState).toBe('stopped');

      provider.retryConnection();
      await vi.advanceTimersByTimeAsync(0);
      expect(joinRequests()).toBe(CYCLE_JOINS * (1 + MAX_OFFLINE_CYCLES) + 1);
      provider.destroy();
    }
  );

  it('never re-joins without a token while blocked', async () => {
    server.respond = challengeResponse;
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.connectionState).toBe('blocked');
    const states: string[] = [];
    provider.on('connection-state', (state: string) => states.push(state));
    provider.retryConnection();
    provider.retryConnection(undefined);
    await vi.advanceTimersByTimeAsync(PARK_WINDOW_INSIDE);
    expect(joinTokens()).toEqual([null]);
    // The challenge stays on screen: the state never leaves `blocked`.
    expect(states).toEqual([]);
    expect(provider.connectionState).toBe('blocked');
    provider.destroy();
  });

  it('keeps the first token when the widget refreshes it during the join', async () => {
    server.respond = challengeResponse;
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(0);

    let release!: (response: Response) => void;
    server.respond = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    provider.retryConnection('first-token');
    await vi.advanceTimersByTimeAsync(0);
    provider.retryConnection('refreshed-token');
    await vi.advanceTimersByTimeAsync(0);
    expect(joinTokens()).toEqual([null, 'first-token']);

    release(ticketResponse());
    await vi.advanceTimersByTimeAsync(0);
    Socket.instances.at(-1)!.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.connectionState).toBe('connected');
    expect(joinTokens()).toEqual([null, 'first-token']);
    provider.destroy();
  });

  it('resumes the other realtime channels the challenge stopped once it is solved', async () => {
    const { createClient } = await import('@tuturuuu/internal-api/realtime');
    server.respond = challengeResponse;
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.connectionState).toBe('blocked');

    // Board, task-user, presence and cursor channels on their own clients.
    const statuses = ['board-1', 'task-user-1', 'presence-1', 'cursor-1'].map(
      (topic) => {
        const status = vi.fn();
        createClient().channel(topic).subscribe(status);
        return status;
      }
    );
    await vi.advanceTimersByTimeAsync(PARK_WINDOW_INSIDE);
    // Parked behind the refusal: no request, no score penalty.
    expect(joinRequests()).toBe(1);

    server.respond = ticketResponse;
    provider.retryConnection('solved-token');
    await vi.advanceTimersByTimeAsync(0);
    // The solved token's ticket wakes the parked channels before its socket
    // opens, so the provider's socket is the first one.
    Socket.instances[0]!.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.connectionState).toBe('connected');

    expect(joinTokens()).toEqual([
      null,
      'solved-token',
      null,
      null,
      null,
      null,
    ]);
    for (const socket of Socket.instances.slice(1)) socket.open();
    await vi.advanceTimersByTimeAsync(0);
    for (const status of statuses)
      expect(status).toHaveBeenLastCalledWith('SUBSCRIBED');
    provider.destroy();
  });
});
