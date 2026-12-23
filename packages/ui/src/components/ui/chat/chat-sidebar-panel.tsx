import { useQueryClient } from '@tanstack/react-query';
import type { ChatConversation } from '@tuturuuu/internal-api';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ChatSidebar } from './chat-sidebar';
import { ChatSingleList, type ChatSingleListLabels } from './chat-single-list';
import { sortChatConversations } from './chat-single-list-utils';
import { CreateConversationDialog } from './create-conversation-dialog';
import {
  flattenChatConversationPages,
  keepNewestChatConversations,
  useChatMessageSearch,
  useInfiniteChatConversations,
} from './hooks';
import { type ChatDetailsTarget, replaceChatSelection } from './selection';
import {
  CHAT_CONVERSATION_TYPE_FILTERS,
  type ChatConversationArchiveFilter,
  type ChatConversationScope,
  type ChatQuickFilter,
  filterChatConversations,
  filterChatConversationsByScope,
  getChatConversationTypesForScope,
  getChatListScope,
  getChatSelectionStorageKey,
  getChatSourceGroupStorageKey,
  matchesChatQuickFilter,
  normalizeChatConversationScope,
  resolveChatConversationSelection,
} from './utils';

/** Fewer rows than this leave room for more, so the next page is asked for. */
const FILL_ROWS = 20;
/** After so many pages the person decides whether to look further back. */
const FILL_PAGES = 3;

/** One list of every conversation, as the desktop app shows them. */
export interface ChatSingleListOptions {
  labels: ChatSingleListLabels & { noUnread: string };
  quickFilter: ChatQuickFilter;
}

interface ChatSidebarPanelProps {
  archiveFilter?: ChatConversationArchiveFilter;
  closeOnMobile?: () => void;
  createOpen?: boolean;
  currentUserId: string;
  defaultConversationScope?: ChatConversationScope;
  enableRootIntegrations?: boolean;
  isCollapsed: boolean;
  onCreateOpenChange?: (open: boolean) => void;
  onSearchChange?: (value: string) => void;
  searchValue?: string;
  selectedTypes?: ChatConversation['type'][];
  singleList?: ChatSingleListOptions;
  wsId: string;
}

export function ChatSidebarPanel({
  archiveFilter: controlledArchiveFilter,
  closeOnMobile,
  createOpen: controlledCreateOpen,
  currentUserId,
  defaultConversationScope = 'personal',
  enableRootIntegrations,
  isCollapsed,
  onCreateOpenChange,
  onSearchChange,
  searchValue: controlledSearchValue,
  selectedTypes: controlledSelectedTypes,
  singleList,
  wsId,
}: ChatSidebarPanelProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [internalSearchValue, setInternalSearchValue] = useState('');
  const [internalCreateOpen, setInternalCreateOpen] = useState(false);
  const [internalArchiveFilter] =
    useState<ChatConversationArchiveFilter>('active');
  const [storedConversationId, setStoredConversationId] = useState<
    string | null
  >(null);
  const [storedSelectionLoaded, setStoredSelectionLoaded] = useState(false);
  const [internalSelectedTypes] = useState<ChatConversation['type'][]>([
    ...CHAT_CONVERSATION_TYPE_FILTERS,
  ]);
  const searchValue = controlledSearchValue ?? internalSearchValue;
  const setSearchValue = onSearchChange ?? setInternalSearchValue;
  const createOpen = controlledCreateOpen ?? internalCreateOpen;
  const setCreateOpen = onCreateOpenChange ?? setInternalCreateOpen;
  const archiveFilter = controlledArchiveFilter ?? internalArchiveFilter;
  const selectedTypes = controlledSelectedTypes ?? internalSelectedTypes;
  const conversationScope = getChatListScope(
    normalizeChatConversationScope(
      searchParams.get('scope') ?? defaultConversationScope
    ),
    !!singleList
  );
  const conversationsQuery = useInfiniteChatConversations({
    archived: archiveFilter,
    scope: conversationScope === 'external' ? 'external' : undefined,
    wsId,
  });
  const searchQuery = useChatMessageSearch({
    query: searchValue,
    wsId,
  });
  const conversations = flattenChatConversationPages(conversationsQuery.data);
  const scopeConversations = filterChatConversationsByScope(
    conversations,
    conversationScope
  );
  const scopedConversations = filterChatConversations({
    archiveFilter,
    conversations,
    scope: conversationScope,
    types: selectedTypes,
  });
  const scopedConversationIdList = scopedConversations.map(
    (conversation) => conversation.id
  );
  const scopedSearchResults = (searchQuery.data ?? []).filter((message) =>
    scopeConversations.some(
      (conversation) => conversation.id === message.conversationId
    )
  );
  const requestedConversationId = searchParams.get('conversationId');
  const selectionStorageKey = getChatSelectionStorageKey(
    wsId,
    conversationScope
  );
  const sourceGroupStorageKey = getChatSourceGroupStorageKey(
    wsId,
    conversationScope
  );
  const selectedConversationId = resolveChatConversationSelection({
    conversationIds: scopedConversationIdList,
    requestedConversationId,
    storedConversationId,
  });

  useEffect(() => {
    setStoredSelectionLoaded(false);
    setStoredConversationId(localStorage.getItem(selectionStorageKey));
    setStoredSelectionLoaded(true);
  }, [selectionStorageKey]);

  useEffect(() => {
    // ChatWorkspace opens the conversation a link names, or says it is missing.
    if (requestedConversationId) return;
    if (!selectedConversationId || !storedSelectionLoaded) return;

    replaceChatSelection({
      conversationId: selectedConversationId,
      pathname,
      router,
      searchParams,
      storageKey: selectionStorageKey,
    });
  }, [
    pathname,
    requestedConversationId,
    router,
    searchParams,
    selectedConversationId,
    selectionStorageKey,
    storedSelectionLoaded,
  ]);

  // Under "unread" a conversation is read as soon as it opens. It stays in the
  // list until another filter is chosen, so nothing moves under the pointer.
  // The rail has no room for the filters, so it shows every conversation.
  const quickFilter = (!isCollapsed && singleList?.quickFilter) || 'all';
  const [openedUnread, setOpenedUnread] = useState<readonly string[]>([]);
  useEffect(() => setOpenedUnread([]), [quickFilter, wsId]);
  const listed =
    conversationScope === 'all'
      ? sortChatConversations(
          scopedConversations.filter(
            (conversation) =>
              matchesChatQuickFilter(
                conversation,
                quickFilter,
                currentUserId
              ) ||
              (quickFilter === 'unread' &&
                openedUnread.includes(conversation.id))
          ),
          currentUserId
        )
      : scopedConversations;
  const {
    fetchNextPage,
    hasNextPage = false,
    isError: loadFailed = false,
    isFetchNextPageError = false,
    isFetching = false,
    isFetchingNextPage = false,
    refetch,
  } = conversationsQuery;
  const pageCount = conversationsQuery.data?.pages.length ?? 0;
  const needsMore =
    !!singleList &&
    listed.length < FILL_ROWS &&
    pageCount < FILL_PAGES &&
    hasNextPage &&
    !isFetching &&
    !loadFailed;
  useEffect(() => {
    if (needsMore) void fetchNextPage();
  }, [fetchNextPage, needsMore]);

  // A filter looks further back than the list needs without it.
  const queryClient = useQueryClient();
  const lastFilter = useRef(quickFilter);
  useEffect(() => {
    const left = lastFilter.current;
    lastFilter.current = quickFilter;
    if (left !== quickFilter && left !== 'all')
      void keepNewestChatConversations(queryClient, wsId);
  }, [queryClient, quickFilter, wsId]);

  function loadMore() {
    if (loadFailed && !isFetchNextPageError) void refetch();
    else void fetchNextPage();
  }

  function selectConversation(
    conversationId: string,
    details: ChatDetailsTarget = null
  ) {
    replaceChatSelection({
      conversationId,
      details,
      pathname,
      router,
      searchParams,
      storageKey: selectionStorageKey,
    });
    if (quickFilter === 'unread')
      setOpenedUnread((current) => [...current, conversationId]);
    closeOnMobile?.();
  }

  function handleCreated(conversation: ChatConversation) {
    selectConversation(conversation.id);
  }

  // Conversations of connected sites keep their detailed rows.
  const plainList =
    !!singleList && (conversationScope === 'all' || isCollapsed);
  const list =
    plainList &&
    (listed.length > 0 ||
      loadFailed ||
      (hasNextPage && pageCount >= FILL_PAGES)) ? (
      <ChatSingleList
        compact={isCollapsed}
        conversations={listed}
        currentUserId={currentUserId}
        hasMore={hasNextPage}
        isLoadingMore={isFetchingNextPage || needsMore}
        labels={singleList?.labels}
        loadFailed={loadFailed && !isFetching}
        onLoadMore={loadMore}
        onSelect={selectConversation}
        selectedConversationId={selectedConversationId}
      />
    ) : undefined;

  if (isCollapsed) {
    return list ?? null;
  }

  return (
    <>
      <ChatSidebar
        archiveFilter={archiveFilter}
        conversations={listed}
        currentUserId={currentUserId}
        embedded
        emptyText={
          conversationScope === 'all' && quickFilter === 'unread'
            ? singleList?.labels.noUnread
            : undefined
        }
        hasMoreConversations={conversationsQuery.hasNextPage}
        isFetchingMoreConversations={conversationsQuery.isFetchingNextPage}
        isLoading={
          conversationsQuery.isLoading ||
          (!!singleList &&
            !list &&
            listed.length === 0 &&
            hasNextPage &&
            !loadFailed)
        }
        list={list}
        onLoadMoreConversations={() => conversationsQuery.fetchNextPage()}
        onSearchChange={setSearchValue}
        onSelectConversation={selectConversation}
        searchResults={scopedSearchResults}
        searchValue={searchValue}
        selectedConversationId={selectedConversationId}
        showControls={false}
        showTitle={false}
        sourceGroupStorageKey={sourceGroupStorageKey}
        scope={conversationScope}
      />
      <CreateConversationDialog
        allowedTypes={getChatConversationTypesForScope(conversationScope)}
        canCreateFriendRequest={conversationScope !== 'workspaces'}
        conversationScope={
          conversationScope === 'all'
            ? defaultConversationScope
            : conversationScope
        }
        defaultType={getChatConversationTypesForScope(conversationScope)[0]}
        currentUserId={currentUserId}
        enableRootIntegrations={enableRootIntegrations}
        onCreated={handleCreated}
        onIntegrationCreated={(conversationId) =>
          selectConversation(conversationId, 'agent')
        }
        onOpenChange={setCreateOpen}
        open={createOpen}
        wsId={wsId}
      />
    </>
  );
}
