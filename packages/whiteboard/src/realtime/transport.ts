import type {
  WhiteboardCommit,
  WhiteboardChannelKind,
  WhiteboardTransport,
} from '../adapters';

/** The slice of a realtime broadcast channel the transport depends on. */
export interface BroadcastChannelLike {
  on(
    type: 'broadcast',
    filter: { event: string },
    callback: (message: { payload: any }) => void
  ): BroadcastChannelLike;
  subscribe(callback: (status: string) => void): unknown;
  send(message: {
    type: 'broadcast';
    event: string;
    payload: unknown;
  }): Promise<unknown> | unknown;
}

export interface BroadcastClientLike<
  TChannel extends BroadcastChannelLike = BroadcastChannelLike,
> {
  channel(
    topic: string,
    options: { config: { broadcast: { self: boolean } } }
  ): TChannel;
  removeChannel(channel: TChannel): unknown;
}

export interface RealtimeWhiteboardTransportOptions<
  TChannel extends BroadcastChannelLike,
> {
  channelName: string;
  createClient: () => BroadcastClientLike<TChannel>;
}

/** All scene events share the board's authorized elements topic. */
export function createRealtimeWhiteboardTransport<
  TChannel extends BroadcastChannelLike,
>({
  channelName,
  createClient,
}: RealtimeWhiteboardTransportOptions<TChannel>): WhiteboardTransport {
  let active: TChannel | undefined;
  async function send(event: string, payload: unknown) {
    await active?.send({ type: 'broadcast', event, payload });
  }
  return {
    connect(handlers) {
      if (active)
        throw new Error('Whiteboard transport already has an active consumer');
      const client = createClient();
      const channel = client.channel(`${channelName}-elements`, {
        config: { broadcast: { self: false } },
      });
      active = channel;
      let joined = false;
      function listen<T>(
        event: string,
        kind: WhiteboardChannelKind,
        receive: (payload: T) => void
      ) {
        channel.on('broadcast', { event }, ({ payload }) => {
          if (active !== channel) return;
          try {
            receive(payload);
          } catch (error) {
            handlers.onStatus(
              'error',
              error instanceof Error ? error : new Error(String(error)),
              kind
            );
          }
        });
      }
      listen('element-changes', 'elements', handlers.onElementChanges);
      listen<WhiteboardCommit>('scene-saved', 'elements', (commit) =>
        handlers.onCommit?.(commit)
      );
      listen('cursor-move', 'cursors', handlers.onCursor);
      listen('selection-change', 'cursors', handlers.onSelection);
      handlers.onStatus('connecting');
      channel.subscribe((status) => {
        if (active !== channel) return;
        joined = status === 'SUBSCRIBED';
        if (status === 'TIMED_OUT') handlers.onStatus('stopped');
        else handlers.onStatus(joined ? 'connected' : 'disconnected');
      });
      return () => {
        if (active !== channel) return;
        if (joined) {
          void send('cursor-move', {
            x: -1000,
            y: -1000,
            user: handlers.user,
          }).catch(() => {});
          void send('selection-change', {
            senderId: handlers.user.id,
            selectedElementIds: {},
            timestamp: Date.now(),
          }).catch(() => {});
        }
        active = undefined;
        void client.removeChannel(channel);
      };
    },
    sendElementChanges: (batch) => send('element-changes', batch),
    sendCommit: (commit) => {
      // Large boards notify peers to fetch through their existing snapshot query.
      const event = 'scene-saved';
      const bytes = new TextEncoder().encode(
        JSON.stringify({ type: 'broadcast', event, payload: commit })
      ).length;
      return send(
        event,
        bytes <= 65536
          ? commit
          : {
              kind: 'refresh',
              baseRevision: commit.baseRevision,
              revision: commit.revision,
            }
      );
    },
    sendCursor: (cursor) => send('cursor-move', cursor),
    sendSelection: (selection) => send('selection-change', selection),
  };
}
