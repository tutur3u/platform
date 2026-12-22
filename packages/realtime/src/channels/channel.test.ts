import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import {
  CHALLENGE_PARK_MS,
  resetRealtimeChallengeGate,
} from './challenge-gate';
import {
  describeRealtimeJoinFailure,
  isRealtimeChallengeError,
  RealtimeChannel,
} from './channel';
import { channelTicketSchema, channelTopicSchema } from './schema';

class Socket extends EventTarget {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 0;
  sent: string[] = [];
  constructor(readonly url: string) {
    super();
    Socket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  send(message: string) {
    this.sent.push(message);
  }
  frame(value: unknown) {
    this.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(value) })
    );
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}
const ticket = {
  endpoint: 'wss://example.com/channels',
  token: 'signed',
  user: { id: 'u', user_metadata: {} },
};
async function connected(options = {}) {
  const join = vi.fn().mockResolvedValue(ticket);
  const channel = new RealtimeChannel('board', options, join);
  const status = vi.fn();
  channel.subscribe(status);
  await Promise.resolve();
  const socket = Socket.instances.at(-1)!;
  socket.open();
  await Promise.resolve();
  await Promise.resolve();
  return { channel, socket, join, status };
}
// The challenge gate is module state shared by every channel.
afterEach(() => resetRealtimeChallengeGate());
describe('Cloudflare channel lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Socket.instances = [];
    vi.stubGlobal('WebSocket', Socket);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  it('joins privately with a ticket and dispatches only subscribed events', async () => {
    const { channel, socket, status } = await connected();
    const receive = vi.fn();
    channel.on<{ value: number }>('broadcast', { event: 'update' }, receive);
    expect(new URL(socket.url).searchParams.get('token')).toBe('signed');
    expect(status).toHaveBeenCalledWith('SUBSCRIBED');
    socket.frame({ type: 'broadcast', event: 'other', payload: 1 });
    socket.frame({ type: 'broadcast', event: 'update', payload: { value: 2 } });
    expect(receive).toHaveBeenCalledExactlyOnceWith({ payload: { value: 2 } });
    await channel.unsubscribe();
  });
  it('exposes the close code before it reports the close', async () => {
    const { channel, socket, status } = await connected();
    let code: number | null = null;
    status.mockImplementation(() => {
      code = channel.closeCode;
    });
    socket.dispatchEvent(Object.assign(new Event('close'), { code: 1009 }));
    expect(status).toHaveBeenLastCalledWith('CLOSED');
    expect(code).toBe(1009);
    await channel.unsubscribe();
  });
  it('restores presence on reconnect and releases reconnect timers on unsubscribe', async () => {
    const { channel, socket, join } = await connected();
    await channel.track({ location: 'task' });
    socket.close();
    await vi.advanceTimersByTimeAsync(500);
    const next = Socket.instances.at(-1)!;
    next.open();
    await Promise.resolve();
    await Promise.resolve();
    expect(join).toHaveBeenCalledTimes(2);
    expect(next.sent).toContain(
      JSON.stringify({ type: 'track', payload: { location: 'task' } })
    );
    await channel.unsubscribe();
    await vi.advanceTimersByTimeAsync(60000);
    expect(join).toHaveBeenCalledTimes(2);
  });
  it('caps exponential retry delays at 30 seconds during repeated join failures', async () => {
    const join = vi.fn().mockRejectedValue(new Error('Unavailable'));
    const channel = new RealtimeChannel('board', {}, join);
    channel.subscribe();
    await vi.advanceTimersByTimeAsync(0);

    const delays = [500, 1000, 2000, 4000, 8000, 16000, 30000, 30000];
    for (const [index, delay] of delays.entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(join).toHaveBeenCalledTimes(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(join).toHaveBeenCalledTimes(index + 2);
    }

    await channel.unsubscribe();
    await vi.advanceTimersByTimeAsync(30000);
    expect(join).toHaveBeenCalledTimes(delays.length + 1);
  });
  it('stops after the initial reconnect budget is exhausted', async () => {
    const join = vi.fn().mockRejectedValue(new Error('Unavailable'));
    const channel = new RealtimeChannel(
      'board',
      { maxInitialReconnectAttempts: 1 },
      join
    );
    const status = vi.fn();
    channel.subscribe(status);

    await vi.advanceTimersByTimeAsync(60000);
    expect(join).toHaveBeenCalledTimes(2);
    expect(
      status.mock.calls.filter(([event]) => event === 'TIMED_OUT')
    ).toHaveLength(1);
    await channel.unsubscribe();
  });

  it('keeps reconnecting beyond the initial budget after a successful subscription', async () => {
    const { channel, join, socket, status } = await connected({
      maxInitialReconnectAttempts: 1,
    });
    join
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockRejectedValueOnce(new Error('Unavailable'));
    socket.close();

    await vi.advanceTimersByTimeAsync(3500);
    expect(join).toHaveBeenCalledTimes(4);
    Socket.instances.at(-1)?.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(
      status.mock.calls.filter(([event]) => event === 'SUBSCRIBED')
    ).toHaveLength(2);
    expect(status).not.toHaveBeenCalledWith('TIMED_OUT');
    await channel.unsubscribe();
  });

  it('refreshes tickets without replacing the socket or replaying document snapshots', async () => {
    const { channel, socket, join } = await connected();
    await vi.advanceTimersByTimeAsync(45000);
    expect(Socket.instances).toHaveLength(1);
    expect(join).toHaveBeenCalledTimes(2);
    expect(socket.sent).toContain(
      JSON.stringify({ type: 'authenticate', token: 'signed' })
    );
    await channel.unsubscribe();
  });
  it('rejects insecure endpoints and oversized presence', async () => {
    const channel = new RealtimeChannel('board', {}, async () => ({
      ...ticket,
      endpoint: 'ws://external.example/channels',
    }));
    const status = vi.fn();
    channel.subscribe(status);
    await Promise.resolve();
    await Promise.resolve();
    expect(status).toHaveBeenCalledWith('CHANNEL_ERROR', expect.any(Error));
    expect(Socket.instances).toHaveLength(0);
    await expect(channel.track({ value: 'x'.repeat(17000) })).rejects.toThrow(
      'Presence exceeds limit'
    );
    await channel.unsubscribe();
  });
  it('retains all sessions in presence and announces departures', async () => {
    const { channel, socket } = await connected();
    const leave = vi.fn();
    channel.on('presence', { event: 'leave' }, leave);
    socket.frame({
      type: 'presence',
      state: { u: [{ presence_ref: 'a' }, { presence_ref: 'b' }] },
    });
    expect(channel.presenceState().u).toHaveLength(2);
    socket.frame({ type: 'presence', state: {} });
    expect(leave).toHaveBeenCalledOnce();
    await channel.unsubscribe();
  });
});
describe('ticket boundary', () => {
  it('rejects ambiguous topics and other service audiences', () => {
    expect(channelTopicSchema.safeParse('../board').success).toBe(false);
    expect(
      channelTicketSchema.safeParse({
        aud: 'tuturuuu.collaboration',
        kind: 'join',
        topic: 'board',
        userId: crypto.randomUUID(),
        role: 'editor',
        exp: 1,
      }).success
    ).toBe(false);
  });
});
describe('step-up refusals', () => {
  // The shape InternalApiError gives a 403 ABUSE_CHALLENGE_REQUIRED refusal.
  const challenge = () =>
    Object.assign(new Error('Additional verification is required'), {
      status: 403,
      code: 'ABUSE_CHALLENGE_REQUIRED',
    });
  const unavailable = () =>
    Object.assign(new Error('Realtime unavailable'), { status: 503 });
  beforeEach(() => {
    vi.useFakeTimers();
    Socket.instances = [];
    vi.stubGlobal('WebSocket', Socket);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  it('recognises only a 403 challenge refusal', () => {
    expect(isRealtimeChallengeError(challenge())).toBe(true);
    expect(isRealtimeChallengeError(unavailable())).toBe(false);
    expect(isRealtimeChallengeError({ status: 403, code: 'FORBIDDEN' })).toBe(
      false
    );
    expect(isRealtimeChallengeError(null)).toBe(false);
  });
  it('stops joining after a challenge refusal instead of looping', async () => {
    const join = vi.fn().mockRejectedValue(challenge());
    const channel = new RealtimeChannel('board', {}, join);
    const status = vi.fn();
    channel.subscribe(status);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(join).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenCalledExactlyOnceWith(
      'CHANNEL_ERROR',
      expect.objectContaining({ code: 'ABUSE_CHALLENGE_REQUIRED' })
    );
    expect(Socket.instances).toHaveLength(0);
    // Only the challenge gate's park window remains.
    expect(vi.getTimerCount()).toBe(1);
    await channel.unsubscribe();
  });
  it('still retries a transient 503 with backoff', async () => {
    const join = vi.fn().mockRejectedValue(unavailable());
    const channel = new RealtimeChannel('board', {}, join);
    channel.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(join).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(join).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(999);
    expect(join).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(join).toHaveBeenCalledTimes(3);
    await channel.unsubscribe();
  });
  it('resumes once with the solved Turnstile token', async () => {
    const join = vi
      .fn()
      .mockRejectedValueOnce(challenge())
      .mockResolvedValue(ticket);
    const channel = new RealtimeChannel('board', {}, join);
    const status = vi.fn();
    channel.subscribe(status);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(join).toHaveBeenCalledTimes(1);
    expect(join).toHaveBeenLastCalledWith(
      false,
      undefined,
      expect.any(AbortSignal)
    );
    channel.resume({ turnstileToken: 'solved' });
    expect(join).toHaveBeenLastCalledWith(
      false,
      'solved',
      expect.any(AbortSignal)
    );
    await Promise.resolve();
    Socket.instances.at(-1)!.open();
    await Promise.resolve();
    await Promise.resolve();
    expect(join).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenLastCalledWith('SUBSCRIBED');
    await channel.unsubscribe();
  });
  it('ignores resume() after unsubscribe()', async () => {
    const join = vi.fn().mockRejectedValue(challenge());
    const channel = new RealtimeChannel('board', {}, join);
    channel.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    await channel.unsubscribe();
    channel.resume({ turnstileToken: 'solved' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(join).toHaveBeenCalledTimes(1);
    expect(Socket.instances).toHaveLength(0);
  });
  it('ignores resume() on a channel that was never refused', async () => {
    const { channel, join } = await connected();
    channel.resume({ turnstileToken: 'solved' });
    await vi.advanceTimersByTimeAsync(0);
    expect(join).toHaveBeenCalledTimes(1);
    expect(Socket.instances).toHaveLength(1);
    await channel.unsubscribe();
  });
  it('ignores resume() during a transient backoff', async () => {
    const join = vi.fn().mockRejectedValue(unavailable());
    const channel = new RealtimeChannel('board', {}, join);
    channel.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    channel.resume({ turnstileToken: 'solved' });
    await vi.advanceTimersByTimeAsync(499);
    expect(join).toHaveBeenCalledOnce();
    expect(join).not.toHaveBeenCalledWith(
      false,
      'solved',
      expect.any(AbortSignal)
    );
    await channel.unsubscribe();
  });
  it('parks other joins after a refusal instead of requesting', async () => {
    const boardJoin = vi.fn().mockRejectedValue(challenge());
    const board = new RealtimeChannel('board', {}, boardJoin);
    board.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    const presenceJoin = vi.fn().mockResolvedValue(ticket);
    const presence = new RealtimeChannel('presence', {}, presenceJoin);
    const status = vi.fn();
    presence.subscribe(status);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(presenceJoin).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledExactlyOnceWith(
      'CHANNEL_ERROR',
      expect.objectContaining({ code: 'ABUSE_CHALLENGE_REQUIRED' })
    );
    await board.unsubscribe();
    await presence.unsubscribe();
  });
  it('keeps a fresh join parked until the window-end probe is issued a ticket', async () => {
    let issue!: (value: typeof ticket) => void;
    const board = new RealtimeChannel(
      'board',
      {},
      vi
        .fn()
        .mockRejectedValueOnce(challenge())
        .mockReturnValue(
          new Promise((resolve) => {
            issue = resolve;
          })
        )
    );
    board.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(CHALLENGE_PARK_MS);
    const join = vi.fn().mockResolvedValue(ticket);
    const later = new RealtimeChannel('presence', {}, join);
    later.subscribe(vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    // Only the probe asks while its answer is out.
    expect(join).not.toHaveBeenCalled();
    issue(ticket);
    await vi.advanceTimersByTimeAsync(0);
    expect(join).toHaveBeenCalledOnce();
    await board.unsubscribe();
    await later.unsubscribe();
  });
  it('re-joins every channel the refusal stopped once one passes the check', async () => {
    const statuses = new Map<string, ReturnType<typeof vi.fn>>();
    type Join = ConstructorParameters<typeof RealtimeChannel>[2];
    const joins = new Map<string, Mock<Join>>();
    const open = (topic: string, join: Mock<Join>) => {
      const status = vi.fn();
      statuses.set(topic, status);
      joins.set(topic, join);
      return new RealtimeChannel(topic, {}, join).subscribe(status);
    };
    // The board join is refused; the rest park without a request.
    const board = open(
      'board',
      vi.fn<Join>().mockRejectedValueOnce(challenge()).mockResolvedValue(ticket)
    );
    await vi.advanceTimersByTimeAsync(0);
    const others = ['task-user', 'presence', 'cursor'].map((topic) =>
      open(topic, vi.fn<Join>().mockResolvedValue(ticket))
    );
    const description = open(
      'description',
      vi.fn<Join>().mockResolvedValue(ticket)
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(joins.get('board')).toHaveBeenCalledTimes(1);
    for (const topic of ['task-user', 'presence', 'cursor', 'description'])
      expect(joins.get(topic)).not.toHaveBeenCalled();

    description.resume({ turnstileToken: 'solved' });
    expect(joins.get('description')).toHaveBeenCalledExactlyOnceWith(
      false,
      'solved',
      expect.any(AbortSignal)
    );
    await vi.advanceTimersByTimeAsync(0);
    Socket.instances.at(-1)!.open();
    await vi.advanceTimersByTimeAsync(0);

    for (const topic of ['board', 'task-user', 'presence', 'cursor'])
      expect(joins.get(topic)).toHaveBeenLastCalledWith(
        false,
        undefined,
        expect.any(AbortSignal)
      );
    for (const socket of Socket.instances) socket.open();
    await vi.advanceTimersByTimeAsync(0);
    for (const topic of statuses.keys())
      expect(statuses.get(topic)).toHaveBeenLastCalledWith('SUBSCRIBED');
    for (const channel of [board, description, ...others])
      await channel.unsubscribe();
  });
  it('does not reconnect when a ticket refresh is refused by the challenge', async () => {
    const { channel, join, status } = await connected();
    join.mockRejectedValue(challenge());
    await vi.advanceTimersByTimeAsync(45_000);
    expect(join).toHaveBeenCalledTimes(2);
    expect(status).toHaveBeenCalledWith(
      'CHANNEL_ERROR',
      expect.objectContaining({ code: 'ABUSE_CHALLENGE_REQUIRED' })
    );
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(join).toHaveBeenCalledTimes(2);
    await channel.unsubscribe();
  });
});
describe('typed join failures', () => {
  const failure = (status: number, code?: string) =>
    Object.assign(new Error(`status ${status}`), { status, code });
  it.each([
    [failure(403, 'ABUSE_CHALLENGE_REQUIRED'), 'challenge'],
    [failure(401), 'auth'],
    [failure(403, 'FORBIDDEN'), 'forbidden'],
    [failure(429), 'rate_limited'],
    [failure(503), 'server'],
    [failure(500), 'server'],
    [failure(413), 'client_error'],
    [new Error('Realtime connection timed out'), 'socket_timeout'],
    [new Error('Realtime connection failed'), 'socket_error'],
    [new Error('Invalid realtime endpoint'), 'endpoint'],
    [new TypeError('Failed to fetch'), 'network'],
    [new Error('something else'), 'unknown'],
    ['bare string', 'unknown'],
  ])('classifies %s as %s', (error, kind) => {
    expect(describeRealtimeJoinFailure(error).kind).toBe(kind);
  });
  it('keeps status and code and never adds fields it was not given', () => {
    expect(
      describeRealtimeJoinFailure(failure(403, 'ABUSE_CHALLENGE_REQUIRED'))
    ).toEqual({
      kind: 'challenge',
      status: 403,
      code: 'ABUSE_CHALLENGE_REQUIRED',
      message: 'status 403',
    });
    expect(
      describeRealtimeJoinFailure(new Error('Realtime connection failed'))
    ).toEqual({ kind: 'socket_error', message: 'Realtime connection failed' });
  });
});
