import React, { useMemo, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  SectionList,
  StyleSheet,
  View,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { BoardKanbanColumn } from './BoardKanbanColumn';
import { BoardTaskCard } from './BoardTaskCard';
import { MoveTaskSheet } from './MoveTaskSheet';
import type { BoardListColumn, BoardTaskItem, BoardViewMode } from './types';

export interface BoardDetailScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  boardName: string | null;
  lists: readonly BoardListColumn[];
  tasks: readonly BoardTaskItem[];
  viewMode: BoardViewMode;
  onViewModeChange: (mode: BoardViewMode) => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  onOpenTask: (task: BoardTaskItem) => void;
  onToggleTaskComplete?: (task: BoardTaskItem) => void;
  onCreateTask?: (listId: string) => void;
  onCreateList?: () => void;
  onMoveTask?: (task: BoardTaskItem, listId: string) => void;
  /** The task that is being moved; no other can be until it is there. */
  movingTaskId?: string | null;
  /** `tasks` are not all of the board's. */
  hasMore?: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  /** One line above the lists. */
  note?: string | null;
  /** Pull to refresh; left out where the screen has none. */
  onRefresh?: () => void;
  refreshing?: boolean;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface ListSection {
  list: BoardListColumn;
  data: readonly BoardTaskItem[];
}

export function BoardDetailScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  boardName,
  lists,
  tasks,
  viewMode,
  onViewModeChange,
  searchQuery,
  onSearchQueryChange,
  onOpenTask,
  onToggleTaskComplete,
  onCreateTask,
  onCreateList,
  onMoveTask,
  movingTaskId = null,
  hasMore = false,
  onLoadMore,
  loadingMore = false,
  note,
  onRefresh,
  refreshing = false,
  onBack,
  onRetry,
  errorDescription,
}: BoardDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const title = boardName?.trim() || m.taskBoardDetailUntitledBoard;
  const query = normalizeSearchText(searchQuery);
  const [toMove, setToMove] = useState<BoardTaskItem | null>(null);
  const refreshControl = onRefresh ? (
    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
  ) : undefined;

  const filteredTasks = useMemo(() => {
    if (!query) return tasks;
    return tasks.filter((t) =>
      matchesSearchQuery(
        [t.title, t.description, ...(t.labels?.map((l) => l.name) ?? [])],
        searchQuery
      )
    );
  }, [tasks, query, searchQuery]);

  const sections = useMemo<readonly ListSection[]>(
    () =>
      lists.map((list) => ({
        list,
        data: filteredTasks.filter((t) => t.listId === list.id),
      })),
    [lists, filteredTasks]
  );

  return (
    <Screen
      title={title}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        onCreateList ? (
          <IconButton
            testID="board-detail-create-list"
            icon="add"
            accessibilityLabel={m.taskBoardDetailCreateList}
            onPress={onCreateList}
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={lists.length > 0}
        errorBanner={errorBanner}
        emptyIcon="albums-outline"
        onRetry={onRetry}
        onEmptyAction={onCreateList}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.taskBoardDetailNoListsTitle,
          emptyDescription: m.taskBoardDetailNoListsDescription,
          emptyActionLabel: m.taskBoardDetailCreateList,
          errorTitle: m.taskBoardDetailLoadError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.taskBoardsAccessDeniedTitle,
          noPermissionDescription: m.taskBoardsAccessDeniedDescription,
        }}
      >
        {lists.length === 0 ? (
          <View style={styles.center}>
            <EmptyState
              icon="albums-outline"
              title={m.taskBoardDetailNoListsTitle}
              description={
                onCreateList ? m.taskBoardDetailNoListsDescription : undefined
              }
              actionLabel={
                onCreateList ? m.taskBoardDetailCreateList : undefined
              }
              onAction={onCreateList}
            />
          </View>
        ) : (
          <View style={styles.flex}>
            <View
              style={{
                paddingHorizontal: theme.mobile.gutter,
                paddingTop: theme.space['3'],
                gap: theme.space['2'],
              }}
            >
              <SearchField
                testID="board-detail-search"
                value={searchQuery}
                onChangeText={onSearchQueryChange}
                placeholder={m.taskBoardDetailSearchTasks}
                clearLabel={m.commonClearSearch}
              />
              <Tabs<BoardViewMode>
                testID="board-detail-view-tabs"
                value={viewMode}
                onChange={onViewModeChange}
                items={[
                  { key: 'kanban', label: m.taskBoardDetailKanbanView },
                  { key: 'list', label: m.taskBoardDetailListView },
                ]}
              />
              {note ? (
                <Text variant="body-sm" tone="muted">
                  {note}
                </Text>
              ) : null}
              {hasMore && onLoadMore ? (
                <Button
                  testID="board-detail-load-more"
                  label={m.commonLoadMore}
                  variant="outline"
                  loading={loadingMore}
                  onPress={onLoadMore}
                />
              ) : null}
            </View>

            {viewMode === 'kanban' ? (
              <FlatList
                horizontal
                data={sections}
                keyExtractor={(item) => item.list.id}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{
                  paddingHorizontal: theme.mobile.gutter,
                  paddingVertical: theme.space['3'],
                  gap: theme.space['3'],
                }}
                renderItem={({ item }) => (
                  <BoardKanbanColumn
                    list={item.list}
                    tasks={item.data}
                    locale={locale}
                    isFiltering={query.length > 0}
                    onOpenTask={onOpenTask}
                    onToggleTaskComplete={onToggleTaskComplete}
                    onCreateTask={onCreateTask}
                    onMoveTask={onMoveTask ? setToMove : undefined}
                    moveDisabled={movingTaskId !== null}
                    partial={hasMore}
                    refreshControl={refreshControl}
                  />
                )}
              />
            ) : (
              <SectionList<BoardTaskItem, ListSection>
                sections={sections}
                refreshControl={refreshControl}
                keyExtractor={(item) => item.id}
                stickySectionHeadersEnabled={false}
                contentContainerStyle={{
                  paddingHorizontal: theme.mobile.gutter,
                  paddingVertical: theme.space['3'],
                  gap: theme.space['2'],
                }}
                renderSectionHeader={({ section }) => (
                  <View
                    style={[
                      styles.listSectionHeader,
                      { paddingTop: theme.space['2'], gap: theme.space['2'] },
                    ]}
                  >
                    <Text
                      variant="ui"
                      accessibilityRole="header"
                      style={styles.flex}
                    >
                      {section.list.name}
                    </Text>
                    <Badge
                      label={`${section.data.length}${hasMore ? '+' : ''}`}
                      tone={section.list.tone ?? 'gray'}
                      calm
                    />
                    {onCreateTask ? (
                      <IconButton
                        testID={`list-add-task-${section.list.id}`}
                        icon="add"
                        accessibilityLabel={m.taskBoardDetailCreateTask}
                        onPress={() => onCreateTask(section.list.id)}
                      />
                    ) : null}
                  </View>
                )}
                renderSectionFooter={({ section }) =>
                  section.data.length === 0 ? (
                    <Text variant="body-sm" tone="muted">
                      {hasMore
                        ? m.taskNoneLoaded
                        : query
                          ? m.taskBoardDetailNoMatchingTasks
                          : m.taskBoardDetailNoTasksInList}
                    </Text>
                  ) : null
                }
                renderItem={({ item }) => (
                  <BoardTaskCard
                    task={item}
                    locale={locale}
                    onPress={() => onOpenTask(item)}
                    onToggleComplete={
                      onToggleTaskComplete
                        ? () => onToggleTaskComplete(item)
                        : undefined
                    }
                    onMove={onMoveTask ? () => setToMove(item) : undefined}
                    moveDisabled={movingTaskId !== null}
                  />
                )}
              />
            )}
          </View>
        )}
        {onMoveTask ? (
          <MoveTaskSheet
            task={toMove}
            lists={lists}
            locale={locale}
            onMove={onMoveTask}
            onClose={() => setToMove(null)}
          />
        ) : null}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center' },
  listSectionHeader: { flexDirection: 'row', alignItems: 'center' },
});
