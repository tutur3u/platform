import { useQuery } from '@tanstack/react-query';
import {
  type ChatConversation,
  listWorkspaceChatConversationsPage,
} from '@tuturuuu/internal-api';
import { useState } from 'react';
import { chatQueryKeys } from './query-keys';

const PAGE_SIZE = 100;
/** The server refuses to list conversations further back than this. */
const LAST_OFFSET = 1000;

interface KeptConversation {
  conversation: ChatConversation;
  /** When it was gone from the list. Null while it is there. */
  leftAt: number | null;
}

/** Looks through every conversation the person can list, archived ones last. */
async function findConversation(
  wsId: string,
  conversationId: string,
  scope: 'external' | undefined,
  signal: AbortSignal
) {
  for (const archived of ['active', 'archived'] as const) {
    let offset: number | null = 0;
    while (offset !== null && offset <= LAST_OFFSET) {
      signal.throwIfAborted();
      const page = await listWorkspaceChatConversationsPage(wsId, {
        archived,
        limit: PAGE_SIZE,
        offset,
        scope,
      });
      const found = page.conversations.find(
        (conversation) => conversation.id === conversationId
      );
      if (found) return found;
      offset = page.nextOffset;
    }
  }
  return null;
}

/**
 * The conversation a link names. The list holds only the newest ones, so one
 * that is not in it is looked up. The result is always that conversation or
 * none, never another one in its place.
 */
export function useLinkedConversation({
  conversationId,
  conversations,
  listPending,
  scope,
  wsId,
}: {
  /** Null when no conversation is named. */
  conversationId: string | null;
  conversations: readonly ChatConversation[];
  listPending: boolean;
  scope?: 'external';
  wsId: string;
}) {
  const listed =
    conversations.find((conversation) => conversation.id === conversationId) ??
    null;
  // A conversation that newer ones push out of the list stays open, with its
  // draft, until a lookup that ended after that says where it is.
  const [kept, setKept] = useState<KeptConversation | null>(null);
  if (listed && (kept?.conversation !== listed || kept.leftAt !== null))
    setKept({ conversation: listed, leftAt: null });
  else if (!listed && kept?.leftAt === null)
    setKept({ conversation: kept.conversation, leftAt: Date.now() });
  const keptSince =
    kept?.conversation.id === conversationId ? kept.leftAt : null;

  const lookup = useQuery({
    enabled: Boolean(conversationId) && !listed && !listPending,
    queryFn: ({ signal }) =>
      findConversation(wsId, conversationId as string, scope, signal),
    queryKey: chatQueryKeys.linkedConversation(
      wsId,
      conversationId ?? '',
      scope ?? 'all'
    ),
    // An answer from before the conversation left the list counts for nothing.
    staleTime: ({ state }) =>
      keptSince !== null && state.dataUpdatedAt < keptSince ? 0 : 15_000,
  });

  const unanswered = keptSince !== null && lookup.dataUpdatedAt < keptSince;
  const found = unanswered ? kept?.conversation : lookup.data;
  const conversation = conversationId ? (listed ?? found ?? null) : null;
  // A new attempt after a failure counts as pending again. The person stays
  // where "Try again" is, and sees it work there.
  const retrying = lookup.isFetching && lookup.errorUpdateCount > 0;
  const failed =
    Boolean(conversationId) &&
    !conversation &&
    (lookup.isError || (lookup.isPending && retrying));
  return {
    conversation,
    failed,
    pending:
      Boolean(conversationId) &&
      !conversation &&
      !failed &&
      (listPending || lookup.isPending),
    retry: () => void lookup.refetch(),
    retrying: failed && retrying,
  };
}
