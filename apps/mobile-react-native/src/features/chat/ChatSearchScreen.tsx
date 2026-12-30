import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ScrollView, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Screen,
  ScreenStateGate,
  SearchField,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { ChatSearchResultList } from './ChatSearchResultList';
import {
  CHAT_SEARCH_DEBOUNCE_MS,
  CHAT_SEARCH_MAX_CONVERSATIONS,
  filterVisibleSearchMessages,
  isPlainTextQueryReady,
  matchLocalConversations,
  resolveChatConversationTitle,
  type ChatSearchConversationHit,
  type ChatSearchMessageHit,
  type ChatSearchResponse,
} from './findTypes';

export interface ChatSearchScreenProps {
  /** Account and workspace scope key; changing it clears search state and ignores late answers. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Optional controlled query; when omitted, the screen manages its own query state. */
  query?: string;
  onQueryChange?: (query: string) => void;
  /** Loaded conversations used for instant plain-text title fallback and message conversation labels. */
  conversations: readonly ChatSearchConversationHit[];
  /** Optional externally supplied server conversation matches (overrides local fallback when non-null). */
  conversationSearchResults?: readonly ChatSearchConversationHit[] | null;
  /** Optional externally supplied server message matches. */
  messageSearchResults?: readonly ChatSearchMessageHit[];
  searching?: boolean;
  blockedUserIds?: readonly string[];
  debounceMs?: number;
  onSearch?: (query: string) => Promise<ChatSearchResponse>;
  onSelectConversation: (conversationId: string, messageId?: string) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

export function ChatSearchScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  query: controlledQuery,
  onQueryChange,
  conversations,
  conversationSearchResults,
  messageSearchResults,
  searching = false,
  blockedUserIds = [],
  debounceMs = CHAT_SEARCH_DEBOUNCE_MS,
  onSearch,
  onSelectConversation,
  onRetry,
  onBack,
}: ChatSearchScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isControlled = controlledQuery !== undefined;
  const [queryState, setQueryState] = useState({ scopeKey, value: '' });
  const [asyncState, setAsyncState] = useState<{
    scopeKey: string;
    query: string | null;
    conversations: readonly ChatSearchConversationHit[] | null;
    messages: readonly ChatSearchMessageHit[];
    searching: boolean;
    error: string | null;
  }>({
    scopeKey,
    query: null,
    conversations: null,
    messages: [],
    searching: false,
    error: null,
  });

  const internalQuery =
    queryState.scopeKey === scopeKey ? queryState.value : '';
  const activeQuery = isControlled ? controlledQuery : internalQuery;
  const trimmedQuery = activeQuery.trim();
  const hasCurrentAsyncResults =
    !offline &&
    asyncState.scopeKey === scopeKey &&
    asyncState.query === trimmedQuery;
  const serverConversations = hasCurrentAsyncResults
    ? asyncState.conversations
    : null;
  const serverMessages = hasCurrentAsyncResults ? asyncState.messages : [];
  const internalSearching =
    !offline && asyncState.scopeKey === scopeKey ? asyncState.searching : false;
  const internalSearchError =
    !offline && asyncState.scopeKey === scopeKey ? asyncState.error : null;

  const mountedRef = useRef(true);
  const scopeKeyRef = useRef(scopeKey);
  const prevScopeKeyRef = useRef(scopeKey);
  const activeQueryRef = useRef(activeQuery);
  const requestSeqRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  scopeKeyRef.current = scopeKey;
  activeQueryRef.current = activeQuery;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clearAsyncSearch = useCallback(
    (targetScope: string = scopeKeyRef.current) => {
      clearTimer();
      requestSeqRef.current += 1;
      setAsyncState({
        scopeKey: targetScope,
        query: null,
        conversations: null,
        messages: [],
        searching: false,
        error: null,
      });
    },
    [clearTimer]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      requestSeqRef.current += 1;
    };
  }, [clearTimer]);

  useEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return;
    prevScopeKeyRef.current = scopeKey;
    clearAsyncSearch(scopeKey);
    if (isControlled) {
      onQueryChange?.('');
    } else {
      setQueryState({ scopeKey, value: '' });
    }
  }, [clearAsyncSearch, isControlled, onQueryChange, scopeKey]);

  const executeSearch = useCallback(
    (trimmedQuery: string) => {
      if (!onSearch || offline || status !== 'ready') return;
      if (!isPlainTextQueryReady(trimmedQuery)) {
        clearAsyncSearch(scopeKeyRef.current);
        return;
      }

      const seq = ++requestSeqRef.current;
      const capturedScope = scopeKeyRef.current;
      setAsyncState((prev) => ({
        scopeKey: capturedScope,
        query:
          prev.scopeKey === capturedScope && prev.query === trimmedQuery
            ? prev.query
            : null,
        conversations:
          prev.scopeKey === capturedScope && prev.query === trimmedQuery
            ? prev.conversations
            : null,
        messages:
          prev.scopeKey === capturedScope && prev.query === trimmedQuery
            ? prev.messages
            : [],
        searching: true,
        error: null,
      }));

      const isCurrent = () =>
        mountedRef.current &&
        requestSeqRef.current === seq &&
        scopeKeyRef.current === capturedScope &&
        activeQueryRef.current.trim() === trimmedQuery;

      Promise.resolve()
        .then(() => onSearch(trimmedQuery))
        .then(
          (response) => {
            if (!isCurrent()) return;
            setAsyncState({
              scopeKey: capturedScope,
              query: trimmedQuery,
              conversations: response.conversations ?? null,
              messages: response.messages ?? [],
              searching: false,
              error: null,
            });
          },
          (error: unknown) => {
            if (!isCurrent()) return;
            setAsyncState({
              scopeKey: capturedScope,
              query: null,
              conversations: null,
              messages: [],
              searching: false,
              error:
                error instanceof Error && error.message.trim().length > 0
                  ? error.message.trim()
                  : m.chatActionFailed,
            });
          }
        );
    },
    [clearAsyncSearch, m.chatActionFailed, offline, onSearch, status]
  );

  useEffect(() => {
    if (!onSearch) return;
    clearTimer();

    if (status !== 'ready' || offline) {
      clearAsyncSearch(scopeKey);
      return;
    }

    const trimmed = activeQuery.trim();
    if (!isPlainTextQueryReady(trimmed)) {
      clearAsyncSearch(scopeKey);
      return;
    }

    if (debounceMs <= 0) {
      executeSearch(trimmed);
      return;
    }

    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      executeSearch(trimmed);
    }, debounceMs);

    return clearTimer;
  }, [
    activeQuery,
    clearAsyncSearch,
    clearTimer,
    debounceMs,
    executeSearch,
    offline,
    onSearch,
    scopeKey,
    status,
  ]);

  const handleQueryChange = useCallback(
    (next: string) => {
      activeQueryRef.current = next;
      if (!isControlled) {
        setQueryState({ scopeKey: scopeKeyRef.current, value: next });
      }
      onQueryChange?.(next);
    },
    [isControlled, onQueryChange]
  );

  const blockedSet = useMemo(() => new Set(blockedUserIds), [blockedUserIds]);
  const resolvedServerConversations =
    conversationSearchResults !== undefined
      ? conversationSearchResults
      : serverConversations;

  const visibleConversations = useMemo(() => {
    if (trimmedQuery.length === 0) return [];
    if (resolvedServerConversations != null) {
      return resolvedServerConversations.slice(
        0,
        CHAT_SEARCH_MAX_CONVERSATIONS
      );
    }
    return matchLocalConversations(
      conversations,
      trimmedQuery,
      m.chatUntitled,
      CHAT_SEARCH_MAX_CONVERSATIONS
    );
  }, [
    conversations,
    m.chatUntitled,
    resolvedServerConversations,
    trimmedQuery,
  ]);

  const rawMessages =
    messageSearchResults !== undefined ? messageSearchResults : serverMessages;
  const visibleMessages = useMemo(
    () =>
      trimmedQuery.length === 0
        ? []
        : filterVisibleSearchMessages(rawMessages, blockedSet),
    [blockedSet, rawMessages, trimmedQuery]
  );

  const conversationTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of conversations) {
      map.set(c.id, resolveChatConversationTitle(c, m.chatUntitled));
    }
    if (resolvedServerConversations != null) {
      for (const c of resolvedServerConversations) {
        if (!map.has(c.id)) {
          map.set(c.id, resolveChatConversationTitle(c, m.chatUntitled));
        }
      }
    }
    return map;
  }, [conversations, m.chatUntitled, resolvedServerConversations]);

  const formatAttachments = useCallback(
    (count: number) => formatMessage(m.chatAttachmentCount, { count }, locale),
    [locale, m.chatAttachmentCount]
  );

  const isNoPermission = status === 'no-permission';
  const handleRetrySearch = useCallback(() => {
    if (
      internalSearchError &&
      onSearch &&
      isPlainTextQueryReady(trimmedQuery)
    ) {
      executeSearch(trimmedQuery);
      return;
    }
    onRetry?.();
  }, [executeSearch, internalSearchError, onRetry, onSearch, trimmedQuery]);

  return (
    <Screen
      title={isNoPermission ? m.chatTitle : m.chatSearch}
      onBack={onBack}
      backLabel={m.navBack}
      testID="chat-search-screen"
    >
      {!isNoPermission ? (
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['2'],
          }}
        >
          <SearchField
            testID="chat-global-search-input"
            value={activeQuery}
            onChangeText={handleQueryChange}
            placeholder={m.chatSearch}
            clearLabel={m.commonClearSearch}
            autoFocus
          />
        </View>
      ) : null}

      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={conversations.length > 0}
        errorBanner={errorBanner}
        emptyIcon="search-outline"
        onRetry={handleRetrySearch}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.chatSearchMessages,
          emptyDescription: m.chatSearchHint,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.chatRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.chatNoAccessTitle,
          noPermissionDescription: m.chatNoAccessDescription,
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            paddingBottom: theme.space['8'],
            gap: theme.space['4'],
          }}
        >
          {internalSearchError ? (
            <Banner
              testID="chat-search-error-banner"
              tone="error"
              title={internalSearchError}
              actionLabel={m.chatRetry}
              onAction={handleRetrySearch}
            />
          ) : null}

          <ChatSearchResultList
            trimmedQuery={trimmedQuery}
            isSearching={searching || internalSearching}
            conversations={visibleConversations}
            messages={visibleMessages}
            conversationTitleMap={conversationTitleMap}
            formatAttachmentCount={formatAttachments}
            onSelectConversation={onSelectConversation}
            labels={{
              loading: m.commonLoading,
              searchMessages: m.chatSearchMessages,
              searchHint: m.chatSearchHint,
              noSearchResults: m.chatNoSearchResults,
              conversationsSection: m.chatSearchConversations,
              messagesSection: m.chatSearchMessagesSection,
              untitled: m.chatUntitled,
              unknownSender: m.chatUnknownSender,
              messageDeleted: m.chatMessageDeleted,
            }}
          />
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}
