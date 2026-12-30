import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  ListRow,
  matchesSearchQuery,
  normalizeSearchText,
  SearchField,
  Sheet,
  SkeletonRows,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  isActiveBoardOption,
  type QuickAddBoardOption,
} from '../boards/boardTrashTypes';

export interface TaskBoardPickerSheetProps {
  /** Required account + workspace scope key; changing it resets state and closes the sheet. */
  scopeKey: string;
  /** Active workspace ID; only active boards belonging to this workspace can be chosen. */
  workspaceId: string;
  visible: boolean;
  status: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  boards: readonly QuickAddBoardOption[];
  selectedBoardId?: string | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  loadMoreError?: string | null;
  errorDescription?: string;
  canChooseBoard?: boolean;
  onSelectBoard: (board: QuickAddBoardOption) => void;
  onLoadMore?: () => void | Promise<void>;
  onRetry?: () => void;
  onClose: () => void;
}

export function TaskBoardPickerSheet({
  scopeKey,
  workspaceId,
  visible,
  status,
  offline = false,
  locale = 'en',
  boards,
  selectedBoardId = null,
  hasMore = false,
  loadingMore = false,
  loadMoreError = null,
  errorDescription,
  canChooseBoard = true,
  onSelectBoard,
  onLoadMore,
  onRetry,
  onClose,
}: TaskBoardPickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [searchQuery, setSearchQuery] = useState('');

  const prevScopeRef = useRef(scopeKey);
  const prevWorkspaceRef = useRef(workspaceId);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const loadMoreLock = useSubmitLock({ locked: loadingMore });

  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const workspaceChanged = prevWorkspaceRef.current !== workspaceId;
    if (scopeChanged || workspaceChanged) {
      prevScopeRef.current = scopeKey;
      prevWorkspaceRef.current = workspaceId;
      setSearchQuery('');
      if (visibleRef.current) {
        onClose();
      }
    }
  }, [scopeKey, workspaceId, onClose]);

  useEffect(() => {
    if (!visible) {
      setSearchQuery('');
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  const isNoPermission = status === 'no-permission' || !canChooseBoard;

  const activeWorkspaceBoards = useMemo(() => {
    const seen = new Set<string>();
    const deduped: QuickAddBoardOption[] = [];
    for (const board of boards) {
      if (!isActiveBoardOption(board, workspaceId)) continue;
      if (seen.has(board.id)) continue;
      seen.add(board.id);
      deduped.push(board);
    }
    return deduped;
  }, [boards, workspaceId]);

  const query = normalizeSearchText(searchQuery);
  const visibleBoards = useMemo(() => {
    if (!query) return activeWorkspaceBoards;
    return activeWorkspaceBoards.filter((board) =>
      matchesSearchQuery(
        [board.name ?? m.taskBoardDetailUntitledBoard],
        searchQuery
      )
    );
  }, [
    activeWorkspaceBoards,
    query,
    searchQuery,
    m.taskBoardDetailUntitledBoard,
  ]);

  const hasSavedBoards = activeWorkspaceBoards.length > 0;

  const handleLoadMore = () => {
    if (!onLoadMore || loadMoreLock.isLocked) return;
    loadMoreLock.run(() => onLoadMore());
  };

  const renderContent = () => {
    if (isNoPermission) {
      return (
        <EmptyState
          testID="board-picker-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.screenNoPermissionTitle}
          description={m.screenNoPermissionDescription}
        />
      );
    }

    if (offline && !hasSavedBoards && status !== 'loading') {
      return (
        <EmptyState
          testID="board-picker-offline-empty"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      );
    }

    if (status === 'loading' && !(offline && hasSavedBoards)) {
      return (
        <SkeletonRows
          testID="board-picker-loading"
          count={4}
          loadingLabel={m.commonLoading}
        />
      );
    }

    if (status === 'error' && !(offline && hasSavedBoards)) {
      return (
        <ErrorState
          testID="board-picker-error"
          title={m.commonSomethingWentWrong}
          description={errorDescription ?? m.taskBoardsLoadError}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (status === 'empty' || activeWorkspaceBoards.length === 0) {
      return (
        <EmptyState
          testID="board-picker-empty"
          icon="albums-outline"
          tone="gray"
          title={m.tasksNoBoardsToChoose}
        />
      );
    }

    return (
      <View style={[styles.body, { gap: theme.space['3'] }]}>
        {offline ? (
          <Banner
            testID="board-picker-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        <SearchField
          testID="board-picker-search"
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder={m.taskBoardsSearch}
          clearLabel={m.commonClearSearch}
        />

        <FlatList
          testID="board-picker-list"
          data={visibleBoards}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <EmptyState
              icon="search-outline"
              tone="gray"
              title={m.commonNoSearchResults}
              actionLabel={query ? m.commonClearSearch : undefined}
              onAction={query ? () => setSearchQuery('') : undefined}
            />
          }
          renderItem={({ item, index }) => {
            const name = item.name?.trim() || m.taskBoardDetailUntitledBoard;
            const isSelected = item.id === selectedBoardId;
            return (
              <ListRow
                testID={`board-picker-item-${item.id}`}
                title={name}
                leadingIcon="albums-outline"
                selected={isSelected}
                divider={index < visibleBoards.length - 1}
                onPress={() => {
                  onSelectBoard(item);
                  onClose();
                }}
              />
            );
          }}
          ListFooterComponent={
            loadMoreLock.isLocked ? (
              <View style={{ marginTop: theme.space['2'] }}>
                <SkeletonRows count={1} loadingLabel={m.commonLoading} />
              </View>
            ) : loadMoreError ? (
              <View style={{ marginTop: theme.space['2'] }}>
                <Banner
                  testID="board-picker-load-more-error"
                  tone="error"
                  title={loadMoreError}
                  actionLabel={onLoadMore ? m.commonRetry : undefined}
                  onAction={onLoadMore ? handleLoadMore : undefined}
                />
              </View>
            ) : hasMore && onLoadMore ? (
              <View style={{ marginTop: theme.space['2'] }}>
                <Button
                  testID="board-picker-load-more"
                  label={m.timerHistoryLoadMore}
                  variant="outline"
                  onPress={handleLoadMore}
                  fullWidth
                />
              </View>
            ) : null
          }
        />
      </View>
    );
  };

  return (
    <Sheet
      testID="task-board-picker-sheet"
      visible={visible}
      onClose={onClose}
      title={m.tasksChooseBoard}
      closeLabel={m.commonClose}
      scrollable={false}
    >
      {renderContent()}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    flexShrink: 1,
  },
});
