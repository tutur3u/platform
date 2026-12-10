import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHALLENGE_PARK_MS,
  resetRealtimeChallengeGate,
} from './challenge-gate';
import {
  BOUNDED_RECONNECT,
  describeRealtimeJoinFailure,
  RealtimeChannel,
} from './channel';
import type { ChannelOptions } from './schema';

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
  send(frame: string) {
    this.sent.push(frame);
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}
type Join = ConstructorParameters<typeof RealtimeChannel>[2];
type Ticket = Awaited<ReturnType<Join>>;
const ticket = {
  endpoint: 'wss://example.com/channels',
  token: 'signed',
  user: { id: 'u', user_metadata: {} },
};
const refusal = (status: number, code?: string) =>
  Object.assign(new Error(`status ${status}`), { status, code });
const challenge = () => refusal(403, 'ABUSE_CHALLENGE_REQUIRED');
const HOUR = 60 * 60_000;
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

let channels: RealtimeChannel[] = [];
function open(topic: string, join: Join, options: ChannelOptions = {}) {
  const status = vi.fn();
  const channel = new RealtimeChannel(topic, options, join).subscribe(status);
  channels.push(channel);
  return { channel, status };
}
/** The terminal hand-off every stopped probe and released peer reports. */
function expectUnresolvedStop(status: ReturnType<typeof vi.fn>) {
  const error = status.mock.calls.find(
    ([state, error]) =>
      state === 'CHANNEL_ERROR' &&
      describeRealtimeJoinFailure(error).kind === 'challenge_unresolved'
  );
  expect(error).toBeDefined();
  expect(status).toHaveBeenLastCalledWith('TIMED_OUT');
}

beforeEach(() => {
  vi.useFakeTimers();
  Socket.instances = [];
  channels = [];
  vi.stubGlobal('WebSocket', Socket);
});
afterEach(async () => {
  await Promise.all(channels.map((channel) => channel.unsubscribe()));
  resetRealtimeChallengeGate();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('probe budget', () => {
  it.each([
    ['default options', {}],
    ['the board policy', BOUNDED_RECONNECT],
    ['a provider channel', { maxReconnectAttempts: 0 }],
  ] as const)(
    'a probe on %s stops within its own budget and releases parked peers to a terminal stop',
    async (_name, options) => {
      const probe = vi
        .fn<Join>()
        .mockRejectedValueOnce(challenge())
        .mockRejectedValue(new TypeError('Failed to fetch'));
      const { status: probeStatus } = open('presence', probe, options);
      await tick();
      const peer = vi.fn<Join>().mockResolvedValue(ticket);
      const { status: peerStatus } = open('board', peer, BOUNDED_RECONNECT);
      await tick(CHALLENGE_PARK_MS + 3 * HOUR);
      // One refusal, then the probe's bounded retries: never an endless loop.
      expect(probe.mock.calls.length).toBeGreaterThan(2);
      expect(probe.mock.calls.length).toBeLessThanOrEqual(10);
      // A parked peer is never sent tokenless: it stops for a reload.
      expect(peer).not.toHaveBeenCalled();
      expectUnresolvedStop(probeStatus);
      expectUnresolvedStop(peerStatus);
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it('a probe stopped by an auth refusal releases parked peers to the terminal stop', async () => {
    const probe = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockRejectedValue(refusal(401));
    const peer = vi.fn<Join>().mockResolvedValue(ticket);
    open('board', probe, BOUNDED_RECONNECT);
    await tick();
    const { status: peerStatus } = open('peer', peer, BOUNDED_RECONNECT);
    await tick(CHALLENGE_PARK_MS);
    expect(probe).toHaveBeenCalledTimes(2);
    await tick(3 * CHALLENGE_PARK_MS);
    expect(peer).not.toHaveBeenCalled();
    expectUnresolvedStop(peerStatus);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('after the terminal stop a new channel joins without parking', async () => {
    const probe = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockRejectedValue(new TypeError('Failed to fetch'));
    open('presence', probe);
    await tick(CHALLENGE_PARK_MS + HOUR);
    const later = vi.fn<Join>().mockResolvedValue(ticket);
    open('later', later, BOUNDED_RECONNECT);
    await tick();
    expect(later).toHaveBeenCalledOnce();
  });

  it('a released peer joins again after unsubscribe and subscribe', async () => {
    const probe = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockRejectedValue(new TypeError('Failed to fetch'));
    open('presence', probe);
    await tick();
    const peer = vi.fn<Join>().mockResolvedValue(ticket);
    const { channel } = open('board', peer, BOUNDED_RECONNECT);
    await tick(CHALLENGE_PARK_MS + HOUR);
    expect(peer).not.toHaveBeenCalled();
    await channel.unsubscribe();
    channel.subscribe(vi.fn());
    await tick();
    expect(peer).toHaveBeenCalledOnce();
  });
});

describe('issued ticket validation', () => {
  it.each([
    ['an empty object', {}],
    ['a missing token', { endpoint: ticket.endpoint }],
    ['an empty token', { ...ticket, token: '' }],
    ['a non-URL endpoint', { ...ticket, endpoint: 'not a url' }],
    ['an http endpoint', { ...ticket, endpoint: 'https://example.com/c' }],
    ['an insecure remote endpoint', { ...ticket, endpoint: 'ws://evil.test' }],
  ])(
    'a probe answered with %s keeps peers parked',
    async (_name, malformed) => {
      const probe = vi
        .fn<Join>()
        .mockRejectedValueOnce(challenge())
        .mockResolvedValue(malformed as Ticket);
      const { status } = open('presence', probe);
      await tick();
      const peer = vi.fn<Join>().mockResolvedValue(ticket);
      open('board', peer, BOUNDED_RECONNECT);
      await tick(CHALLENGE_PARK_MS);
      expect(probe).toHaveBeenCalledTimes(2);
      expect(peer).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(
        'CHANNEL_ERROR',
        expect.objectContaining({
          message: expect.stringMatching(/realtime (ticket|endpoint)/i),
        })
      );
      expect(Socket.instances).toHaveLength(0);
    }
  );

  it('a solved-token join answered with an empty object keeps peers parked', async () => {
    const description = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockResolvedValue({} as Ticket);
    const other = vi.fn<Join>().mockResolvedValue(ticket);
    const { channel } = open('description', description, BOUNDED_RECONNECT);
    await tick();
    open('board', other, BOUNDED_RECONNECT);
    await tick();
    channel.resume({ turnstileToken: 'solved' });
    await tick();
    expect(description).toHaveBeenCalledTimes(2);
    expect(other).not.toHaveBeenCalled();
  });

  it('a valid ticket still wakes peers before its socket opens', async () => {
    const probe = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockResolvedValue(ticket);
    open('presence', probe);
    await tick();
    const peer = vi.fn<Join>().mockResolvedValue(ticket);
    open('board', peer, BOUNDED_RECONNECT);
    await tick(CHALLENGE_PARK_MS);
    expect(Socket.instances[0]?.readyState).toBe(0);
    expect(peer).toHaveBeenCalledOnce();
  });
});

describe('renewal ticket validation', () => {
  it.each([
    ['an empty object', {}],
    ['a missing token', { endpoint: ticket.endpoint }],
    ['an empty token', { ...ticket, token: '' }],
    ['a non-URL endpoint', { ...ticket, endpoint: 'not a url' }],
    ['an http endpoint', { ...ticket, endpoint: 'https://example.com/c' }],
    ['an insecure remote endpoint', { ...ticket, endpoint: 'ws://evil.test' }],
  ])(
    'a renewal answered with %s sends no token on the live socket and wakes no parked peer',
    async (_name, malformed) => {
      const join = vi
        .fn<Join>()
        .mockResolvedValueOnce(ticket)
        .mockResolvedValueOnce(malformed as Ticket)
        .mockResolvedValue(ticket);
      const { status } = open('board', join, BOUNDED_RECONNECT);
      await tick();
      const socket = Socket.instances[0]!;
      socket.open();
      await tick();
      // Another channel is refused and parks while this one is live.
      const peer = vi.fn<Join>().mockRejectedValueOnce(challenge());
      open('peer', peer, BOUNDED_RECONNECT);
      await tick();
      expect(peer).toHaveBeenCalledOnce();

      await tick(45_000);
      expect(join).toHaveBeenNthCalledWith(
        2,
        true,
        undefined,
        expect.anything()
      );
      expect(socket.sent.some((frame) => frame.includes('authenticate'))).toBe(
        false
      );
      const failure = status.mock.calls.find(
        ([state]) => state === 'CHANNEL_ERROR'
      )?.[1];
      expect(failure?.message).toMatch(
        /^(Invalid|Insecure) realtime (ticket|endpoint)$/
      );
      expect(describeRealtimeJoinFailure(failure).kind).toBe('endpoint');
      // Inside the park window: the renewal failure wakes nobody.
      await tick(60_000);
      expect(peer).toHaveBeenCalledOnce();
    }
  );
});
