import type { ChatRealtimeEvent } from '@tuturuuu/realtime/chat';
import {
  CHAT_REALTIME_TICKET_CLOCK_SKEW_SECONDS,
  type ChatRealtimeSubscribeTicket,
} from '@tuturuuu/realtime/chat/ticket';
import {
  CLOSE,
  canReceive,
  json,
  LIMITS,
  type PresenceState,
} from './protocol';
import { ChatRoom } from './room';

/**
 * One room per conversation (`wsId:conversationId`). Members reach it only
 * with a conversation ticket minted after `apps/web` confirmed participation.
 */
export class ChatConversationRoom extends ChatRoom {
  protected readonly maxSockets = LIMITS.conversationSockets;
  protected readonly roomKind = 'conversation' as const;
  protected onReady(
    ws: WebSocket,
    ticket: ChatRealtimeSubscribeTicket,
    url: URL
  ) {
    // What the others were told, so that a change still waiting reaches the
    // newcomer together with them.
    const told = new Set(this.front.told(LIMITS.conversationSockets));
    const present = [...this.liveUsers().keys()].map(
      (userId): { state: PresenceState; userId: string } => ({
        state: told.has(userId) ? 'foreground' : 'background',
        userId,
      })
    );
    this.send(ws, {
      expiresAt: ticket.exp,
      present,
      room: 'conversation',
      seq: this.log.current(),
      t: 'ready',
      userId: ticket.userId,
    });
    // Someone who is already here with another page keeps that page's state.
    if (!this.isHere(ticket.userId, ws) && !this.isTold(ticket.userId))
      this.announce(ticket.userId, 'background');

    this.replay(ws, ticket.userId, url);
  }

  protected override onTyping(userId: string, on: boolean) {
    this.broadcastTyping({ on, t: 'typing', userId });
  }

  protected override onLeave(userId: string, stillConnected: boolean) {
    // Someone the others believe in front is announced with that change.
    if (!stillConnected && !this.isTold(userId))
      this.announce(userId, 'offline');
  }

  /** In front for as long as one of their open pages is, and no longer. */
  protected frontUntil(
    userId: string,
    _seenInFront: boolean,
    now: number,
    except?: WebSocket
  ) {
    return this.lastSeenInFront(userId, now, except) + this.frontMs;
  }

  protected frontFrame(userId: string, front: boolean, except?: WebSocket) {
    const away = this.isHere(userId, except) ? 'background' : 'offline';
    return {
      state: front ? 'foreground' : away,
      t: 'presence',
      userId,
    } as const;
  }

  /** Tells the other members how one person is present, over all their pages. */
  private announce(userId: string, state: PresenceState | 'offline') {
    this.broadcastPresence({ state, t: 'presence', userId });
  }

  protected publish(event: ChatRealtimeEvent) {
    const effectiveAt = Math.floor(Date.parse(event.sentAt) / 1_000);
    const { duplicate, seq } = this.log.append(event, () => {
      if (event.type === 'conversation.deleted') {
        this.admission.revokeRoom(effectiveAt);
      }
      if (event.type === 'member.removed') {
        this.admission.revoke(event.userId, effectiveAt);
      }
    });
    if (!duplicate) {
      const removedUser = event.type === 'member.removed' ? event.userId : null;
      if (removedUser) {
        this.closeUser(
          removedUser,
          effectiveAt + CHAT_REALTIME_TICKET_CLOCK_SKEW_SECONDS
        );
      }
      this.broadcast(
        { event, seq, t: 'event' },
        (attachment) =>
          attachment.userId !== removedUser &&
          canReceive(event, attachment.userId)
      );
      if (event.type === 'conversation.deleted') {
        this.closeAll(CLOSE.removed, 'deleted');
      }
    }
    const foregroundUserIds = [...this.liveUsers()]
      .filter(([, state]) => state === 'foreground')
      .map(([userId]) => userId);
    return json({ foregroundUserIds, seq });
  }
}
