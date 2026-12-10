import {
  channelServerFrameSchema,
  channelTopicSchema,
  type BroadcastMessage,
  type ChannelOptions,
  type ChannelStatus,
  type RealtimeJoin,
  type RealtimePresenceState,
} from '@tuturuuu/realtime/channels';
import { getInternalApiClient, type InternalApiClientOptions } from './client';
import { openSurfaceSession } from './surface-realtime-session';

/** Private v1 broadcast/presence subscription for forms, bill splits and standalone boards. */
class SurfaceChannel {
  private session?: ReturnType<typeof openSurfaceSession>;
  private presence: RealtimePresenceState = {};
  private broadcasts = new Map<string, (event: { payload: unknown }) => void>();
  private sync?: () => void;

  constructor(private mint: (signal: AbortSignal) => Promise<RealtimeJoin>) {}

  on<T>(
    type: 'broadcast',
    filter: { event: string },
    callback: (event: { payload: T }) => void
  ): this;
  on(type: 'presence', filter: { event: 'sync' }, callback: () => void): this;
  on(
    type: 'broadcast' | 'presence',
    filter: { event: string },
    callback: (event: { payload: never }) => void
  ) {
    if (type === 'presence') this.sync = callback as () => void;
    else
      this.broadcasts.set(
        filter.event,
        callback as (event: { payload: unknown }) => void
      );
    return this;
  }
  subscribe(status: (value: ChannelStatus) => void) {
    this.session ??= openSurfaceSession({
      mint: this.mint,
      status,
      frame: (raw) => {
        let value: unknown;
        try {
          value = JSON.parse(raw);
        } catch {
          return false;
        }
        const result = channelServerFrameSchema.safeParse(value);
        if (!result.success) return false;
        const message = result.data;
        if (message.type === 'presence') {
          this.presence = message.state;
          this.sync?.();
        } else
          this.broadcasts.get(message.event)?.({ payload: message.payload });
        return true;
      },
    });
    return this;
  }
  async send(message: BroadcastMessage) {
    this.session?.send(message);
  }
  async track(payload: Record<string, unknown>) {
    if (new TextEncoder().encode(JSON.stringify(payload)).length > 16384)
      throw new Error('Presence exceeds limit');
    this.session?.send({ type: 'track', payload });
  }
  async untrack() {
    this.session?.send({ type: 'untrack' });
  }
  presenceState<T = Record<string, unknown>>(): RealtimePresenceState<T> {
    return this.presence as RealtimePresenceState<T>;
  }
  async unsubscribe() {
    this.session?.close();
    this.session = undefined;
    this.presence = {};
  }
}

export function createSurfaceRealtimeClient(
  options?: InternalApiClientOptions
) {
  const api = getInternalApiClient(options);
  return {
    channel(topic: string, _options?: ChannelOptions) {
      channelTopicSchema.parse(topic);
      return new SurfaceChannel((signal) =>
        api.json<RealtimeJoin>('/api/v1/realtime/channels', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ topic }),
          signal,
        })
      );
    },
    removeChannel(channel: SurfaceChannel) {
      return channel.unsubscribe();
    },
  };
}
