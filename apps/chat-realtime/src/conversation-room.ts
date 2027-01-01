import type { ChatRealtimeEvent } from '@tuturuuu/realtime/chat';
import {
  CHAT_REALTIME_TICKET_CLOCK_SKEW_SECONDS,
  type ChatRealtimeSubscribeTicket,
} from '@tuturuuu/realtime/chat/ticket';
import {
  CLOSE,
  type ClientFrame,
  canReceive,
  json,
  LIMITS,
  type PresenceState,
  type SocketAttachment,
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
    const present = [...this.liveUsers()].map(([userId, state]) => ({
      state,
      userId,
    }));
    this.send(ws, {
      expiresAt: ticket.exp,
      present,
      room: 'conversation',
      seq: this.log.current(),
      t: 'ready',
      userId: ticket.userId,
    });
    // Someone who is already here with another page keeps that page's state.
    if (!this.liveUsers(ws).has(ticket.userId))
      this.announce(ticket.userId, 'background');

    this.replay(ws, ticket.userId, url);
  }

  protected onClientFrame(
    ws: WebSocket,
    attachment: SocketAttachment,
    frame: ClientFrame
  ) {
    const { userId } = attachment;
    if (frame.t === 'typing') {
      this.broadcastPresence(
        { on: frame.on, t: 'typing', userId },
        (other) => other.userId !== userId
      );
      return;
    }
    if (attachment.state === frame.state) return;
    attachment.state = frame.state;
    this.saveAttachment(ws, attachment);
    // Another page of theirs in the foreground hides this change from others.
    if (this.liveUsers(ws).get(userId) !== 'foreground')
      this.announce(userId, frame.state);
  }

  protected onLeave(userId: string, stillConnected: boolean, left: WebSocket) {
    if (!stillConnected) return this.announce(userId, 'offline');
    // Their last page in view is gone, and only hidden ones remain.
    if (
      this.stateOf(left) === 'foreground' &&
      this.liveUsers(left).get(userId) !== 'foreground'
    )
      this.announce(userId, 'background');
  }

  /** Tells the other members how one person is present, over all their pages. */
  private announce(userId: string, state: PresenceState | 'offline') {
    this.broadcastPresence(
      { state, t: 'presence', userId },
      (other) => other.userId !== userId
    );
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
