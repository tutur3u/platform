import { resetRealtimeChallengeGate } from '@tuturuuu/internal-api/realtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_OFFLINE_CYCLES } from '../supabase-provider-connection';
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
/** One backoff cycle: the attempt that opens it plus ten retries. */
const CYCLE_JOINS = 11;
const JOIN_BUDGET = CYCLE_JOINS * (1 + MAX_OFFLINE_CYCLES);

function toggleVisibility(visible: boolean) {
  setPageVisible(visible);
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('SupabaseProvider visibility and stalled joins', () => {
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

  it('keeps the retry budget across visibility changes', async () => {
    server.respond = () => json(503, { error: 'Realtime unavailable' });
    const provider = createProvider();
    // A restless user: the tab flips every two seconds for two hours.
    for (let elapsed = 0; elapsed < 2 * HOUR; elapsed += 2_000) {
      toggleVisibility(elapsed % 4_000 === 0 ? false : true);
      await vi.advanceTimersByTimeAsync(2_000);
    }
    toggleVisibility(true);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(joinRequests()).toBeLessThanOrEqual(JOIN_BUDGET);
    expect(provider.connectionState).toBe('stopped');
    provider.destroy();
  });

  it('resumes a backoff paused while hidden without restarting it', async () => {
    server.respond = () => json(503, { error: 'Realtime unavailable' });
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(0);
    expect(joinRequests()).toBe(1);
    toggleVisibility(false);
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(joinRequests()).toBe(1);
    toggleVisibility(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(joinRequests()).toBe(2);
    expect(provider.connectionState).toBe('reconnecting');
    provider.destroy();
  });

  it('keeps a join that carries a solved token when the tab flips', async () => {
    server.respond = challengeResponse;
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.connectionState).toBe('blocked');

    let release!: (response: Response) => void;
    server.respond = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    provider.retryConnection('solved-token');
    await vi.advanceTimersByTimeAsync(0);
    toggleVisibility(false);
    toggleVisibility(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(joinTokens()).toEqual([null, 'solved-token']);

    release(ticketResponse());
    await vi.advanceTimersByTimeAsync(0);
    Socket.instances.at(-1)!.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.connectionState).toBe('connected');
    provider.destroy();
  });

  it('moves a stalled join to the bounded retry, then stops', async () => {
    server.respond = () => new Promise<Response>(() => {});
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(provider.lastJoinFailure).toMatchObject({ kind: 'join_timeout' });
    expect(provider.connectionState).toBe('reconnecting');
    expect(console.warn).toHaveBeenCalledWith(
      '[realtime] join failed',
      expect.objectContaining({ kind: 'join_timeout' })
    );
    await vi.advanceTimersByTimeAsync(10 * HOUR);
    expect(joinRequests()).toBe(JOIN_BUDGET);
    expect(provider.connectionState).toBe('stopped');
    provider.destroy();
  });

  it('aborts the stalled join request at the deadline', async () => {
    server.respond = () => new Promise<Response>(() => {});
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(15_000);
    const [input, init] = fetchMock.mock.calls[0]!;
    const signal = input instanceof Request ? input.signal : init?.signal;
    expect(signal?.aborted).toBe(true);
    provider.destroy();
  });

  it('a retry first scheduled while hidden waits for visibility', async () => {
    let release!: (response: Response) => void;
    server.respond = () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      });
    const provider = createProvider();
    await vi.advanceTimersByTimeAsync(0);
    // Hidden while the join is in flight; its failure arrives afterwards.
    toggleVisibility(false);
    server.respond = () => json(503, { error: 'Realtime unavailable' });
    release(json(503, { error: 'Realtime unavailable' }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(joinRequests()).toBe(1);
    // Becoming visible resumes the paused retry within the same budget.
    toggleVisibility(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(joinRequests()).toBe(2);
    provider.destroy();
  });
});
