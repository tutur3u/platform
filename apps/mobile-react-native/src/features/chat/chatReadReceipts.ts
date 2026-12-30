import { parseTimestamp } from '../../logic/shared/timestamp';
import { isMessageSynced } from './messageTypes';
import { toBlockedIdSet } from './peopleSafety';
import type {
  ChatConversationMemberItem,
  ChatReadReceiptInfo,
  ChatThreadConversation,
  ChatThreadMessage,
  ChatUserProfile,
} from './threadTypes';

/**
 * Merges a member's read cursor monotonically (forward-only), matching Flutter
 * `chat_cubit_read_receipts.dart`. Invalid or older timestamps are ignored.
 */
export function mergeMonotonicReadCursor(
  currentIso: string | null | undefined,
  incomingIso: string | null | undefined
): string | null {
  const current = parseTimestamp(currentIso);
  const incoming = parseTimestamp(incomingIso);
  if (!current && !incoming) return null;
  if (!current) return incomingIso ?? null;
  if (!incoming) return currentIso ?? null;
  return incoming.getTime() > current.getTime()
    ? (incomingIso ?? null)
    : (currentIso ?? null);
}

/**
 * Applies a forward-only read cursor update to a conversation's member list.
 */
export function applyMonotonicMemberReadAt(
  members: readonly ChatConversationMemberItem[],
  userId: string,
  incomingLastReadAt: string | null | undefined
): ChatConversationMemberItem[] {
  return members.map((member) => {
    if (member.userId !== userId) return member;
    const nextReadAt = mergeMonotonicReadCursor(
      member.lastReadAt,
      incomingLastReadAt
    );
    if (nextReadAt === member.lastReadAt) return member;
    return { ...member, lastReadAt: nextReadAt };
  });
}

/**
 * Computes who has read the viewer's newest message, matching Flutter
 * `chatSeenReceipt` plus blocked-user exclusion:
 * - Returns `null` when `currentUserId` is absent or the conversation is AI.
 * - Inspects only the newest non-system visible message (chronological order).
 * - Requires the newest message to be the viewer's own, non-deleted, synced,
 *   and to have a valid server timestamp.
 * - Includes only other non-blocked members whose `lastReadAt >= sentAt`.
 */
export function computeChatSeenReceipt(params: {
  readonly conversation:
    | Pick<ChatThreadConversation, 'kind' | 'members'>
    | null
    | undefined;
  /** Messages in chronological order (oldest -> newest). */
  readonly chronologicalMessages: readonly ChatThreadMessage[];
  readonly currentUserId: string | null | undefined;
  readonly blockedUserIds?: readonly string[] | ReadonlySet<string> | null;
  readonly isSynced?: (message: ChatThreadMessage) => boolean;
}): ChatReadReceiptInfo | null {
  const { conversation, chronologicalMessages, currentUserId } = params;
  if (!conversation || !currentUserId || currentUserId.trim().length === 0) {
    return null;
  }
  if (conversation.kind === 'ai') {
    return null;
  }

  const blockedSet = toBlockedIdSet(params.blockedUserIds);
  const syncedCheck = params.isSynced ?? isMessageSynced;

  let latest: ChatThreadMessage | null = null;
  for (let i = chronologicalMessages.length - 1; i >= 0; i -= 1) {
    const candidate = chronologicalMessages[i];
    if (!candidate) continue;
    if (candidate.kind === 'system') continue;
    if (candidate.senderId && blockedSet.has(candidate.senderId)) continue;
    latest = candidate;
    break;
  }

  if (!latest) return null;

  const sentAt = parseTimestamp(latest.createdAt);
  const isViewerMessage =
    latest.senderId === currentUserId ||
    (latest.senderId == null && latest.mine);

  if (
    !sentAt ||
    !isViewerMessage ||
    latest.deleted ||
    latest.deletedAt != null ||
    !syncedCheck(latest)
  ) {
    return null;
  }

  const readers: ChatUserProfile[] = [];
  const seenUserIds = new Set<string>();

  for (const member of conversation.members) {
    if (member.userId === currentUserId) continue;
    if (blockedSet.has(member.userId)) continue;
    if (seenUserIds.has(member.userId)) continue;

    const readAt = parseTimestamp(member.lastReadAt);
    if (!readAt) continue;
    if (readAt.getTime() < sentAt.getTime()) continue;

    seenUserIds.add(member.userId);
    readers.push(member.user);
  }

  if (readers.length === 0) return null;
  return { messageId: latest.id, readers };
}
