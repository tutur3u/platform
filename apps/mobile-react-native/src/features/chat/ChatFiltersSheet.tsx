import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  EmptyState,
  ErrorState,
  Sheet,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { ChatFilterChip } from './ChatFilterChip';
import {
  CHAT_ARCHIVED_FILTERS,
  CHAT_FILTER_CONVERSATION_KINDS,
  toggleChatTypeFilter,
  type ChatArchivedFilter,
  type ChatScope,
} from './findTypes';
import type { ChatConversationKind } from './types';

export interface ChatFiltersSheetProps {
  visible: boolean;
  /** Account and workspace scope key; changing it resets transient state and closes the sheet. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  scope?: ChatScope;
  onScopeChange?: (scope: ChatScope) => void;
  typeFilters: readonly ChatConversationKind[];
  archivedFilter: ChatArchivedFilter;
  updatingArchived?: boolean;
  onTypeFiltersChange: (next: readonly ChatConversationKind[]) => void;
  onArchivedFilterChange: (next: ChatArchivedFilter) => Promise<void> | void;
  onArchivedError?: (error: unknown) => void;
  onRetry?: () => void;
  onClose: () => void;
}

export function ChatFiltersSheet({
  visible,
  scopeKey,
  status = 'ready',
  offline = false,
  errorBanner,
  locale = 'en',
  scope,
  onScopeChange,
  typeFilters,
  archivedFilter,
  updatingArchived = false,
  onTypeFiltersChange,
  onArchivedFilterChange,
  onArchivedError,
  onRetry,
  onClose,
}: ChatFiltersSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [actionError, setActionError] = useState<string | null>(null);
  const [failedArchiveTarget, setFailedArchiveTarget] =
    useState<ChatArchivedFilter | null>(null);

  const mountedRef = useRef(true);
  const scopeKeyRef = useRef(scopeKey);
  const prevScopeKeyRef = useRef(scopeKey);
  const prevVisibleRef = useRef(visible);
  const archiveSeqRef = useRef(0);

  scopeKeyRef.current = scopeKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      archiveSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return;
    prevScopeKeyRef.current = scopeKey;
    archiveSeqRef.current += 1;
    setActionError(null);
    setFailedArchiveTarget(null);
    if (visible) {
      onClose();
    }
  }, [onClose, scopeKey, visible]);

  useEffect(() => {
    if (prevVisibleRef.current && !visible) {
      archiveSeqRef.current += 1;
      setActionError(null);
      setFailedArchiveTarget(null);
    }
    prevVisibleRef.current = visible;
  }, [visible]);

  const { isLocked, run } = useSubmitLock({
    locked: updatingArchived,
    onError: (error) => {
      if (!mountedRef.current) return;
      setActionError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message.trim()
          : m.chatActionFailed
      );
      onArchivedError?.(error);
    },
  });

  const handleToggleType = useCallback(
    (kind: ChatConversationKind) => {
      if (isLocked) return;
      const next = toggleChatTypeFilter(typeFilters, kind);
      const unchanged =
        next.length === typeFilters.length &&
        next.every((item, index) => item === typeFilters[index]);
      if (!unchanged) {
        onTypeFiltersChange(next);
      }
    },
    [isLocked, onTypeFiltersChange, typeFilters]
  );

  const handleSelectArchived = useCallback(
    (target: ChatArchivedFilter) => {
      if (isLocked || target === archivedFilter) return;
      const capturedScope = scopeKeyRef.current;
      const seq = ++archiveSeqRef.current;
      setActionError(null);
      setFailedArchiveTarget(target);

      run(async () => {
        try {
          await onArchivedFilterChange(target);
          if (
            mountedRef.current &&
            scopeKeyRef.current === capturedScope &&
            archiveSeqRef.current === seq
          ) {
            setFailedArchiveTarget(null);
          }
        } catch (error: unknown) {
          if (
            !mountedRef.current ||
            scopeKeyRef.current !== capturedScope ||
            archiveSeqRef.current !== seq
          ) {
            return;
          }
          throw error;
        }
      });
    },
    [archivedFilter, isLocked, onArchivedFilterChange, run]
  );

  const kindLabel = useCallback(
    (kind: ChatConversationKind): string => {
      switch (kind) {
        case 'channel':
          return m.chatChannels;
        case 'direct':
          return m.chatDirect;
        case 'group':
          return m.chatGroups;
        case 'ai':
          return m.chatAi;
      }
    },
    [m.chatAi, m.chatChannels, m.chatDirect, m.chatGroups]
  );

  const archivedLabel = useCallback(
    (value: ChatArchivedFilter): string => {
      switch (value) {
        case 'active':
          return m.chatActive;
        case 'archived':
          return m.chatArchived;
        case 'all':
          return m.chatAll;
      }
    },
    [m.chatActive, m.chatAll, m.chatArchived]
  );

  const isNoPermission = status === 'no-permission';
  const activeErrorBanner = actionError ?? errorBanner ?? null;

  const renderBody = () => {
    if (isNoPermission) {
      return (
        <EmptyState
          testID="chat-filters-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.chatNoAccessTitle}
          description={m.chatNoAccessDescription}
        />
      );
    }

    if (status === 'loading') {
      return <SkeletonRows count={3} loadingLabel={m.commonLoading} />;
    }

    if (status === 'error') {
      if (offline) {
        return (
          <EmptyState
            testID="chat-filters-offline-state"
            icon="cloud-offline-outline"
            tone="orange"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.chatRetry : undefined}
            onAction={onRetry}
          />
        );
      }
      return (
        <ErrorState
          testID="chat-filters-error-state"
          title={m.commonSomethingWentWrong}
          description={errorBanner ?? undefined}
          retryLabel={onRetry ? m.chatRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (status === 'empty') {
      return (
        <EmptyState
          testID="chat-filters-empty-state"
          icon="filter-outline"
          tone="gray"
          title={m.chatNoConversationsTitle}
        />
      );
    }

    return (
      <View style={{ gap: theme.space['4'] }}>
        {offline ? (
          <Banner
            testID="chat-filters-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.chatRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        {activeErrorBanner ? (
          <Banner
            testID="chat-filters-error-banner"
            tone="error"
            title={activeErrorBanner}
            actionLabel={
              failedArchiveTarget || onRetry ? m.chatRetry : undefined
            }
            onAction={() => {
              if (failedArchiveTarget) {
                handleSelectArchived(failedArchiveTarget);
              } else {
                onRetry?.();
              }
            }}
          />
        ) : null}

        {scope !== undefined && onScopeChange ? (
          <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
            <ChatFilterChip
              testID="chat-filter-scope-workspaces"
              label={m.chatWorkspace}
              selected={scope === 'workspaces'}
              role="radio"
              disabled={isLocked}
              onPress={() => onScopeChange('workspaces')}
            />
            <ChatFilterChip
              testID="chat-filter-scope-personal"
              label={m.chatPersonal}
              selected={scope === 'personal'}
              role="radio"
              disabled={isLocked}
              onPress={() => onScopeChange('personal')}
            />
          </View>
        ) : null}

        <View style={{ gap: theme.space['2'] }}>
          <Text variant="ui-sm" tone="default">
            {m.chatConversationType}
          </Text>
          <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
            {CHAT_FILTER_CONVERSATION_KINDS.map((kind) => (
              <ChatFilterChip
                key={kind}
                testID={`chat-filter-type-${kind}`}
                label={kindLabel(kind)}
                selected={typeFilters.includes(kind)}
                role="checkbox"
                disabled={isLocked}
                onPress={() => handleToggleType(kind)}
              />
            ))}
          </View>
        </View>

        <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
          {CHAT_ARCHIVED_FILTERS.map((filter) => (
            <ChatFilterChip
              key={filter}
              testID={`chat-filter-archived-${filter}`}
              label={archivedLabel(filter)}
              selected={archivedFilter === filter}
              role="radio"
              disabled={isLocked}
              onPress={() => handleSelectArchived(filter)}
            />
          ))}
        </View>
      </View>
    );
  };

  return (
    <Sheet
      visible={visible}
      onClose={() => {
        if (!isLocked) onClose();
      }}
      title={isNoPermission ? m.chatTitle : m.commonFilters}
      closeLabel={m.commonClose}
      dismissDisabled={isLocked}
      testID="chat-filters-sheet"
    >
      {renderBody()}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
