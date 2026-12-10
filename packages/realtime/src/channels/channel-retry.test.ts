import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHALLENGE_PARK_MS,
  resetRealtimeChallengeGate,
} from './challenge-gate';
import {
  BOUNDED_RECONNECT,
  describeRealtimeJoinFailure,
  REALTIME_JOIN_TIMEOUT_MS,
  REALTIME_SLOW_RETRY_MS,
  RealtimeChannel,
} from './channel';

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
type Join = ConstructorParameters<typeof RealtimeChannel>[2];
const ticket = {
  endpoint: 'wss://example.com/channels',
  token: 'signed',
  user: { id: 'u', user_metadata: {} },
};
const refusal = (status: number, code?: string) =>
  Object.assign(new Error(`status ${status}`), { status, code });
const challenge = () => refusal(403, 'ABUSE_CHALLENGE_REQUIRED');
const HOUR = 60 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  Socket.instances = [];
  vi.stubGlobal('WebSocket', Socket);
});
afterEach(() => {
  resetRealtimeChallengeGate();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('challenge park window', () => {
  it('runs from the first refusal; later refusals do not extend it', async () => {
    const join = vi.fn<Join>().mockRejectedValue(challenge());
    const board = new RealtimeChannel('board', {}, join).subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(CHALLENGE_PARK_MS - 60_000);
    // A second refusal (a stale token) inside the window.
    board.resume({ turnstileToken: 'stale' });
    await vi.advanceTimersByTimeAsync(60_000 - 1);
    expect(join).toHaveBeenCalledTimes(2);
    // The probe comes due ten minutes after the first refusal.
    await vi.advanceTimersByTimeAsync(1);
    expect(join).toHaveBeenCalledTimes(3);
    expect(join).toHaveBeenLastCalledWith(
      false,
      undefined,
      expect.any(AbortSignal)
    );
  });

  it('probes once at the window end and wakes the rest when its ticket is issued', async () => {
    const boardJoin = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockResolvedValue(ticket);
    const presenceJoin = vi.fn<Join>().mockResolvedValue(ticket);
    new RealtimeChannel('board', {}, boardJoin).subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    const presenceStatus = vi.fn();
    new RealtimeChannel('presence', {}, presenceJoin).subscribe(presenceStatus);
    await vi.advanceTimersByTimeAsync(CHALLENGE_PARK_MS - 1);
    expect(boardJoin).toHaveBeenCalledOnce();
    expect(presenceJoin).not.toHaveBeenCalled();

    // Board-only recovery: one probe, no token.
    await vi.advanceTimersByTimeAsync(1);
    expect(boardJoin).toHaveBeenCalledTimes(2);
    expect(boardJoin).toHaveBeenLastCalledWith(
      false,
      undefined,
      expect.any(AbortSignal)
    );
    // The probe's issued ticket is the evidence: the rest wake at once.
    expect(presenceJoin).toHaveBeenCalledOnce();
    Socket.instances.at(-2)!.open();
    await vi.advanceTimersByTimeAsync(0);
    Socket.instances.at(-1)!.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(presenceStatus).toHaveBeenLastCalledWith('SUBSCRIBED');
  });

  it('spends at most one refused join per window while nobody verifies', async () => {
    const joins: ReturnType<typeof vi.fn<Join>>[] = [];
    for (const topic of ['board', 'task-user', 'presence']) {
      const join = vi.fn<Join>().mockRejectedValue(challenge());
      new RealtimeChannel(topic, {}, join).subscribe(vi.fn());
      joins.push(join);
      await vi.advanceTimersByTimeAsync(0);
    }
    await vi.advanceTimersByTimeAsync(3 * CHALLENGE_PARK_MS);
    const total = joins.reduce((sum, join) => sum + join.mock.calls.length, 0);
    // The first refusal, then one probe at the end of each window.
    expect(total).toBe(1 + 3);
  });
});

describe('bounded reconnect policy', () => {
  it.each([
    ['503', refusal(503)],
    ['429', refusal(429)],
  ])(
    'stops a %s after the backoff budget and capped slow cycles',
    async (_label, error) => {
      const join = vi.fn<Join>().mockRejectedValue(error);
      const status = vi.fn();
      new RealtimeChannel('board', BOUNDED_RECONNECT, join).subscribe(status);
      // 0.5 s doubling to 30 s: ten retries take 151.5 s.
      await vi.advanceTimersByTimeAsync(151_500);
      expect(join).toHaveBeenCalledTimes(11);
      await vi.advanceTimersByTimeAsync(REALTIME_SLOW_RETRY_MS - 1);
      expect(join).toHaveBeenCalledTimes(11);
      await vi.advanceTimersByTimeAsync(1);
      expect(join).toHaveBeenCalledTimes(12);
      await vi.advanceTimersByTimeAsync(5 * HOUR);
      expect(join).toHaveBeenCalledTimes(
        11 * (1 + BOUNDED_RECONNECT.slowRetryCycles)
      );
      expect(status).toHaveBeenLastCalledWith('TIMED_OUT');
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it.each([
    ['401', refusal(401)],
    ['403 without access', refusal(403, 'FORBIDDEN')],
  ])('stops at once on a %s', async (_label, error) => {
    const join = vi.fn<Join>().mockRejectedValue(error);
    new RealtimeChannel('board', BOUNDED_RECONNECT, join).subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(join).toHaveBeenCalledOnce();
  });

  it('refills the budget after a successful join', async () => {
    const join = vi
      .fn<Join>()
      .mockRejectedValueOnce(refusal(503))
      .mockResolvedValue(ticket);
    new RealtimeChannel('board', BOUNDED_RECONNECT, join).subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(500);
    Socket.instances.at(-1)!.open();
    await vi.advanceTimersByTimeAsync(0);
    join.mockRejectedValue(refusal(503));
    Socket.instances.at(-1)!.close();
    await vi.advanceTimersByTimeAsync(151_500);
    // A full fresh budget after the close: ten retries.
    expect(join).toHaveBeenCalledTimes(2 + 10);
  });
});

describe('join deadline', () => {
  it('fails a stalled ticket request as join_timeout and retries', async () => {
    const join = vi
      .fn<Join>()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue(ticket);
    const status = vi.fn();
    new RealtimeChannel('board', BOUNDED_RECONNECT, join).subscribe(status);
    await vi.advanceTimersByTimeAsync(REALTIME_JOIN_TIMEOUT_MS - 1);
    expect(status).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const [, error] = status.mock.calls[0]!;
    expect(describeRealtimeJoinFailure(error).kind).toBe('join_timeout');
    await vi.advanceTimersByTimeAsync(500);
    expect(join).toHaveBeenCalledTimes(2);
  });
});
