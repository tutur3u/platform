import { DurableObject } from 'cloudflare:workers';
import worker, {
  ChatConversationRoom as ConversationRoom,
  ChatInboxRoom as InboxRoom,
} from '../../../src/worker';

type WorkerEnv = Parameters<typeof worker.fetch>[1];

/** The same rooms, with a foreground report that counts for seconds. */
export class ChatInboxRoom extends InboxRoom {
  protected override readonly frontMs = 5_000;
}

class ShortConversationRoom extends ConversationRoom {
  protected override readonly frontMs = 30_000;
}

/**
 * The local runtime does not put rooms to sleep. `/fixture/wake` does what
 * waking does: a new room object with the same connections and storage.
 */
export class ChatConversationRoom extends DurableObject<WorkerEnv> {
  private room = this.start();

  private start() {
    return new ShortConversationRoom(this.ctx, this.env);
  }

  override fetch(request: Request) {
    if (new URL(request.url).pathname === '/fixture/wake') {
      this.room = this.start();
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return this.room.fetch(request);
  }

  override alarm() {
    return this.room.alarm();
  }

  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (data === 'fixture:late-typing') {
      ws.close(4003, 'removed');
      return this.room.webSocketMessage(ws, '{"t":"typing","on":true}');
    }
    return this.room.webSocketMessage(ws, data);
  }

  override webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean
  ) {
    return this.room.webSocketClose(ws, code, reason, wasClean);
  }

  override webSocketError(ws: WebSocket) {
    return this.room.webSocketError(ws);
  }
}

export default {
  fetch(request: Request, env: WorkerEnv) {
    const url = new URL(request.url);
    if (url.pathname === '/fixture/wake') {
      const namespace = env.CONVERSATION;
      return namespace
        .get(namespace.idFromName(url.searchParams.get('room') ?? ''))
        .fetch('https://room/fixture/wake');
    }
    return worker.fetch(request, env);
  },
};
