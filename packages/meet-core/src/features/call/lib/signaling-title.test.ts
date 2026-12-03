import { afterEach, expect, it, vi } from 'vitest';
import { createRoomActions } from './room-actions';
import { MeetSignaling } from './signaling';

class Socket extends EventTarget {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 0;
  sent: Array<{ type: string; title?: string; requestId?: string }> = [];
  constructor() {
    super();
    Socket.instances.push(this);
  }
  send(raw: string) {
    this.sent.push(JSON.parse(raw));
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
    this.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'ready',
          userId: 'self',
          admission: 'admitted',
        }),
      })
    );
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event('close'), { code: 1000 }));
  }
  ack() {
    const request = this.sent.at(-1)!;
    this.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'room.title.changed',
          title: request.title,
          requestId: request.requestId,
        }),
      })
    );
  }
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Socket.instances = [];
});
it('retains the latest persisted title until reconnect and retries a dropped acknowledgement', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Socket);
  const signaling = new MeetSignaling({
    resolveUrl: () => 'ws://test',
    onMessage: vi.fn(),
  });
  signaling.connect();
  await Promise.resolve();
  signaling.announceTitle('Before reconnect');
  signaling.announceTitle('Latest title');
  const first = Socket.instances[0]!;
  expect(first.sent).toHaveLength(0);
  first.open();
  expect(first.sent[0]?.title).toBe('Latest title');
  // A dropped acknowledgement retries the latest title, never an older update.
  signaling.announceTitle('Newer title');
  await vi.advanceTimersByTimeAsync(16_000);
  expect(first.sent.at(-1)?.title).toBe('Newer title');
  first.ack();
  await Promise.resolve();
  await Promise.resolve();
  const count = first.sent.length;
  await vi.advanceTimersByTimeAsync(20_000);
  expect(first.sent).toHaveLength(count);
  signaling.close();
});
it('does not replay a pending title after deliberately leaving', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Socket);
  const signaling = new MeetSignaling({
    resolveUrl: () => 'ws://test',
    onMessage: vi.fn(),
  });
  signaling.connect();
  await Promise.resolve();
  const socket = Socket.instances[0]!;
  socket.open();
  signaling.announceTitle('Pending');
  signaling.close();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(socket.sent).toHaveLength(1);
});

it('replays a persisted title after the socket drops before acknowledgement', async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.stubGlobal('WebSocket', Socket);
  const signaling = new MeetSignaling({
    resolveUrl: () => 'ws://test',
    onMessage: vi.fn(),
  });
  signaling.connect();
  await Promise.resolve();
  const first = Socket.instances[0]!;
  first.open();
  signaling.announceTitle('Persisted title');
  first.readyState = 3;
  first.dispatchEvent(Object.assign(new Event('close'), { code: 1006 }));
  // Reconnect before the unopened socket's 10-second handshake timeout.
  await vi.advanceTimersByTimeAsync(1000);
  const replacement = Socket.instances.at(-1)!;
  expect(replacement).not.toBe(first);
  replacement.open();
  expect(replacement.sent[0]?.title).toBe('Persisted title');
  replacement.ack();
  await Promise.resolve();
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(replacement.sent).toHaveLength(1);
  signaling.close();
});

it('does not retry a permanent title rejection', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Socket);
  const signaling = new MeetSignaling({
    resolveUrl: () => 'ws://test',
    onMessage: vi.fn(),
  });
  signaling.connect();
  await Promise.resolve();
  const socket = Socket.instances[0]!;
  socket.open();
  signaling.announceTitle('Rejected title');
  socket.dispatchEvent(
    new MessageEvent('message', {
      data: JSON.stringify({
        type: 'error',
        error: 'host_required',
        requestId: socket.sent[0]!.requestId,
      }),
    })
  );
  await vi.advanceTimersByTimeAsync(30_000);
  expect(socket.sent).toHaveLength(1);
  signaling.announceTitle('New title');
  expect(socket.sent.at(-1)?.title).toBe('New title');
  socket.ack();
  signaling.close();
});

it('marks a request that timed out on its own, unlike a connection failure', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Socket);
  const signaling = new MeetSignaling({
    resolveUrl: () => 'ws://test',
    onMessage: vi.fn(),
  });
  signaling.connect();
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(0);
  Socket.instances[0]!.open();
  const request = signaling.request({ type: 'media.quality.read' });
  const caught = request.catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(15_000);
  const error = (await caught) as Error & { requestTimedOut?: boolean };
  expect(error.message).toBe('signaling_timeout');
  expect(error.requestTimedOut).toBe(true);
  signaling.close?.();
});

it('settles room admin actions from matching Worker replies', async () => {
  vi.stubGlobal('WebSocket', Socket);
  const signaling = new MeetSignaling({
    resolveUrl: () => 'ws://test',
    onMessage: vi.fn(),
  });
  signaling.connect();
  await Promise.resolve();
  const socket = Socket.instances[0]!;
  socket.open();
  const actions = createRoomActions({ current: signaling });
  const reply = (type: string, fields: Record<string, unknown>) => {
    const request = socket.sent.at(-1);
    expect(request?.type).toBe('participant.roomAdmin');
    expect(request?.requestId).toEqual(expect.any(String));
    socket.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({
          type,
          requestId: request?.requestId,
          ...fields,
        }),
      })
    );
  };
  try {
    const grant = actions.setRoomAdmin('other', true);
    reply('participant.roomAdmin', {
      admin: true,
      by: 'self',
      userId: 'other',
    });
    await expect(grant).resolves.toBeUndefined();
    const refusal = actions.setRoomAdmin('other', false);
    reply('error', { error: 'permission_denied' });
    await expect(refusal).rejects.toThrow('permission_denied');
  } finally {
    signaling.close();
  }
  await expect(actions.setRoomAdmin('other', true)).rejects.toThrow(
    'signaling_closed'
  );
});
