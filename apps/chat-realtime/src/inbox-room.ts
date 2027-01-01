import type { ChatRealtimeEvent } from '@tuturuuu/realtime/chat';
import type { ChatRealtimeSubscribeTicket } from '@tuturuuu/realtime/chat/ticket';
import { canReceive, json, LIMITS } from './protocol';
import { ChatRoom } from './room';

/**
 * One room per workspace. Carries list-level events filtered by audience and
 * who is online: people with a page or phone in front, or who had one within
 * the last `frontMs`. Its replay log retains list-level metadata.
 */
export class ChatInboxRoom extends ChatRoom {
  protected readonly maxSockets = LIMITS.inboxSockets;
  protected readonly roomKind = 'inbox' as const;

  protected onReady(
    ws: WebSocket,
    ticket: ChatRealtimeSubscribeTicket,
    url: URL
  ) {
    this.send(ws, {
      expiresAt: ticket.exp,
      online: this.front.users(Date.now(), LIMITS.inboxOnlineSnapshot),
      room: 'inbox',
      seq: this.log.current(),
      t: 'ready',
      userId: ticket.userId,
    });
    this.replay(ws, ticket.userId, url);
  }

  /**
   * Someone who leaves the front stays online a little longer, so changing
   * tabs does not flicker. Without a word from them, their last one counts.
   */
  protected frontUntil(_userId: string, seenInFront: boolean, now: number) {
    return seenInFront ? now + this.frontMs : null;
  }

  protected frontFrame(userId: string, front: boolean) {
    return { on: front, t: 'online', userId } as const;
  }

  protected publish(event: ChatRealtimeEvent) {
    const { duplicate, seq } = this.log.append(event);
    if (!duplicate) {
      this.broadcast({ event, seq, t: 'event' }, (attachment) =>
        canReceive(event, attachment.userId)
      );
    }
    return json({ ok: true, seq });
  }
}
