import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WhiteboardTransportHandlers } from '../adapters';
import { expectTransportContract } from '../testing/contracts';
import { makeElement } from '../testing/fixtures';
import {
  type BroadcastChannelLike,
  type BroadcastClientLike,
  createRealtimeWhiteboardTransport,
} from './transport';

type Listener = (message: { payload: unknown }) => void;

class FakeChannel implements BroadcastChannelLike {
  listeners = new Map<string, Listener>();
  statusCallback: ((status: string) => void) | null = null;
  sent: { event: string; payload: unknown }[] = [];
  removed = false;

  constructor(
    readonly topic: string,
    private bus: Map<string, FakeChannel[]>
  ) {
    bus.set(topic, [...(bus.get(topic) ?? []), this]);
  }

  on(_type: 'broadcast', filter: { event: string }, callback: Listener) {
    this.listeners.set(filter.event, callback);
    return this;
  }

  subscribe(callback: (status: string) => void) {
    this.statusCallback = callback;
    callback('SUBSCRIBED');
  }

  sendHook: (() => Promise<unknown>) | null = null;

  send(message: { event: string; payload: unknown }) {
    this.sent.push({ event: message.event, payload: message.payload });
    const hooked = this.sendHook?.();
    for (const peer of this.bus.get(this.topic) ?? []) {
      if (peer !== this && !peer.removed) {
        peer.listeners.get(message.event)?.({ payload: message.payload });
      }
    }
    return hooked;
  }
}

function createFakeClient(bus = new Map<string, FakeChannel[]>()) {
  const channels: FakeChannel[] = [];
  const client: BroadcastClientLike<FakeChannel> = {
    channel(topic) {
      const channel = new FakeChannel(topic, bus);
      channels.push(channel);
      return channel;
    },
    removeChannel(channel) {
      channel.removed = true;
    },
  };
  return { client, channels, bus };
}

const handlers = (
  overrides: Partial<WhiteboardTransportHandlers> = {}
): WhiteboardTransportHandlers => ({
  user: { id: 'me', displayName: 'Me' },
  onStatus: vi.fn(),
  onElementChanges: vi.fn(),
  onCursor: vi.fn(),
  onSelection: vi.fn(),
  ...overrides,
});

describe('createRealtimeWhiteboardTransport', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('satisfies the transport contract between two clients on one board', async () => {
    const bus = new Map<string, FakeChannel[]>();
    const make = () =>
      createRealtimeWhiteboardTransport({
        channelName: 'board-1',
        createClient: () => createFakeClient(bus).client,
      });

    await expectTransportContract(make(), make(), async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
  });

  it('delivers committed scenes and uses a refresh hint when the encoded scene exceeds the channel limit', async () => {
    const { client, bus } = createFakeClient();
    const sender = createRealtimeWhiteboardTransport({
      channelName: 'board',
      createClient: () => client,
    });
    const peer = createRealtimeWhiteboardTransport({
      channelName: 'board',
      createClient: () => createFakeClient(bus).client,
    });
    const onCommit = vi.fn();
    sender.connect(handlers());
    peer.connect(handlers({ onCommit }));
    const commit = {
      kind: 'scene' as const,
      baseRevision: 'r1',
      revision: 'r2',
      snapshot: { elements: [makeElement('one')] },
    };
    await sender.sendCommit?.(commit);
    expect(onCommit).toHaveBeenCalledWith(commit);
    await sender.sendCommit?.({
      ...commit,
      snapshot: { elements: [makeElement('字'.repeat(24_000))] },
    });
    expect(onCommit).toHaveBeenLastCalledWith({
      kind: 'refresh',
      baseRevision: 'r1',
      revision: 'r2',
    });
  });
  it('uses one socket for scene, cursor and selection, and disposes immediately', () => {
    const { client, channels } = createFakeClient();
    const disconnect = createRealtimeWhiteboardTransport({
      channelName: 'board',
      createClient: () => client,
    }).connect(handlers());
    expect(channels).toHaveLength(1);
    expect([...channels[0]!.listeners.keys()].sort()).toEqual([
      'cursor-move',
      'element-changes',
      'scene-saved',
      'selection-change',
    ]);
    disconnect();
    expect(channels[0]!.removed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('drops sends while disconnected instead of throwing', async () => {
    const { client } = createFakeClient();
    const transport = createRealtimeWhiteboardTransport({
      channelName: 'b',
      createClient: () => client,
    });

    await expect(
      transport.sendElementChanges({
        senderId: 'me',
        changes: [{ element: makeElement('a'), type: 'insert' }],
        timestamp: 1,
      })
    ).resolves.toBeUndefined();
  });

  it('turns a throwing handler into an error status', () => {
    const onStatus = vi.fn();
    const { client, channels } = createFakeClient();

    createRealtimeWhiteboardTransport({
      channelName: 'b',
      createClient: () => client,
    }).connect(
      handlers({
        onStatus,
        onCursor: () => {
          throw new Error('boom');
        },
      })
    );

    channels[0]?.listeners.get('cursor-move')?.({ payload: {} });

    expect(onStatus).toHaveBeenLastCalledWith(
      'error',
      expect.any(Error),
      'cursors'
    );
  });

  it('tags errors thrown by a handler with the channel it arrived on', () => {
    const onStatus = vi.fn();
    const { client, channels } = createFakeClient();

    createRealtimeWhiteboardTransport({
      channelName: 'b',
      createClient: () => client,
    }).connect(
      handlers({
        onStatus,
        onElementChanges: () => {
          throw new Error('boom');
        },
      })
    );

    channels[0]?.listeners.get('element-changes')?.({ payload: {} });

    expect(onStatus).toHaveBeenLastCalledWith(
      'error',
      expect.any(Error),
      'elements'
    );
  });

  it('refuses a second consumer while the first is attached', () => {
    const { client, channels } = createFakeClient();
    const transport = createRealtimeWhiteboardTransport({
      channelName: 'b',
      createClient: () => client,
    });
    const first = handlers();

    transport.connect(first);

    expect(() => transport.connect(handlers())).toThrow(
      /already has an active consumer/
    );
    expect(channels.every((c) => !c.removed)).toBe(true);
  });

  it('delivers nothing to a consumer from the moment it disconnects', () => {
    const { client, channels } = createFakeClient();
    const transport = createRealtimeWhiteboardTransport({
      channelName: 'b',
      createClient: () => client,
    });
    const consumer = handlers();

    const disconnect = transport.connect(consumer);
    const statusCallsWhileConnected = vi.mocked(consumer.onStatus).mock.calls
      .length;
    disconnect();

    channels[0]!.listeners.get('element-changes')?.({ payload: {} });
    channels[0]!.listeners.get('cursor-move')?.({ payload: {} });
    channels[0]!.listeners.get('selection-change')?.({ payload: {} });
    channels[0]!.statusCallback?.('CHANNEL_ERROR');

    expect(consumer.onElementChanges).not.toHaveBeenCalled();
    expect(consumer.onCursor).not.toHaveBeenCalled();
    expect(consumer.onSelection).not.toHaveBeenCalled();
    expect(consumer.onStatus).toHaveBeenCalledTimes(statusCallsWhileConnected);
  });

  it('still names the departing user in departure messages', async () => {
    const { client, channels } = createFakeClient();
    const transport = createRealtimeWhiteboardTransport({
      channelName: 'b',
      createClient: () => client,
    });

    transport.connect(handlers({ user: { id: 'zed', displayName: 'Zed' } }))();
    await vi.advanceTimersByTimeAsync(150);

    expect(channels[0]!.sent[0]?.payload).toMatchObject({
      user: { id: 'zed' },
    });
  });

  it('closes the channels without an unhandled rejection when a departure fails', async () => {
    const { client, channels } = createFakeClient();
    const transport = createRealtimeWhiteboardTransport({
      channelName: 'b',
      createClient: () => client,
    });

    const disconnect = transport.connect(handlers());
    channels[0]!.sendHook = () => Promise.reject(new Error('gone'));
    disconnect();
    await vi.advanceTimersByTimeAsync(150);

    expect(channels.every((c) => c.removed)).toBe(true);
  });
});
