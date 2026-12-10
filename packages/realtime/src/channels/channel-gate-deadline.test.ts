import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHALLENGE_PARK_MS,
  resetRealtimeChallengeGate,
} from './challenge-gate';
import {
  BOUNDED_RECONNECT,
  REALTIME_JOIN_TIMEOUT_MS,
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
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

let channels: RealtimeChannel[] = [];
function board(topic: string, join: Join) {
  const status = vi.fn();
  const channel = new RealtimeChannel(topic, BOUNDED_RECONNECT, join).subscribe(
    status
  );
  channels.push(channel);
  return { channel, status };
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

describe('challenge gate evidence', () => {
  it('a ticket issued for a solved token wakes parked channels even if its socket never opens', async () => {
    const description = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockResolvedValue(ticket);
    const other = vi.fn<Join>().mockResolvedValue(ticket);
    const { channel } = board('description', description);
    await tick();
    board('board', other);
    await tick();
    expect(other).not.toHaveBeenCalled();
    channel.resume({ turnstileToken: 'solved' });
    await tick();
    // The parked board wakes on the ticket, before the socket times out.
    expect(other).toHaveBeenCalledOnce();
    await tick(10_001);
    expect(other).toHaveBeenCalledOnce();
  });

  it('keeps new tokenless joins parked while the window-end probe is in flight', async () => {
    let answer!: (error: Error) => void;
    const probe = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            answer = reject;
          })
      );
    const fresh = vi.fn<Join>().mockRejectedValue(challenge());
    board('board', probe);
    await tick(CHALLENGE_PARK_MS);
    expect(probe).toHaveBeenCalledTimes(2);
    board('fresh 1', fresh);
    board('fresh 2', fresh);
    await tick();
    answer(challenge());
    await tick();
    expect(fresh).not.toHaveBeenCalled();
  });

  it('an inconclusive probe failure keeps peers parked and the probe retries', async () => {
    const probe = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValue(challenge());
    const peer = vi.fn<Join>().mockRejectedValue(challenge());
    board('board', probe);
    await tick();
    board('peer', peer);
    await tick(CHALLENGE_PARK_MS);
    expect(probe).toHaveBeenCalledTimes(2);
    // The probe's own backoff re-asks; the peer stays parked meanwhile.
    await tick(1_000);
    expect(probe).toHaveBeenCalledTimes(3);
    expect(peer).not.toHaveBeenCalled();
  });

  it('a probe that gives up without a verdict opens a new window instead of waking peers', async () => {
    const probe = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockRejectedValue(refusal(401));
    const peer = vi.fn<Join>().mockResolvedValue(ticket);
    board('board', probe);
    await tick();
    board('peer', peer);
    await tick(CHALLENGE_PARK_MS);
    expect(probe).toHaveBeenCalledTimes(2);
    await tick(CHALLENGE_PARK_MS - 1);
    expect(peer).not.toHaveBeenCalled();
    // The next window's probe is the peer.
    await tick(1);
    expect(peer).toHaveBeenCalledOnce();
  });

  it('a probe whose ticket is issued wakes peers before its socket opens', async () => {
    const probe = vi
      .fn<Join>()
      .mockRejectedValueOnce(challenge())
      .mockResolvedValue(ticket);
    const peer = vi.fn<Join>().mockResolvedValue(ticket);
    board('board', probe);
    await tick();
    board('peer', peer);
    await tick(CHALLENGE_PARK_MS);
    expect(peer).toHaveBeenCalledOnce();
  });
});

describe('ticket request deadline', () => {
  it('aborts the pending ticket request at the deadline', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const join = vi
      .fn<Join>()
      .mockImplementation((_renewal, _token, signal) => {
        signals.push(signal);
        return new Promise(() => {});
      });
    const { status } = board('board', join);
    await tick(REALTIME_JOIN_TIMEOUT_MS);
    expect(signals[0]?.aborted).toBe(true);
    expect(status).toHaveBeenCalledWith(
      'CHANNEL_ERROR',
      expect.objectContaining({ message: 'Realtime join timed out' })
    );
  });

  it('unsubscribe aborts the pending request and clears its deadline', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const join = vi
      .fn<Join>()
      .mockImplementation((_renewal, _token, signal) => {
        signals.push(signal);
        return new Promise(() => {});
      });
    const { channel } = board('board', join);
    await tick();
    await channel.unsubscribe();
    expect(signals[0]?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a stalled renewal fails at the deadline and aborts its request', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const join = vi
      .fn<Join>()
      .mockResolvedValueOnce(ticket)
      .mockImplementation((_renewal, _token, signal) => {
        signals.push(signal);
        return new Promise(() => {});
      });
    const { status } = board('board', join);
    await tick();
    Socket.instances[0]!.open();
    await tick(45_000 + REALTIME_JOIN_TIMEOUT_MS);
    expect(join).toHaveBeenNthCalledWith(2, true, undefined, signals[0]);
    expect(signals[0]?.aborted).toBe(true);
    expect(status).toHaveBeenCalledWith(
      'CHANNEL_ERROR',
      expect.objectContaining({ message: 'Realtime join timed out' })
    );
  });
});

describe('renewal refusals', () => {
  it.each([401, 403])(
    'a %s on renewal stops a channel with stopOnAuthRefusal without another join',
    async (code) => {
      const join = vi
        .fn<Join>()
        .mockResolvedValueOnce(ticket)
        .mockRejectedValue(refusal(code));
      board('board', join);
      await tick();
      Socket.instances[0]!.open();
      await tick(45_000);
      await tick(HOUR);
      expect(join).toHaveBeenCalledTimes(2);
    }
  );

  it('a 503 on renewal still reconnects', async () => {
    const join = vi
      .fn<Join>()
      .mockResolvedValueOnce(ticket)
      .mockRejectedValueOnce(refusal(503))
      .mockResolvedValue(ticket);
    board('board', join);
    await tick();
    Socket.instances[0]!.open();
    await tick(45_000);
    await tick(1_000);
    expect(join).toHaveBeenCalledTimes(3);
  });
});
