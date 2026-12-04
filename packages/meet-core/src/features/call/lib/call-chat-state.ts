import {
  type MeetRealtimeServerMessage,
  retainRoomChat,
} from '@tuturuuu/realtime/meet';
import type { CallChatMessage, CallState } from './call-state';

type RoomChatFrame = Extract<
  MeetRealtimeServerMessage,
  { type: 'chat.message' | 'chat.cleared' }
>;

/** Drops every line sent before a room admin cleared the chat. */
function fence(chat: CallChatMessage[], clearedAt: string) {
  return chat.filter((entry) => entry.createdAt >= clearedAt);
}

/**
 * Room chat frames. A clear, live or replayed as its system line after a
 * reconnect, removes everything sent before it on this device too.
 */
export function reduceRoomChat(
  state: CallState,
  message: RoomChatFrame
): CallState {
  if (message.type === 'chat.cleared')
    return { ...state, chat: fence(state.chat, message.clearedAt) };
  if (state.chat.some((entry) => entry.id === message.id)) return state;
  const chat =
    message.system?.kind === 'chat.cleared'
      ? fence(state.chat, message.createdAt)
      : state.chat;
  return {
    ...state,
    chat: retainRoomChat(
      [
        ...chat,
        {
          replayed: message.replayed,
          clientMessageId: message.clientMessageId,
          accountId: message.accountId,
          avatarUrl: message.avatarUrl,
          assistant: message.assistant,
          attachmentIds: message.attachmentIds,
          body: message.body,
          createdAt: message.createdAt,
          displayName: message.displayName,
          ...(message.guest ? { guest: true as const } : {}),
          ...(message.external ? { external: true as const } : {}),
          id: message.id,
          notice: message.notice,
          ...(message.system ? { system: message.system } : {}),
          ...(message.replyToMessageId
            ? { replyToMessageId: message.replyToMessageId }
            : {}),
          ...(message.proactive ? { proactive: true as const } : {}),
          userId: message.userId,
          retained: message.retained,
        },
      ].sort(
        (a, b) =>
          a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
      )
    ),
  };
}
