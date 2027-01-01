import { DurableObject } from 'cloudflare:workers';
import worker, {
  ChatConversationRoom as ConversationRoom,
  ChatInboxRoom as InboxRoom,
} from '../../../src/worker';

type WorkerEnv = Parameters<typeof worker.fetch>[1];

/** The same rooms, with a foreground report that counts for seconds. */
export class ChatInboxRoom extends InboxRoom {
  protected override readonly frontMs = 5_000;

  /** `/fixture/stored`: whose time is stored, and when the room wakes next. */
  override async fetch(request: Request) {
    if (new URL(request.url).pathname !== '/fixture/stored')
      return super.fetch(request);
    const users = this.ctx.storage.sql
      .exec<{ user_id: string }>('SELECT user_id FROM chat_front')
      .toArray()
      .map((row) => row.user_id);
    return Response.json({ alarm: await this.ctx.storage.getAlarm(), users });
  }
}

class ShortConversationRoom extends ConversationRoom {
  protected override readonly frontMs = 30_000;
  /** Two changes per event in a room of 101 connections. */
  protected override readonly presenceSends = 210;
  /** The most changes the room took up without a pause. */
  most = 0;
  private inOneGo = 0;

  protected override frontFrame(
    ...args: Parameters<ConversationRoom['frontFrame']>
  ) {
    if (this.inOneGo === 0)
      queueMicrotask(() => {
        this.inOneGo = 0;
      });
    this.inOneGo += 1;
    this.most = Math.max(this.most, this.inOneGo);
    return super.frontFrame(...args);
  }
}

/**
 * The local runtime puts a room to sleep only after about ten quiet seconds.
 * `/fixture/wake` does what waking does: a new room object with the same
 * connections and storage.
 */
export class ChatConversationRoom extends DurableObject<WorkerEnv> {
  private room = this.start();

  private start() {
    return new ShortConversationRoom(this.ctx, this.env);
  }

  override fetch(request: Request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/fixture/wake') {
      this.room = this.start();
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (pathname === '/fixture/most')
      return Promise.resolve(Response.json(this.room.most));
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
    if (url.pathname.startsWith('/fixture/')) {
      const name = url.searchParams.get('room') ?? '';
      const namespace = name.includes(':') ? env.CONVERSATION : env.INBOX;
      return namespace
        .get(namespace.idFromName(name))
        .fetch(`https://room${url.pathname}`);
    }
    return worker.fetch(request, env);
  },
};
