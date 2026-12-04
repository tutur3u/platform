import { MEET_ASSISTANT_USER_ID } from './assistant-mentions';
import { retainRoomChat } from './room-chat';
import { reservedBeforeChatClear } from './room-chat-history';
import type {
  RoomChatMessage,
  RoomServiceResult,
  RoomServiceState,
} from './room-service';

type AssistantRequest = NonNullable<RoomServiceState['aiRequests']>[string];

/**
 * Settles a room Mira request. An answer to a request reserved before the
 * latest chat clear was written from erased chat, so it is dropped; its cost
 * is still recorded.
 */
export function finishAssistantRequest(
  snapshot: RoomServiceState,
  message: { messageId: string; body?: string; costUsd?: number | null },
  pending: AssistantRequest
): RoomServiceResult {
  if (pending.status === 'done') return { state: snapshot, body: { ok: true } };
  if (pending.status !== 'pending')
    return {
      state: snapshot,
      body: { error: 'Assistant request unavailable' },
      status: 409,
    };
  const dropped = !!message.body && reservedBeforeChatClear(snapshot, pending);
  const response: RoomChatMessage | undefined =
    message.body && !dropped
      ? {
          type: 'chat.message',
          retained: snapshot.settings?.saveChat !== false,
          id: crypto.randomUUID(),
          userId: MEET_ASSISTANT_USER_ID,
          displayName: 'Mira',
          assistant: true,
          ...(pending.miraAttendeeRevision === undefined && !pending.proactive
            ? {}
            : { replyToMessageId: message.messageId }),
          ...(pending.proactive ? { proactive: true as const } : {}),
          body: message.body,
          createdAt: new Date().toISOString(),
        }
      : undefined;
  const state = {
    ...snapshot,
    aiRequests: {
      ...snapshot.aiRequests,
      [message.messageId]: {
        ...pending,
        status: response || dropped ? ('done' as const) : ('failed' as const),
        costUsd:
          pending.costUsd === null || message.costUsd === null
            ? null
            : (pending.costUsd ?? 0) + (message.costUsd ?? 0),
      },
    },
    chat: response
      ? retainRoomChat([...(snapshot.chat ?? []), response])
      : snapshot.chat,
  };
  return {
    state,
    body: dropped ? { ok: true, dropped: 'chat_cleared' } : { ok: true },
    messages: response ? [response] : [],
  };
}
