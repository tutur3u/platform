import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type {
  BroadcastMessage,
  ChannelStatus,
  RealtimeChannel,
} from '../channels';
import { DocsDocumentProvider } from './docs-provider';

it('retains pending and offline changes until the room durably acknowledges them', async () => {
  vi.useFakeTimers();
  const listeners = new Map<string, (message: { payload: unknown }) => void>();
  const sent: BroadcastMessage[] = [];
  let status: (state: ChannelStatus) => void = () => {};
  const transport = {
    on(
      _type: string,
      { event }: { event: string },
      listener: (message: { payload: unknown }) => void
    ) {
      listeners.set(event, listener);
      return this;
    },
    subscribe(change: typeof status) {
      status = change;
      return this;
    },
    async send(frame: BroadcastMessage) {
      sent.push(frame);
    },
    async unsubscribe() {},
  };
  const local = new Y.Doc();
  const persisted = new Y.Doc();
  const report = vi.fn();
  const provider = new DocsDocumentProvider(
    local,
    transport as unknown as RealtimeChannel,
    report
  );
  const receive = (event: string, payload: unknown) =>
    listeners.get(event)?.({ payload });
  const connect = () => {
    status('SUBSCRIBED');
    receive('docs-snapshot', {
      cursor: 0,
      published: 0,
      update: Array.from(Y.encodeStateAsUpdate(persisted)),
    });
  };
  try {
    connect();
    local.getText('draft').insert(0, 'unsent');
    await vi.advanceTimersByTimeAsync(150);
    const first = sent.find((frame) => frame.event === 'docs-update');
    expect(first).toBeDefined();
    expect(report).toHaveBeenLastCalledWith('sending', true, true);
    status('CLOSED');
    local.getText('draft').insert(6, ' edit');
    expect(report).toHaveBeenLastCalledWith('offline', true, true);

    connect();
    await vi.advanceTimersByTimeAsync(150);
    const latest = sent.filter((frame) => frame.event === 'docs-update').at(-1);
    expect(latest).toBeDefined();
    const { id, update } = latest!.payload as { id: number; update: number[] };
    Y.applyUpdate(persisted, Uint8Array.from(update));
    expect(persisted.getText('draft').toString()).toBe('unsent edit');
    receive('docs-ack', { id, cursor: 1 });
    expect(report).toHaveBeenLastCalledWith('durable', true, false);
    receive('document-checkpoint', { status: 'saved', version: 1 });
    expect(report).toHaveBeenLastCalledWith('published', true, false);
  } finally {
    provider.destroy();
    local.destroy();
    persisted.destroy();
    vi.useRealTimers();
  }
});
