'use client';

import type { ChatConversationScope } from './utils';

type SearchParamsLike = {
  toString: () => string;
};

type RouterLike = {
  replace: (href: string, options?: { scroll?: boolean }) => void;
};

export type ChatDetailsTarget = 'agent' | 'external' | null;

/** The last choice, and the address it was made at. */
let lastChoice: { conversationId: string | null; from: string } | null = null;

/**
 * True while the page is on its way from this address to another conversation.
 * The address changes only when that navigation ends, and a correction of the
 * old address in between would cancel it.
 */
export function isLeavingChatConversation(
  conversationId: string,
  searchParams: SearchParamsLike
) {
  if (lastChoice?.from !== searchParams.toString()) {
    lastChoice = null;
    return false;
  }
  return lastChoice.conversationId !== conversationId;
}

export function buildChatSelectionHref({
  conversationId,
  details = null,
  pathname,
  scope,
  searchParams,
}: {
  conversationId: string | null;
  details?: ChatDetailsTarget;
  pathname: string;
  /** The list to show. Left as it is when not given. */
  scope?: ChatConversationScope;
  searchParams: SearchParamsLike;
}) {
  const nextParams = new URLSearchParams(searchParams.toString());

  if (scope) nextParams.set('scope', scope);

  if (conversationId) {
    nextParams.set('conversationId', conversationId);
  } else {
    nextParams.delete('conversationId');
  }

  if (details) {
    nextParams.set('details', details);
  } else {
    nextParams.delete('details');
  }

  const nextQuery = nextParams.toString();
  return nextQuery ? `${pathname}?${nextQuery}` : pathname;
}

export function replaceChatSelection({
  conversationId,
  details,
  pathname,
  router,
  scope,
  searchParams,
  storageKey,
}: {
  conversationId: string | null;
  details?: ChatDetailsTarget;
  pathname: string;
  router: RouterLike;
  scope?: ChatConversationScope;
  searchParams: SearchParamsLike;
  storageKey?: string | null;
}) {
  if (storageKey && typeof window !== 'undefined') {
    if (conversationId) {
      window.localStorage.setItem(storageKey, conversationId);
    } else {
      window.localStorage.removeItem(storageKey);
    }
  }

  lastChoice = { conversationId, from: searchParams.toString() };
  router.replace(
    buildChatSelectionHref({
      conversationId,
      details,
      pathname,
      scope,
      searchParams,
    }),
    { scroll: false }
  );
}
