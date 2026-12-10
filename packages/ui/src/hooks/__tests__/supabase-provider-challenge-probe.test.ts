import {
  createClient,
  resetRealtimeChallengeGate,
} from '@tuturuuu/internal-api/realtime';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  challengeResponse,
  createProvider,
  fetchMock,
  joinRequests,
  Socket,
  server,
  setPageVisible,
  ticketResponse,
} from './provider-join-fakes';

const HOUR = 60 * 60_000;
const PARK_WINDOW = 10 * 60_000;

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

it('a challenge probe that gives up stops the provider and parked channels for a reload', async () => {
  server.respond = challengeResponse;
  const provider = createProvider();
  await vi.advanceTimersByTimeAsync(0);
  expect(provider.connectionState).toBe('blocked');
  const board = vi.fn();
  createClient().channel('board-1').subscribe(board);
  await vi.advanceTimersByTimeAsync(0);
  expect(joinRequests()).toBe(1);

  // The window-end probe (the provider's channel) only ever sees the network
  // fail: no verdict either way.
  server.respond = () => Promise.reject(new TypeError('Failed to fetch'));
  await vi.advanceTimersByTimeAsync(PARK_WINDOW + 3 * HOUR);

  expect(provider.connectionState).toBe('stopped');
  expect(provider.lastJoinFailure).toMatchObject({
    kind: 'challenge_unresolved',
  });
  expect(board).toHaveBeenCalledWith(
    'CHANNEL_ERROR',
    expect.objectContaining({ code: 'REALTIME_CHALLENGE_UNRESOLVED' })
  );
  expect(board).toHaveBeenLastCalledWith('TIMED_OUT');
  // The refusal, the probe and its bounded retries; the board never joined.
  const joins = joinRequests();
  expect(joins).toBeLessThanOrEqual(10);
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(joinRequests()).toBe(joins);
  provider.destroy();
});
