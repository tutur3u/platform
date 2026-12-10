// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSurfaceRealtimeClient } from './surface-realtime';

class Socket extends EventTarget {
  static OPEN = 1;
  static sockets: Socket[] = [];
  readyState = 0;
  send = vi.fn();
  constructor(readonly url: URL) {
    super();
    Socket.sockets.push(this);
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
    this.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({ type: 'presence', state: {} }),
      })
    );
  }
  close(code = 1000) {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent('close', { code }));
  }
}
const ticket = () =>
  Response.json({
    endpoint: 'wss://example.test/channels',
    token: 't',
    role: 'editor',
  });
const disposal: (() => unknown)[] = [];
function join(fetcher: typeof fetch) {
  const status = vi.fn();
  const client = createSurfaceRealtimeClient({ fetch: fetcher });
  const channel = client.channel('form-studio-123', {
    config: { private: true },
  });
  channel.subscribe(status);
  const close = () => client.removeChannel(channel);
  disposal.push(close);
  return { status, close, channel };
}
function visible(value: boolean) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: value ? 'visible' : 'hidden',
  });
  document.dispatchEvent(new Event('visibilitychange'));
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  vi.stubGlobal('WebSocket', Socket);
  Socket.sockets = [];
  visible(true);
});
afterEach(() => {
  disposal.splice(0).forEach((close) => close());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it.each([401, 403])(
  'stops on mint %s until a manual reload',
  async (statusCode) => {
    const mint = vi.fn(async () => Response.json({}, { status: statusCode }));
    const { status } = join(mint);
    await vi.advanceTimersByTimeAsync(180000);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenLastCalledWith('TIMED_OUT');
  }
);
it('pauses the remaining jitter delay while hidden', async () => {
  const mint = vi.fn(async () => Response.json({}, { status: 503 }));
  join(mint);
  await vi.advanceTimersByTimeAsync(100);
  visible(false);
  await vi.advanceTimersByTimeAsync(60000);
  expect(mint).toHaveBeenCalledTimes(1);
  visible(true);
  await vi.advanceTimersByTimeAsync(149);
  expect(mint).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(mint).toHaveBeenCalledTimes(2);
});
it('exhausts ten fast and three slow retries even when sockets briefly open', async () => {
  const mint = vi.fn(async () => ticket());
  const { status } = join(mint);
  for (let i = 0; i < 16; i++) {
    await vi.advanceTimersByTimeAsync(0);
    const socket = Socket.sockets.at(-1);
    if (socket?.readyState === 0) {
      socket.open();
      await vi.advanceTimersByTimeAsync(0);
      socket.close(1006);
    }
    await vi.advanceTimersByTimeAsync(60000);
  }
  expect(mint).toHaveBeenCalledTimes(14);
  expect(status).toHaveBeenLastCalledWith('TIMED_OUT');
});
it('aborts an unfinished ticket on deadline and aborts its successor on disposal', async () => {
  const signals: (AbortSignal | null | undefined)[] = [];
  const mint = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    signals.push(init?.signal);
    return new Promise<Response>(() => {});
  });
  const { close } = join(mint);
  await vi.advanceTimersByTimeAsync(15000);
  expect(signals[0]?.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(250);
  close();
  expect(signals[1]?.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
it.each([4003, 4409, 4503, 1008, 1009])(
  'makes close %s terminal',
  async (code) => {
    const mint = vi.fn(async () => ticket());
    const { status } = join(mint);
    await vi.advanceTimersByTimeAsync(0);
    Socket.sockets[0]!.open();
    await vi.advanceTimersByTimeAsync(0);
    Socket.sockets[0]!.close(code);
    await vi.advanceTimersByTimeAsync(60000);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenLastCalledWith('TIMED_OUT');
  }
);

it('aborts renewal and detaches the old socket on disposal', async () => {
  let refreshing: AbortSignal | null | undefined;
  const mint = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(ticket())
    .mockImplementation((_input, init) => {
      refreshing = init?.signal;
      return new Promise<Response>(() => {});
    });
  const { close, status } = join(mint);
  await vi.advanceTimersByTimeAsync(0);
  const socket = Socket.sockets[0]!;
  socket.open();
  await vi.advanceTimersByTimeAsync(45000);
  expect(refreshing?.aborted).toBe(false);
  await close();
  expect(refreshing?.aborted).toBe(true);
  expect(socket.readyState).toBe(3);
  socket.close(1006);
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(60000);
  expect(status.mock.calls).toEqual([['SUBSCRIBED']]);
  expect(vi.getTimerCount()).toBe(0);
});

it('caps bursts and encoded frame sizes on an admitted socket', async () => {
  const { channel } = join(vi.fn(async () => ticket()));
  await vi.advanceTimersByTimeAsync(0);
  const socket = Socket.sockets[0]!;
  socket.open();
  const message = {
    type: 'broadcast' as const,
    event: 'form:saved',
    payload: {},
  };
  await expect(
    channel.send({ ...message, payload: 'x'.repeat(65536) })
  ).rejects.toThrow();
  for (let index = 0; index < 60; index++) await channel.send(message);
  await expect(channel.send(message)).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(1000);
  await channel.send(message);
  expect(socket.send).toHaveBeenCalledTimes(61);
});

it('parks a challenge across surfaces and sends only one recovery probe', async () => {
  const mint = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ code: 'ABUSE_CHALLENGE_REQUIRED' }, { status: 403 })
    )
    .mockResolvedValueOnce(ticket())
    .mockResolvedValueOnce(ticket());
  join(mint);
  await vi.advanceTimersByTimeAsync(0);
  join(mint);
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(599999);
  expect(mint).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(15001);
  expect(Socket.sockets.length).toBe(2);
});

it('admits at most ten attempts in a rolling minute even with online events', async () => {
  const mint = vi.fn(async () => Response.json({}, { status: 503 }));
  join(mint);
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(1);
    window.dispatchEvent(new Event('online'));
  }
  expect(mint).toHaveBeenCalledTimes(10);
});
