import type { ChatConversation } from '@tuturuuu/internal-api';
import { resolveUserDisplayName } from '@tuturuuu/utils/name-helper';
import {
  type ChatPreviewLabels,
  getLastMessagePreview,
  isChatConversationPinned,
} from './utils';

export function getChatConversationTime(
  conversation: Pick<ChatConversation, 'latestMessage' | 'updatedAt'>
) {
  return conversation.latestMessage?.createdAt ?? conversation.updatedAt;
}

/**
 * Pinned first, then the latest message. The server knows no pins in its order,
 * so an old pinned conversation moves up once its page is loaded.
 */
export function sortChatConversations(
  conversations: ChatConversation[],
  currentUserId: string
) {
  const rank = (conversation: ChatConversation) =>
    isChatConversationPinned(conversation, currentUserId) ? 0 : 1;
  const time = (conversation: ChatConversation) =>
    Date.parse(getChatConversationTime(conversation)) || 0;

  return [...conversations].sort(
    (left, right) => rank(left) - rank(right) || time(right) - time(left)
  );
}

/** The last message on one line, with its sender where several people write. */
export function getChatListPreview(
  conversation: ChatConversation,
  labels: ChatPreviewLabels
) {
  const message = conversation.latestMessage;
  const preview = getLastMessagePreview(message, labels);
  if (!message || message.deletedAt || message.kind !== 'user') return preview;
  if (conversation.type !== 'channel' && conversation.type !== 'group')
    return preview;
  const sender = resolveUserDisplayName(message.sender);
  return sender ? `${sender}: ${preview}` : preview;
}

const DAY = 86_400_000;

/** The time for today, the weekday for the last week, else the date. */
export function formatChatListTime(
  value: string,
  locale: string,
  now = new Date()
) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const startOfDay = (day: Date) =>
    new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY);

  return new Intl.DateTimeFormat(
    locale,
    days === 0
      ? { hour: '2-digit', minute: '2-digit' }
      : days > 0 && days < 7
        ? { weekday: 'short' }
        : days > 0 && date.getFullYear() !== now.getFullYear()
          ? { day: 'numeric', month: 'short', year: 'numeric' }
          : { day: 'numeric', month: 'short' }
  ).format(date);
}

const TONES = [
  'bg-dynamic-green/15 text-dynamic-green',
  'bg-dynamic-blue/15 text-dynamic-blue',
  'bg-dynamic-orange/15 text-dynamic-orange',
  'bg-dynamic-purple/15 text-dynamic-purple',
  'bg-dynamic-pink/15 text-dynamic-pink',
  'bg-dynamic-cyan/15 text-dynamic-cyan',
] as const;

/** The same conversation always gets the same colour. */
export function getChatAvatarTone(id: string) {
  let sum = 0;
  for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
  return TONES[sum % TONES.length];
}
