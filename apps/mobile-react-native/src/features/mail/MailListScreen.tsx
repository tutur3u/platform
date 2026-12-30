import React, { useCallback, useMemo } from 'react';
import { FlatList, View, type ListRenderItemInfo } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  IconButton,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  Tabs,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import { MailListRow } from './MailListRow';
import type { MailQuickFilter, MailThreadSummary } from './types';

export interface MailListScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  folderTitle?: string;
  activeFilter: MailQuickFilter;
  onFilterChange: (filter: MailQuickFilter) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  threads: readonly MailThreadSummary[];
  canSend?: boolean;
  onSelectThread: (threadId: string) => void;
  onCompose?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
}

const keyExtractor = (item: MailThreadSummary) => item.id;

export function MailListScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  folderTitle,
  activeFilter,
  onFilterChange,
  searchQuery,
  onSearchChange,
  threads,
  canSend = true,
  onSelectThread,
  onCompose,
  onRetry,
  onBack,
}: MailListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const filterTabs: readonly TabItem<MailQuickFilter>[] = useMemo(
    () => [
      { key: 'all', label: m.commonAll },
      { key: 'unread', label: m.mailFilterUnread },
      { key: 'starred', label: m.mailStarred },
      { key: 'attachments', label: m.mailAttachments },
    ],
    [m.commonAll, m.mailAttachments, m.mailFilterUnread, m.mailStarred]
  );

  const normalizedQuery = normalizeSearchText(searchQuery);
  const visible = useMemo(() => {
    return threads.filter((thread) => {
      if (activeFilter === 'unread' && !thread.unread) return false;
      if (activeFilter === 'starred' && !thread.starred) return false;
      if (activeFilter === 'attachments' && !thread.hasAttachments)
        return false;
      if (!normalizedQuery) return true;
      return matchesSearchQuery(
        [thread.senderName, thread.subject, thread.snippet],
        searchQuery
      );
    });
  }, [activeFilter, normalizedQuery, searchQuery, threads]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<MailThreadSummary>) => (
      <MailListRow
        item={item}
        onPressId={onSelectThread}
        unknownSenderLabel={m.mailUnknownSender}
        noSubjectLabel={m.mailNoSubject}
        unreadLabel={m.mailFilterUnread}
        starredLabel={m.mailStarred}
        attachmentsLabel={m.mailAttachments}
      />
    ),
    [
      m.mailAttachments,
      m.mailFilterUnread,
      m.mailNoSubject,
      m.mailStarred,
      m.mailUnknownSender,
      onSelectThread,
    ]
  );

  const listContentStyle = useMemo(
    () => ({ paddingBottom: theme.space['8'] }),
    [theme.space]
  );

  const effectiveStatus: ScreenStatus =
    status === 'ready' && visible.length === 0 ? 'empty' : status;

  return (
    <Screen
      title={folderTitle ?? m.mailTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        canSend && onCompose ? (
          <IconButton
            icon="create-outline"
            accessibilityLabel={m.mailCompose}
            onPress={onCompose}
            testID="mail-compose"
          />
        ) : null
      }
    >
      <View
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingTop: theme.space['3'],
          paddingBottom: theme.space['2'],
          gap: theme.space['2'],
        }}
      >
        <SearchField
          value={searchQuery}
          onChangeText={onSearchChange}
          placeholder={m.mailSearch}
          clearLabel={m.commonClearSearch}
          testID="mail-search"
        />
        <Tabs
          items={filterTabs}
          value={activeFilter}
          onChange={onFilterChange}
          scrollable
          testID="mail-filter"
        />
      </View>

      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={threads.length > 0}
        errorBanner={errorBanner}
        emptyIcon="mail-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: normalizedQuery ? m.commonNoSearchResults : m.mailEmpty,
          emptyDescription: normalizedQuery
            ? undefined
            : m.mailEmptyFolderDescription,
          errorTitle: m.mailLoadFailed,
          errorDescription: m.mailLoadFailedDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.mailTitle,
          noPermissionDescription: m.mailAccessRequired,
        }}
      >
        <FlatList
          data={visible}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          contentContainerStyle={listContentStyle}
          removeClippedSubviews
          initialNumToRender={16}
          maxToRenderPerBatch={16}
          windowSize={7}
          keyboardShouldPersistTaps="handled"
        />
      </ScreenStateGate>
    </Screen>
  );
}
