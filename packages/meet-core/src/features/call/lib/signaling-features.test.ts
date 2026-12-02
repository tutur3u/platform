import { afterEach, expect, it, vi } from 'vitest';
import { MeetSignaling } from './signaling';

class Socket extends EventTarget {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 0;
  constructor() {
    super();
    Socket.instances.push(this);
  }
  send() {}
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  close() {
    this.readyState = 2;
  }
  closed(code: number) {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event('close'), { code }));
  }
  settings(features?: string[]) {
    this.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'room.settings',
          settings: {},
          ...(features ? { features } : {}),
        }),
      })
    );
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Socket.instances = [];
});

it('trusts only the current socket for what its room supports', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Socket);
  const signaling = new MeetSignaling({
    resolveUrl: () => 'ws://test',
    onMessage: vi.fn(),
    onStatusChange: vi.fn(),
    onReconnected: vi.fn(),
  });
  signaling.connect();
  await Promise.resolve();
  const first = Socket.instances[0]!;
  first.open();
  expect(signaling.supports('reactionEmoji')).toBe(false);
  first.settings(['reactionEmoji']);
  expect(signaling.supports('reactionEmoji')).toBe(true);

  // A reconnect may reach an older room: nothing is supported until it says.
  first.closed(1006);
  expect(signaling.supports('reactionEmoji')).toBe(false);
  await vi.advanceTimersByTimeAsync(30_000);
  const next = Socket.instances.at(-1)!;
  expect(next).not.toBe(first);
  next.open();
  expect(signaling.supports('reactionEmoji')).toBe(false);
  next.settings();
  expect(signaling.supports('reactionEmoji')).toBe(false);
  next.settings(['reactionEmoji']);
  expect(signaling.supports('reactionEmoji')).toBe(true);
  signaling.close();
});
