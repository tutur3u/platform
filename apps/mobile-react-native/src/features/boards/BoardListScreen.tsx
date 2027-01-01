import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  IconButton,
  ListRow,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  Select,
  Sheet,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type {
  BoardAction,
  BoardFilter,
  BoardSort,
  BoardSummary,
} from './types';

export interface BoardListScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  boards: readonly BoardSummary[];
  /** Left out where `boards` are only the active ones. */
  filter?: BoardFilter;
  onFilterChange?: (filter: BoardFilter) => void;
  /** Left out where the order cannot be changed. */
  sort?: BoardSort;
  onSortChange?: (sort: BoardSort) => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  canManage?: boolean;
  hasMore?: boolean;
  onLoadMore?: () => void;
  onOpenBoard: (board: BoardSummary) => void;
  onCreateBoard?: () => void;
  onBoardAction?: (board: BoardSummary, action: BoardAction) => void;
  onBack?: () => void;
  onRetry?: () => void;
  /** Pull to refresh; left out where the screen has none. */
  onRefresh?: () => void;
  refreshing?: boolean;
  errorDescription?: string;
}

export function BoardListScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  boards,
  filter = 'active',
  onFilterChange,
  sort = 'default',
  onSortChange,
  searchQuery,
  onSearchQueryChange,
  canManage = true,
  hasMore = false,
  onLoadMore,
  onOpenBoard,
  onCreateBoard,
  onBoardAction,
  onBack,
  onRetry,
  onRefresh,
  refreshing = false,
  errorDescription,
}: BoardListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [menuBoard, setMenuBoard] = useState<BoardSummary | null>(null);
  const query = normalizeSearchText(searchQuery);

  const visibleBoards = useMemo(() => {
    const byFilter = boards.filter((board) => {
      switch (filter) {
        case 'all':
          return true;
        case 'active':
          return !board.archived && !board.recentlyDeleted;
        case 'archived':
          return Boolean(board.archived) && !board.recentlyDeleted;
        case 'recentlyDeleted':
          return Boolean(board.recentlyDeleted);
      }
    });
    if (!query) return byFilter;
    return byFilter.filter((b) =>
      matchesSearchQuery(
        [b.name ?? m.taskEstimatesUnnamedBoard, b.ticketPrefix],
        searchQuery
      )
    );
  }, [boards, filter, query, searchQuery, m.taskEstimatesUnnamedBoard]);

  const emptyCopy = (() => {
    switch (filter) {
      case 'archived':
        return {
          title: m.taskBoardsEmptyArchivedTitle,
          description: m.taskBoardsEmptyArchivedDescription,
        };
      case 'recentlyDeleted':
        return {
          title: m.taskBoardsEmptyDeletedTitle,
          description: m.taskBoardsEmptyDeletedDescription,
        };
      default:
        return {
          title: m.taskBoardsEmptyTitle,
          description:
            canManage && onCreateBoard
              ? m.taskBoardsEmptyDescription
              : undefined,
        };
    }
  })();

  const sortOptions = useMemo(
    () => [
      { value: 'default' as const, label: m.taskBoardsSortDefault },
      { value: 'nameAsc' as const, label: m.taskBoardsSortNameAsc },
      { value: 'nameDesc' as const, label: m.taskBoardsSortNameDesc },
      { value: 'newest' as const, label: m.taskBoardsSortNewest },
      { value: 'oldest' as const, label: m.taskBoardsSortOldest },
    ],
    [m]
  );

  const actionsForBoard = (
    board: BoardSummary
  ): readonly {
    action: BoardAction;
    label: string;
    destructive?: boolean;
  }[] => {
    if (board.recentlyDeleted) {
      return [
        { action: 'restore', label: m.taskBoardsRestore },
        {
          action: 'deleteForever',
          label: m.taskBoardsDeleteForever,
          destructive: true,
        },
      ];
    }
    if (board.archived) {
      return [
        { action: 'unarchive', label: m.taskBoardsUnarchive },
        { action: 'delete', label: m.taskBoardsDelete, destructive: true },
      ];
    }
    return [
      { action: 'edit', label: m.taskBoardsEdit },
      { action: 'duplicate', label: m.taskBoardsDuplicate },
      { action: 'archive', label: m.taskBoardsArchive },
      { action: 'delete', label: m.taskBoardsDelete, destructive: true },
    ];
  };

  return (
    <Screen
      title={m.taskBoardsTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        canManage && onCreateBoard ? (
          <IconButton
            testID="boards-create"
            icon="add"
            variant="primary"
            accessibilityLabel={m.taskBoardsCreate}
            onPress={onCreateBoard}
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={boards.length > 0}
        errorBanner={errorBanner}
        emptyIcon="albums-outline"
        onRetry={onRetry}
        onEmptyAction={canManage ? onCreateBoard : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: emptyCopy.title,
          emptyDescription: emptyCopy.description,
          emptyActionLabel: m.taskBoardsCreate,
          errorTitle: m.taskBoardsLoadError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.taskBoardsAccessDeniedTitle,
          noPermissionDescription: m.taskBoardsAccessDeniedDescription,
        }}
      >
        <FlatList
          data={visibleBoards}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          keyExtractor={(item) => item.id}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
          ListHeaderComponent={
            <View style={{ gap: theme.space['2'] }}>
              <SearchField
                testID="boards-search"
                value={searchQuery}
                onChangeText={onSearchQueryChange}
                placeholder={m.taskBoardsSearch}
                clearLabel={m.commonClearSearch}
              />
              {onFilterChange ? (
                <Tabs<BoardFilter>
                  testID="boards-filter-tabs"
                  scrollable
                  value={filter}
                  onChange={onFilterChange}
                  items={[
                    { key: 'active', label: m.taskBoardsFilterActive },
                    { key: 'all', label: m.taskBoardsFilterAll },
                    { key: 'archived', label: m.taskBoardsFilterArchived },
                    {
                      key: 'recentlyDeleted',
                      label: m.taskBoardsFilterRecentlyDeleted,
                    },
                  ]}
                />
              ) : null}
              {onSortChange ? (
                <Select<BoardSort>
                  testID="boards-sort-select"
                  label={m.sortBy}
                  value={sort}
                  options={sortOptions}
                  placeholder={m.placeholderSortBoards}
                  closeLabel={m.commonClose}
                  onChange={onSortChange}
                />
              ) : null}
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon={query ? 'search-outline' : 'albums-outline'}
              title={query ? m.commonNoSearchResults : emptyCopy.title}
              description={query ? undefined : emptyCopy.description}
              actionLabel={query ? m.commonClearSearch : undefined}
              onAction={query ? () => onSearchQueryChange('') : undefined}
            />
          }
          renderItem={({ item }) => {
            const title = item.name?.trim() || m.taskEstimatesUnnamedBoard;
            return (
              <Card>
                <View style={[styles.cardRow, { gap: theme.space['3'] }]}>
                  <Pressable
                    testID={`board-card-${item.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={title}
                    onPress={() => onOpenBoard(item)}
                    style={[
                      styles.flex,
                      styles.cardBody,
                      { gap: theme.space['1.5'] },
                    ]}
                  >
                    <Text variant="heading">{title}</Text>
                    <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
                      {item.ticketPrefix ? (
                        <Badge label={item.ticketPrefix} tone="blue" calm />
                      ) : null}
                      {item.archived ? (
                        <Badge
                          label={m.taskBoardsFilterArchived}
                          tone="orange"
                        />
                      ) : null}
                      {item.recentlyDeleted ? (
                        <Badge label={m.taskBoardsRecentlyDeleted} tone="red" />
                      ) : null}
                    </View>
                  </Pressable>
                  {canManage && onBoardAction ? (
                    <IconButton
                      testID={`board-menu-${item.id}`}
                      icon="ellipsis-horizontal"
                      accessibilityLabel={m.boardActionsLabel}
                      onPress={() => setMenuBoard(item)}
                    />
                  ) : null}
                </View>
              </Card>
            );
          }}
          ListFooterComponent={
            hasMore && onLoadMore ? (
              <Button
                label={m.commonLoadMore}
                variant="outline"
                onPress={onLoadMore}
                fullWidth
              />
            ) : null
          }
        />

        <Sheet
          visible={menuBoard !== null}
          onClose={() => setMenuBoard(null)}
          title={menuBoard?.name?.trim() || m.taskEstimatesUnnamedBoard}
          closeLabel={m.commonClose}
        >
          {menuBoard
            ? actionsForBoard(menuBoard).map((item, idx, arr) => (
                <ListRow
                  key={item.action}
                  title={item.label}
                  destructive={item.destructive}
                  divider={idx < arr.length - 1}
                  onPress={() => {
                    const target = menuBoard;
                    setMenuBoard(null);
                    onBoardAction?.(target, item.action);
                  }}
                />
              ))
            : null}
        </Sheet>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  cardBody: {
    minHeight: 44,
    justifyContent: 'center',
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  badges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
