import { parseHttpUrl } from '../../logic/shared/url';
import {
  CHAT_REPORT_MAX_DETAILS_LENGTH,
  type ChatConversationDetail,
  type ChatFriendRequestItem,
  type ChatFriendRequestsData,
  type ChatReactionSummaryItem,
  type ChatReportDraft,
  type ChatReportMessageRef,
  type ChatReportReason,
  type ChatSharedContentData,
  type ChatUserProfile,
} from './peopleTypes';

const SERVER_CONVERSATION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Matches Flutter `ChatCubit.isServerConversationId`. */
export function isServerConversationId(id: string): boolean {
  return SERVER_CONVERSATION_ID_PATTERN.test(id);
}

/** Normalizes optional blocked user id arrays or sets into a Set. */
export function toBlockedIdSet(
  blockedUserIds?: readonly string[] | ReadonlySet<string> | null
): Set<string> {
  if (!blockedUserIds) return new Set();
  if (blockedUserIds instanceof Set) {
    return new Set(blockedUserIds);
  }
  return new Set(blockedUserIds);
}

/** Matches Flutter `chatPersonName`: trimmed displayName or localized fallback. */
export function formatPersonName(
  user: { displayName?: string | null } | null | undefined,
  unknownLabel: string
): string {
  const name = user?.displayName?.trim() ?? '';
  return name.length > 0 ? name : unknownLabel;
}

/** Matches Flutter `ChatConversation.displayTitle`. */
export function formatConversationTitle(
  conversation: Pick<ChatConversationDetail, 'title' | 'kind' | 'members'>,
  untitledLabel: string
): string {
  const candidate = conversation.title?.trim() ?? '';
  if (candidate.length > 0) return candidate;
  if (conversation.kind === 'ai') return 'Mira';
  const memberNames = conversation.members
    .map((member) => member.user.displayName.trim())
    .filter((name) => name.length > 0);
  if (memberNames.length > 0) {
    return memberNames.slice(0, 3).join(', ');
  }
  return untitledLabel;
}

/**
 * Matches Flutter `ChatDetailsSheet._directPeer`.
 * Returns the other user in a non-read-only server direct conversation.
 */
export function resolveDirectPeer(
  conversation: ChatConversationDetail | null | undefined,
  currentUserId: string | null | undefined
): ChatUserProfile | null {
  if (!conversation || !currentUserId) return null;
  if (
    conversation.kind !== 'direct' ||
    conversation.isReadOnlyAgent ||
    !isServerConversationId(conversation.id)
  ) {
    return null;
  }
  for (const member of conversation.members) {
    if (member.userId.length > 0 && member.userId !== currentUserId) {
      return {
        id: member.userId,
        displayName: member.user.displayName,
        avatarUrl: member.user.avatarUrl,
        handle: member.user.handle,
      };
    }
  }
  return null;
}

/** Returns true if a sender id is in the blocked user set. */
export function isFromBlockedSender(
  senderId: string | null | undefined,
  blockedUserIds: ReadonlySet<string>
): boolean {
  if (blockedUserIds.size === 0 || !senderId) return false;
  return blockedUserIds.has(senderId);
}

/**
 * Matches Flutter `ChatState._withoutBlockedReactions`:
 * strips blocked users from reactions and drops reactions whose count reaches 0.
 */
export function stripBlockedReactions(
  reactions: readonly ChatReactionSummaryItem[],
  blockedUserIds: ReadonlySet<string>
): readonly ChatReactionSummaryItem[] {
  if (blockedUserIds.size === 0 || reactions.length === 0) return reactions;
  const touched = reactions.some((reaction) =>
    reaction.userIds.some((id) => blockedUserIds.has(id))
  );
  if (!touched) return reactions;

  const filtered: ChatReactionSummaryItem[] = [];
  for (const reaction of reactions) {
    const kept = reaction.userIds.filter((id) => !blockedUserIds.has(id));
    const removed = reaction.userIds.length - kept.length;
    if (removed === 0) {
      filtered.push(reaction);
      continue;
    }
    const remaining = reaction.count - removed;
    const count = remaining < kept.length ? kept.length : remaining;
    if (count <= 0) continue;
    filtered.push({
      emoji: reaction.emoji,
      count,
      userIds: kept,
    });
  }
  return filtered;
}

/**
 * Matches Flutter `ChatState.visibleSelectedMessages`:
 * omits messages from blocked senders and removes blocked users from reactions.
 */
export function filterVisibleMessages<
  T extends {
    senderId?: string | null;
    reactions?: readonly ChatReactionSummaryItem[];
  },
>(messages: readonly T[], blockedUserIds: ReadonlySet<string>): T[] {
  if (blockedUserIds.size === 0) return [...messages];
  const visible: T[] = [];
  for (const message of messages) {
    if (isFromBlockedSender(message.senderId, blockedUserIds)) continue;
    if (message.reactions && message.reactions.length > 0) {
      const nextReactions = stripBlockedReactions(
        message.reactions,
        blockedUserIds
      );
      visible.push(
        nextReactions === message.reactions
          ? message
          : { ...message, reactions: nextReactions }
      );
    } else {
      visible.push(message);
    }
  }
  return visible;
}

/** Matches Flutter `ChatState.visibleDirectoryResults`. */
export function filterVisibleDirectoryUsers(
  users: readonly ChatUserProfile[],
  blockedUserIds: ReadonlySet<string>
): ChatUserProfile[] {
  if (blockedUserIds.size === 0) return [...users];
  return users.filter((user) => !blockedUserIds.has(user.id));
}

function isRequestVisible(
  request: ChatFriendRequestItem,
  blockedUserIds: ReadonlySet<string>
): boolean {
  const requesterId = request.requesterUserId || request.requester.id;
  const recipientId = request.recipientUserId || request.recipient.id;
  return !blockedUserIds.has(requesterId) && !blockedUserIds.has(recipientId);
}

/** Matches Flutter `ChatState.visibleFriendRequests`. */
export function filterVisibleFriendRequests(
  requests: ChatFriendRequestsData,
  blockedUserIds: ReadonlySet<string>
): ChatFriendRequestsData {
  if (blockedUserIds.size === 0) return requests;
  return {
    incoming: requests.incoming.filter((r) =>
      isRequestVisible(r, blockedUserIds)
    ),
    outgoing: requests.outgoing.filter((r) =>
      isRequestVisible(r, blockedUserIds)
    ),
    accepted: requests.accepted.filter((r) =>
      isRequestVisible(r, blockedUserIds)
    ),
  };
}

/** Filters shared photos, files, and links uploaded or sent by blocked users. */
export function filterVisibleSharedContent(
  content: ChatSharedContentData,
  blockedUserIds: ReadonlySet<string>
): ChatSharedContentData {
  if (blockedUserIds.size === 0) return content;
  return {
    photos: content.photos.filter(
      (item) => !isFromBlockedSender(item.uploaderId, blockedUserIds)
    ),
    files: content.files.filter(
      (item) => !isFromBlockedSender(item.uploaderId, blockedUserIds)
    ),
    links: content.links.filter(
      (item) =>
        !isFromBlockedSender(item.senderId ?? item.sender?.id, blockedUserIds)
    ),
  };
}

/**
 * Matches Flutter `ChatState.visibleConversations`:
 * clears preview text when the latest message came from a blocked sender.
 */
export function filterVisibleConversationPreviews<
  T extends { latestMessageSenderId?: string | null; preview: string },
>(conversations: readonly T[], blockedUserIds: ReadonlySet<string>): T[] {
  if (blockedUserIds.size === 0) return [...conversations];
  return conversations.map((conversation) =>
    isFromBlockedSender(conversation.latestMessageSenderId, blockedUserIds)
      ? { ...conversation, preview: '' }
      : conversation
  );
}

/** Matches Flutter `ChatState.visibleTypingUserIds`. */
export function filterVisibleTypingUserIds(
  typingUserIds: ReadonlySet<string>,
  blockedUserIds: ReadonlySet<string>
): Set<string> {
  if (blockedUserIds.size === 0) return new Set(typingUserIds);
  const visible = new Set<string>();
  for (const id of typingUserIds) {
    if (!blockedUserIds.has(id)) visible.add(id);
  }
  return visible;
}

/** Matches Flutter `ChatState.replyToMessage` visibility guard. */
export function filterVisibleReplyTarget<
  T extends {
    senderId?: string | null;
    deleted?: boolean;
    deletedAt?: string | null;
  },
>(
  replyTarget: T | null | undefined,
  blockedUserIds: ReadonlySet<string>
): T | null {
  if (!replyTarget || replyTarget.deleted || replyTarget.deletedAt != null) {
    return null;
  }
  if (isFromBlockedSender(replyTarget.senderId, blockedUserIds)) return null;
  return replyTarget;
}

/** Matches Flutter `ChatState.isSelectedComposerBlocked`. */
export function isDirectComposerBlocked(
  conversation:
    | Pick<ChatConversationDetail, 'id' | 'kind' | 'members'>
    | null
    | undefined,
  blockedUserIds: ReadonlySet<string>,
  blockedConversationIds?: ReadonlySet<string>
): boolean {
  if (!conversation || conversation.kind !== 'direct') return false;
  if (blockedConversationIds?.has(conversation.id)) return true;
  return conversation.members.some((member) =>
    blockedUserIds.has(member.userId)
  );
}

/** Builds a wire-compatible report draft matching Flutter `ChatReportDraft.toJson`. */
export function buildReportDraft(params: {
  subject: ChatUserProfile;
  message?: ChatReportMessageRef | null;
  reason: ChatReportReason;
  details: string;
  offerBlock: boolean;
  alsoBlock: boolean;
}): ChatReportDraft {
  const trimmedDetails = params.details
    .trim()
    .slice(0, CHAT_REPORT_MAX_DETAILS_LENGTH);
  const alsoBlock = params.offerBlock && params.alsoBlock;

  if (params.message) {
    return {
      subjectType: 'message',
      conversationId: params.message.conversationId,
      messageId: params.message.id,
      reason: params.reason,
      ...(trimmedDetails.length > 0 ? { details: trimmedDetails } : {}),
      alsoBlock,
    };
  }

  return {
    subjectType: 'user',
    reportedUserId: params.subject.id,
    reason: params.reason,
    ...(trimmedDetails.length > 0 ? { details: trimmedDetails } : {}),
    alsoBlock,
  };
}

/** Detects HTTP 429 rate-limit errors on report submission. */
export function isRateLimitedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as {
    statusCode?: unknown;
    status?: unknown;
    code?: unknown;
  };
  return (
    record.statusCode === 429 ||
    record.status === 429 ||
    record.code === 429 ||
    record.code === 'rate_limited'
  );
}

/** Matches Flutter `isChatBlockedError` (HTTP 403 + `chat_blocked`). */
export function isChatBlockedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as {
    statusCode?: unknown;
    status?: unknown;
    code?: unknown;
    message?: unknown;
  };
  const status = record.statusCode ?? record.status;
  return (
    status === 403 &&
    (record.code === 'chat_blocked' || record.message === 'chat_blocked')
  );
}

/** Opens valid checked `http://` or `https://` URLs verified by the shared URL parser. */
export function resolveSafeHttpUrl(
  raw: string | null | undefined
): string | null {
  return parseHttpUrl(raw)?.href ?? null;
}

/** Opens only valid `https://` URLs verified by the shared URL parser. */
export function resolveSafeHttpsUrl(
  raw: string | null | undefined
): string | null {
  const parsed = parseHttpUrl(raw);
  if (!parsed || parsed.scheme !== 'https') return null;
  return parsed.href;
}

/** Validates friend-request email addresses before submitting. */
export function isValidFriendRequestEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}
