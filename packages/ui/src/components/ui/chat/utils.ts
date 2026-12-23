import type {
  ChatConversation,
  ChatConversationType,
  ChatMessage,
  ChatUserProfile,
} from '@tuturuuu/internal-api';
import { resolveUserDisplayName } from '@tuturuuu/utils/name-helper';
import {
  decodeExternalChatContent,
  getChatMessageDisplayContent,
} from './external-message-content';

export type ChatConversationScope = 'external' | 'personal' | 'workspaces';
/** What a list shows: one scope, or every conversation but external ones. */
export type ChatListScope = ChatConversationScope | 'all';
export type ChatConversationArchiveFilter = 'active' | 'all' | 'archived';

/** The server refuses to list conversations further back than this. */
export const LAST_CHAT_OFFSET = 1000;

export const CHAT_QUICK_FILTERS = [
  'all',
  'unread',
  'people',
  'channels',
] as const;
export type ChatQuickFilter = (typeof CHAT_QUICK_FILTERS)[number];

export type ChatConversationDeliveryState =
  | 'deleted'
  | 'failed'
  | 'seen'
  | 'sending'
  | 'sent';

export const DEFAULT_CHAT_SCOPE: ChatConversationScope = 'personal';
export const CHAT_CONVERSATION_TYPE_FILTERS = [
  'direct',
  'group',
  'channel',
  'ai',
] as const satisfies ChatConversationType[];

const POSTGRES_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function isPostgresUuid(value: string | null): value is string {
  return Boolean(value && POSTGRES_UUID_PATTERN.test(value));
}

export type PendingChatSendRequest = {
  fingerprint: string;
  requestId: string;
};

export function resolvePendingChatSendRequest(
  previous: PendingChatSendRequest | null,
  payload: {
    attachments: Array<{
      filename: string;
      path: string;
      sizeBytes?: number | null;
    }>;
    content: string;
    replyToMessageId?: string;
  },
  createRequestId: () => string
): PendingChatSendRequest {
  const fingerprint = JSON.stringify({
    attachments: payload.attachments.map((attachment) => ({
      filename: attachment.filename,
      path: attachment.path,
      sizeBytes: attachment.sizeBytes,
    })),
    content: payload.content,
    replyToMessageId: payload.replyToMessageId,
  });

  return previous?.fingerprint === fingerprint
    ? previous
    : { fingerprint, requestId: createRequestId() };
}

export function normalizeChatConversationScope(
  scope?: string | null,
  fallback: ChatConversationScope = 'personal'
): ChatConversationScope {
  if (scope === 'external' || scope === 'personal' || scope === 'workspaces') {
    return scope;
  }
  return fallback;
}

export function getChatConversationScope(
  conversation: Pick<ChatConversation, 'metadata' | 'type'>
): ChatConversationScope {
  if (conversation.metadata?.externalChat === true) {
    return 'external';
  }

  if (conversation.metadata?.scope === 'personal') {
    return 'personal';
  }

  if (conversation.type === 'direct' || conversation.type === 'group') {
    return 'personal';
  }

  if (conversation.type === 'channel') {
    return 'workspaces';
  }

  if (
    conversation.metadata?.source === 'ai-chat' ||
    conversation.metadata?.source === 'legacy-ai-chat' ||
    conversation.metadata?.source === 'personal-ai-chat'
  ) {
    return 'personal';
  }

  return 'workspaces';
}

/**
 * The list to show for a scope. The desktop app has a single list, which only
 * external conversations stay out of.
 */
export function getChatListScope(
  scope: ChatConversationScope,
  singleList: boolean
): ChatListScope {
  return singleList && scope !== 'external' ? 'all' : scope;
}

export function isInChatListScope(
  scope: ChatConversationScope,
  list: ChatListScope
) {
  return list === 'all' ? scope !== 'external' : scope === list;
}

export function getChatConversationQueueDetails(
  conversation: Pick<
    ChatConversation,
    'latestMessage' | 'metadata' | 'updatedAt'
  >
) {
  const latestMessage = conversation.latestMessage;
  const phone = readNonEmptyString(conversation.metadata.phone);
  const previewContent = latestMessage
    ? decodeExternalChatContent(
        latestMessage.content,
        conversation.metadata.externalChat === true
      )
    : null;

  return {
    deliveryState: latestMessage
      ? getChatConversationDeliveryState(latestMessage)
      : null,
    phone,
    preview: latestMessage?.deletedAt
      ? null
      : (readNonEmptyString(previewContent) ??
        readNonEmptyString(latestMessage?.attachments[0]?.filename)),
    timestamp: latestMessage?.createdAt ?? conversation.updatedAt,
  };
}

export function getChatConversationDeliveryState(
  message: Pick<ChatMessage, 'deletedAt' | 'metadata'>
): ChatConversationDeliveryState {
  if (message.deletedAt) return 'deleted';

  const status = readNonEmptyString(message.metadata.status)?.toLowerCase();
  if (status && /fail|error|reject/u.test(status)) return 'failed';
  if (status && /seen|read/u.test(status)) return 'seen';
  if (status && /pending|queue|sending/u.test(status)) return 'sending';
  return 'sent';
}

export function isChatConversation(value: unknown): value is ChatConversation {
  const conversation = value as Partial<ChatConversation> | null | undefined;

  return Boolean(
    conversation?.id &&
    (conversation.type === 'direct' ||
      conversation.type === 'group' ||
      conversation.type === 'channel' ||
      conversation.type === 'ai')
  );
}

export function getChatConversationTypesForScope(
  scope: ChatListScope
): ChatConversationType[] {
  if (scope === 'external') return ['channel'];

  return scope === 'workspaces'
    ? ['channel', 'ai']
    : ['direct', 'group', 'channel', 'ai'];
}

export function filterChatConversationsByScope(
  conversations: ChatConversation[],
  scope: ChatListScope
) {
  return conversations.filter(
    (conversation) =>
      isChatConversation(conversation) &&
      isInChatListScope(getChatConversationScope(conversation), scope)
  );
}

export function filterChatConversations({
  archiveFilter = 'active',
  conversations,
  scope,
  types,
}: {
  archiveFilter?: ChatConversationArchiveFilter;
  conversations: ChatConversation[];
  scope: ChatListScope;
  types?: ChatConversationType[];
}) {
  const typeSet = new Set(types ?? getChatConversationTypesForScope(scope));

  return conversations.filter((conversation) => {
    if (!isChatConversation(conversation)) return false;
    if (!isInChatListScope(getChatConversationScope(conversation), scope))
      return false;
    if (!typeSet.has(conversation.type)) return false;
    if (archiveFilter === 'active') return !conversation.archivedAt;
    if (archiveFilter === 'archived') return Boolean(conversation.archivedAt);
    return true;
  });
}

/**
 * In a channel the person never joined every message would count as unread, and
 * opening it does not change that. So only their own conversations count.
 * Connected sites differ: opening one of their chats does save it as read.
 */
export function isUnreadChat(
  conversation: Pick<
    ChatConversation,
    'members' | 'metadata' | 'type' | 'unreadCount'
  >,
  currentUserId: string
) {
  if (conversation.unreadCount <= 0) return false;
  if (getChatConversationScope(conversation) === 'external') return true;
  const own = getCurrentChatConversationMember(conversation, currentUserId);
  return !!own && !own.archivedAt;
}

/** AI chats are neither people nor channels: they stay under "all". */
export function matchesChatQuickFilter(
  conversation: Pick<
    ChatConversation,
    'members' | 'metadata' | 'type' | 'unreadCount'
  >,
  filter: ChatQuickFilter,
  currentUserId: string
) {
  if (filter === 'unread') return isUnreadChat(conversation, currentUserId);
  if (filter === 'people')
    return conversation.type === 'direct' || conversation.type === 'group';
  if (filter === 'channels') return conversation.type === 'channel';
  return true;
}

export function getChatInitials(profile?: ChatUserProfile | string | null) {
  const label =
    typeof profile === 'string'
      ? profile
      : profile?.displayName || profile?.handle || 'User';
  return label
    .split(/\s+/u)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
}

export function getChatMessageSenderLabel(
  message: Pick<ChatMessage, 'kind' | 'metadata' | 'sender'>,
  fallback: { assistant: string; external: string; unknown: string }
) {
  const nativeDisplayName = resolveUserDisplayName(message.sender);
  if (nativeDisplayName) return nativeDisplayName;
  if (message.kind === 'assistant') return fallback.assistant;

  const externalSender = message.metadata?.externalSender;
  if (isRecord(externalSender)) {
    const displayName =
      readNonEmptyString(externalSender.displayName) ??
      readNonEmptyString(externalSender.name);
    if (displayName) return decodeExternalChatContent(displayName, true);
  }

  return message.metadata?.externalChat === true
    ? fallback.external
    : fallback.unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function getConversationTitle(
  conversation: ChatConversation,
  currentUserId: string,
  fallback?: {
    ai?: string;
    channel?: string;
    chat?: string;
    direct?: string;
    external?: string;
    group?: string;
  }
) {
  if (conversation.metadata.externalChat === true) {
    const profileTitle =
      readNonEmptyString(conversation.metadata.displayName) ??
      readNonEmptyString(conversation.metadata.name);
    if (profileTitle) return decodeExternalChatContent(profileTitle, true);

    const persistedTitle = readNonEmptyString(conversation.title);
    if (persistedTitle && !isGenericExternalTitle(persistedTitle)) {
      return decodeExternalChatContent(persistedTitle, true);
    }

    const reference = conversation.id
      .replaceAll('-', '')
      .slice(-6)
      .toUpperCase();
    const label = fallback?.external ?? fallback?.channel ?? 'External visitor';
    return reference ? `${label} #${reference}` : label;
  }

  if (conversation.title) return conversation.title;

  if (conversation.type === 'direct') {
    const otherMember = conversation.members.find(
      (member) => member.userId !== currentUserId
    );
    return (
      resolveUserDisplayName(otherMember?.user) ||
      fallback?.direct ||
      'Direct message'
    );
  }

  if (conversation.type === 'ai') return fallback?.ai ?? 'Mira';
  if (conversation.type === 'channel') {
    return fallback?.channel ?? 'Untitled channel';
  }
  if (conversation.type === 'group') return fallback?.group ?? 'Group chat';

  return fallback?.chat ?? 'Untitled chat';
}

function isGenericExternalTitle(title: string) {
  const normalized = title.trim().toLowerCase();
  return normalized === 'external visitor' || normalized === 'website visitor';
}

export function getCurrentChatConversationMember(
  conversation: Pick<ChatConversation, 'members'>,
  currentUserId: string
) {
  return conversation.members.find((member) => member.userId === currentUserId);
}

export function isChatConversationPinned(
  conversation: ChatConversation,
  currentUserId: string
) {
  return Boolean(
    getCurrentChatConversationMember(conversation, currentUserId)?.pinnedAt
  );
}

export function formatChatTime(value?: string | null) {
  if (!value) return '';

  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function formatChatRelativeTime(value?: string | null) {
  if (!value) return '';

  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '';

  const diff = time - Date.now();
  const abs = Math.abs(diff);

  if (abs < 60_000) return 'now';

  const units: Array<[string, number]> = [
    ['y', 31_536_000_000],
    ['mo', 2_592_000_000],
    ['w', 604_800_000],
    ['d', 86_400_000],
    ['h', 3_600_000],
    ['m', 60_000],
  ];

  for (const [label, size] of units) {
    if (abs >= size) {
      const count = Math.max(1, Math.round(abs / size));
      return diff > 0 ? `in ${count}${label}` : `${count}${label}`;
    }
  }

  return 'now';
}

export function formatChatDate(value?: string | null) {
  if (!value) return '';

  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
  }).format(new Date(value));
}

export function formatFileSize(size?: number | null) {
  if (!size) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB'];
  let value = size;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

export function isReadOnlyChatConversation(
  conversation?: Pick<ChatConversation, 'metadata'> | null
) {
  return (
    (conversation?.metadata?.source === 'ai-agent' ||
      conversation?.metadata?.source === 'ai-agent-external-thread' ||
      conversation?.metadata?.source === 'ai-chat' ||
      conversation?.metadata?.source === 'legacy-ai-chat') &&
    conversation.metadata.readOnly === true
  );
}

/**
 * A direct or group chat that the person archived, which means leaving it: the
 * server then refuses its messages. An archived channel stays readable.
 */
export function isArchivedPersonalChat(
  conversation?: Pick<ChatConversation, 'archivedAt' | 'type'> | null
) {
  return (
    (conversation?.type === 'direct' || conversation?.type === 'group') &&
    Boolean(conversation.archivedAt)
  );
}

export function canPersistChatReadState({
  externalChat,
  hasMembership,
  readOnly,
}: {
  externalChat: boolean;
  hasMembership: boolean;
  readOnly: boolean;
}) {
  return !readOnly && (hasMembership || externalChat);
}

export function getChatSelectionStorageKey(wsId: string, scope: ChatListScope) {
  return `tuturuuu.chat.selectedConversation.${wsId}.${scope}`;
}

export function getChatSourceGroupStorageKey(
  wsId: string,
  scope: ChatListScope
) {
  return `tuturuuu.chat.collapsedSourceGroups.${wsId}.${scope}`;
}

/**
 * The conversation to open. One that is asked for is never replaced by another,
 * even when it is not in the list: opening the wrong one marks it as read.
 */
export function resolveChatConversationSelection({
  conversationIds,
  requestedConversationId,
  storedConversationId,
}: {
  conversationIds: readonly string[];
  requestedConversationId?: string | null;
  storedConversationId?: string | null;
}) {
  if (requestedConversationId) return requestedConversationId;

  if (storedConversationId && conversationIds.includes(storedConversationId)) {
    return storedConversationId;
  }

  return conversationIds[0] ?? null;
}

export interface ChatPreviewLabels {
  attachment?: string;
  message?: string;
  messageDeleted?: string;
  noMessagesYet?: string;
  systemEvent?: string;
}

export function getLastMessagePreview(
  message?: ChatMessage | null,
  labels: ChatPreviewLabels = {}
) {
  if (!message) return labels.noMessagesYet ?? '';
  if (message.deletedAt) return labels.messageDeleted ?? '';
  if (message.kind === 'system')
    return labels.systemEvent ?? labels.message ?? '';
  const displayContent = getChatMessageDisplayContent(message).trim();
  if (displayContent) return displayContent;
  if (message.attachments.length > 0) {
    return message.attachments[0]?.filename ?? labels.attachment ?? '';
  }
  return labels.message ?? '';
}
