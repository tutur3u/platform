import type { ChatRealtimeEvent } from '@tuturuuu/realtime/chat';
import {
  chatRealtimeBodyDigest,
  chatRealtimeDigestsEqual,
  type ChatRealtimeSubscribeTicket,
  verifyChatRealtimeTicket,
} from '@tuturuuu/realtime/chat/ticket';
import { CLOSE, json, ROOM_TICKET_HEADER } from '../../../src/protocol';
import type { ChatRoom } from '../../../src/room';
import worker, {
  ChatConversationRoom,
  ChatInboxRoom,
} from '../../../src/worker';

type ProbeEnv = Parameters<typeof worker.fetch>[1] & { PROBE_UNTIL: string };

/** The only people, workspaces and conversations this Worker accepts. */
const INVENTED = /^00000000-0000-4000-8000-[0-9a-f]{12}$/u;

function isOver(env: unknown) {
  return !(Date.now() < Date.parse((env as ProbeEnv).PROBE_UNTIL));
}

/** True when a room request names invented people and rooms only. */
async function isInvented(request: Request) {
  const ids: (string | null | undefined)[] = [];
  const { pathname } = new URL(request.url);
  if (pathname === '/connect') {
    const ticket = JSON.parse(
      request.headers.get(ROOM_TICKET_HEADER) ?? '{}'
    ) as Partial<ChatRealtimeSubscribeTicket>;
    ids.push(ticket.wsId, ticket.userId, ticket.conversationId ?? ticket.wsId);
  }
  if (pathname === '/publish') {
    const event = await request.clone().json<ChatRealtimeEvent>();
    ids.push(event.wsId, event.conversationId ?? event.wsId);
    ids.push(event.actorUserId ?? event.wsId);
    if ('userId' in event) ids.push(event.userId);
    if (event.audience.scope === 'users') ids.push(...event.audience.userIds);
  }
  return ids.length > 0 && ids.every((id) => INVENTED.test(id ?? ''));
}

/** Chat's own room, which also notes when it was started and woken. */
// biome-ignore lint/suspicious/noExplicitAny: TypeScript asks this of mixins.
function probed<T extends abstract new (...args: any[]) => ChatRoom>(Room: T) {
  abstract class Probe extends Room {
    private erased = false;

    // biome-ignore lint/suspicious/noExplicitAny: as above.
    constructor(...args: any[]) {
      super(...args);
      this.ctx.storage.sql.exec(
        'CREATE TABLE IF NOT EXISTS probe_log (at INTEGER NOT NULL, kind TEXT NOT NULL)'
      );
      this.note('start');
    }

    private note(kind: 'start' | 'alarm') {
      this.ctx.storage.sql.exec(
        'INSERT INTO probe_log (at, kind) VALUES (?, ?)',
        Date.now(),
        kind
      );
    }

    /** Closes every connection and deletes all that is stored, alarm included. */
    private async erase() {
      this.erased = true;
      this.closeAll(CLOSE.stopped, 'erased');
      await this.ctx.storage.deleteAll();
      const tables = this.ctx.storage.sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
        .toArray()
        .filter(({ name }) => !/^(_cf_|sqlite_)/u.test(name)).length;
      return json({ alarm: await this.ctx.storage.getAlarm(), tables });
    }

    override async fetch(request: Request) {
      const { pathname } = new URL(request.url);
      if (pathname === '/probe/erase') return this.erase();
      if (isOver(this.env)) await this.erase();
      if (this.erased) return json({ error: 'over' }, 410);
      if (pathname === '/probe/log') {
        const log = this.ctx.storage.sql
          .exec<{ at: number; kind: string }>(
            'SELECT at, kind FROM probe_log ORDER BY rowid'
          )
          .toArray();
        const front = this.ctx.storage.sql
          .exec<{ until: number; user_id: string }>(
            'SELECT until, user_id FROM chat_front ORDER BY until'
          )
          .toArray();
        return json({
          alarm: await this.ctx.storage.getAlarm(),
          front,
          log,
          now: Date.now(),
          sockets: this.ctx.getWebSockets().length,
        });
      }
      if (!(await isInvented(request)))
        return json({ error: 'Invented people only' }, 403);
      return super.fetch(request);
    }

    override async alarm() {
      if (this.erased) return;
      if (isOver(this.env)) {
        await this.erase();
        return;
      }
      this.note('alarm');
      await super.alarm();
    }

    override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
      if (!this.erased) await super.webSocketMessage(ws, data);
    }

    override async webSocketClose(
      ws: WebSocket,
      code: number,
      reason: string,
      wasClean: boolean
    ) {
      if (this.erased) ws.close(CLOSE.stopped, 'erased');
      else await super.webSocketClose(ws, code, reason, wasClean);
    }

    override async webSocketError(ws: WebSocket) {
      if (!this.erased) await super.webSocketError(ws);
    }
  }
  return Probe;
}

export class ProbeInboxRoom extends probed(ChatInboxRoom) {}
export class ProbeConversationRoom extends probed(ChatConversationRoom) {}

/** `/probe/log` and `/probe/erase` for one room, signed for this exact path. */
async function control(request: Request, env: ProbeEnv, url: URL) {
  const token = request.headers.get('authorization')?.replace(/^Bearer /u, '');
  const ticket = await verifyChatRealtimeTicket(token ?? '', [
    env.CHAT_REALTIME_TOKEN_SECRET,
  ]);
  const digest = await chatRealtimeBodyDigest(url.pathname + url.search);
  if (
    ticket?.kind !== 'publish' ||
    !chatRealtimeDigestsEqual(digest, ticket.bodySha256)
  )
    return json({ error: 'Unauthorized' }, 401);
  const name = url.searchParams.get('room') ?? '';
  const ids = name.split(':');
  if (ids.length > 2 || !ids.every((id) => INVENTED.test(id)))
    return json({ error: 'Invented rooms only' }, 403);
  const namespace = ids.length === 2 ? env.CONVERSATION : env.INBOX;
  return namespace
    .get(namespace.idFromName(name))
    .fetch(`https://room${url.pathname}`);
}

export default {
  fetch(request: Request, env: ProbeEnv) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/probe/')) return control(request, env, url);
    if (isOver(env)) return json({ error: 'over' }, 410);
    return worker.fetch(request, env);
  },
};
