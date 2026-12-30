import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, FlatList, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Checkbox,
  EmptyState,
  ErrorState,
  IconButton,
  Sheet,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  buildTaskBatchFeedback,
  type BatchFeedback,
} from './boardRecycleBinFeedback';
import { BoardRecycleBinDeleteConfirmSheet } from './BoardRecycleBinDeleteConfirmSheet';
import { BoardRecycleBinTaskRow } from './BoardRecycleBinTaskRow';
import {
  normalizeBatchResult,
  type BatchActionResult,
  type RecycleBinTask,
} from './boardTrashTypes';

export interface BoardRecycleBinSheetProps {
  /** Required account + workspace scope key; changing it resets selection and closes the sheet. */
  scopeKey: string;
  visible: boolean;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  boardId: string | null;
  tasks: readonly RecycleBinTask[];
  listNameById?: Readonly<Record<string, string>>;
  now?: Date;
  /** Permission to view the recycle bin. */
  canView?: boolean;
  /** Permission to restore deleted tasks. */
  canRestore?: boolean;
  /** Permission to permanently delete tasks from the recycle bin. */
  canDeleteForever?: boolean;
  onClose: () => void;
  onRefresh?: () => void | Promise<void>;
  onRetry?: () => void;
  onRestoreTasks?: (
    taskIds: readonly string[]
  ) => BatchActionResult | Promise<BatchActionResult>;
  onDeleteTasksForever?: (
    taskIds: readonly string[]
  ) => BatchActionResult | Promise<BatchActionResult>;
}

function RowDivider({ color }: { color: string }) {
  return <View style={[styles.divider, { backgroundColor: color }]} />;
}

export function BoardRecycleBinSheet({
  scopeKey,
  visible,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  boardId,
  tasks,
  listNameById,
  now,
  canView = true,
  canRestore = false,
  canDeleteForever = false,
  onClose,
  onRefresh,
  onRetry,
  onRestoreTasks,
  onDeleteTasksForever,
}: BoardRecycleBinSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [removedIds, setRemovedIds] = useState<readonly string[]>([]);
  const [failedMessagesById, setFailedMessagesById] = useState<
    Readonly<Record<string, string>>
  >({});
  const [batchFeedback, setBatchFeedback] = useState<BatchFeedback | null>(
    null
  );
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmPermanentChecked, setConfirmPermanentChecked] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const generationRef = useRef(0);
  const prevScopeRef = useRef(scopeKey);
  const prevBoardIdRef = useRef<string | null>(boardId);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const { isLocked, run } = useSubmitLock();
  const effectiveNow = useMemo(() => now ?? new Date(), [now]);

  const resetLocalState = useCallback(() => {
    generationRef.current += 1;
    setSelectedIds([]);
    setRemovedIds([]);
    setFailedMessagesById({});
    setBatchFeedback(null);
    setConfirmDeleteOpen(false);
    setConfirmPermanentChecked(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    const prevBoardId = prevBoardIdRef.current;
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const boardChanged = prevBoardId !== boardId;
    if (scopeChanged || boardChanged) {
      prevScopeRef.current = scopeKey;
      prevBoardIdRef.current = boardId;
      resetLocalState();
      if (
        (scopeChanged || (boardChanged && prevBoardId !== null)) &&
        visibleRef.current
      ) {
        onClose();
      }
    }
  }, [scopeKey, boardId, onClose, resetLocalState]);

  useEffect(() => {
    if (!visible) resetLocalState();
  }, [visible, resetLocalState]);

  const removedSet = useMemo(() => new Set(removedIds), [removedIds]);
  const visibleTasks = useMemo(
    () => tasks.filter((task) => !removedSet.has(task.id)),
    [tasks, removedSet]
  );

  useEffect(() => {
    const validIds = new Set(visibleTasks.map((task) => task.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [visibleTasks]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isLocked) return true;
      if (confirmDeleteOpen) {
        setConfirmDeleteOpen(false);
        setConfirmPermanentChecked(false);
        return true;
      }
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, isLocked, confirmDeleteOpen, onClose]);

  const isNoPermission = status === 'no-permission' || !canView;
  const allowRestore = !isNoPermission && canRestore && Boolean(onRestoreTasks);
  const allowDeleteForever =
    !isNoPermission && canDeleteForever && Boolean(onDeleteTasksForever);
  const hasAnyBulkAction = allowRestore || allowDeleteForever;

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedTasks = useMemo(
    () => visibleTasks.filter((task) => selectedSet.has(task.id)),
    [visibleTasks, selectedSet]
  );
  const allSelected =
    visibleTasks.length > 0 && selectedTasks.length === visibleTasks.length;
  const someSelected = selectedTasks.length > 0;

  const resolveTaskLabel = useCallback(
    (taskId: string) => {
      const match = tasks.find((task) => task.id === taskId);
      return match?.name?.trim() || m.taskBoardDetailUntitledTask;
    },
    [tasks, m.taskBoardDetailUntitledTask]
  );

  const isCurrentContext = (
    gen: number,
    scope: string,
    targetBoard: string | null
  ) =>
    generationRef.current === gen &&
    prevScopeRef.current === scope &&
    prevBoardIdRef.current === targetBoard;

  const handleRefresh = () => {
    if (isNoPermission || isLocked || refreshing || !onRefresh) return;
    const gen = ++generationRef.current;
    const capturedScope = scopeKey;
    const capturedBoard = boardId;
    setRefreshing(true);
    setBatchFeedback(null);
    Promise.resolve(onRefresh())
      .then(
        () => {
          if (!isCurrentContext(gen, capturedScope, capturedBoard)) return;
          setRemovedIds([]);
          setFailedMessagesById({});
        },
        () => undefined
      )
      .finally(() => {
        if (isCurrentContext(gen, capturedScope, capturedBoard)) {
          setRefreshing(false);
        }
      });
  };

  const runBatchAction = (
    kind: 'restore' | 'delete',
    handler: (
      ids: readonly string[]
    ) => BatchActionResult | Promise<BatchActionResult>
  ) => {
    const requestedIds = selectedTasks.map((task) => task.id);
    if (requestedIds.length === 0 || isLocked || refreshing) return;

    const gen = ++generationRef.current;
    const capturedScope = scopeKey;
    const capturedBoard = boardId;

    setBatchFeedback(null);
    run(async () => {
      let raw: BatchActionResult | undefined;
      let caughtError: unknown;
      try {
        raw = await handler(requestedIds);
      } catch (error: unknown) {
        caughtError = error;
      }

      if (!isCurrentContext(gen, capturedScope, capturedBoard)) return;

      const normalized = normalizeBatchResult(
        requestedIds,
        raw,
        caughtError,
        resolveTaskLabel,
        m.commonSomethingWentWrong
      );

      if (kind === 'delete') {
        setConfirmDeleteOpen(false);
        setConfirmPermanentChecked(false);
      }
      if (normalized.succeededIds.length > 0) {
        setRemovedIds((prev) =>
          Array.from(new Set([...prev, ...normalized.succeededIds]))
        );
      }

      setSelectedIds(normalized.failed.map((entry) => entry.id));

      const nextFailedMessages: Record<string, string> = {};
      for (const entry of normalized.failed) {
        if (entry.message?.trim()) {
          nextFailedMessages[entry.id] = entry.message.trim();
        }
      }
      setFailedMessagesById(nextFailedMessages);
      setBatchFeedback(
        buildTaskBatchFeedback(kind, normalized, resolveTaskLabel, locale)
      );
    });
  };

  const hasSavedContent = visibleTasks.length > 0;
  const retryHandler = onRetry ?? (onRefresh ? handleRefresh : undefined);
  const renderDivider = useCallback(
    () => <RowDivider color={theme.colors.border} />,
    [theme.colors.border]
  );

  const renderBody = () => {
    if (isNoPermission) {
      return (
        <EmptyState
          testID="recycle-bin-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.taskBoardsAccessDeniedTitle}
          description={m.taskBoardsAccessDeniedDescription}
        />
      );
    }
    if (offline && !hasSavedContent && status !== 'loading') {
      return (
        <EmptyState
          testID="recycle-bin-offline-empty"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={retryHandler ? m.commonRetry : undefined}
          onAction={retryHandler}
        />
      );
    }
    if (status === 'loading' && !(offline && hasSavedContent)) {
      return (
        <SkeletonRows
          testID="recycle-bin-loading"
          count={4}
          loadingLabel={m.commonLoading}
        />
      );
    }
    if (status === 'error' && !(offline && hasSavedContent)) {
      return (
        <ErrorState
          testID="recycle-bin-error"
          title={m.taskBoardDetailLoadError}
          description={errorDescription ?? m.commonSomethingWentWrong}
          retryLabel={retryHandler ? m.commonRetry : undefined}
          onRetry={retryHandler}
        />
      );
    }

    return (
      <View style={[styles.body, { gap: theme.space['3'] }]}>
        <View style={[styles.subHeader, { gap: theme.space['2'] }]}>
          <Text variant="body-sm" tone="muted" style={styles.flex}>
            {m.taskBoardDetailRecycleBinDescription}
          </Text>
          {onRefresh ? (
            <IconButton
              testID="recycle-bin-refresh"
              icon="refresh-outline"
              accessibilityLabel={m.taskBoardDetailRefresh}
              disabled={isLocked || refreshing}
              onPress={handleRefresh}
            />
          ) : null}
        </View>

        {offline ? (
          <Banner
            testID="recycle-bin-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={retryHandler ? m.commonRetry : undefined}
            onAction={retryHandler}
          />
        ) : null}

        {errorBanner ? (
          <Banner
            testID="recycle-bin-error-banner"
            tone="error"
            title={errorBanner}
            actionLabel={retryHandler ? m.commonRetry : undefined}
            onAction={retryHandler}
          />
        ) : null}

        {batchFeedback ? (
          <Banner
            testID="recycle-bin-batch-banner"
            tone={batchFeedback.tone}
            title={batchFeedback.title}
          />
        ) : null}

        {status === 'empty' || visibleTasks.length === 0 ? (
          <EmptyState
            testID="recycle-bin-empty"
            icon="trash-outline"
            tone="gray"
            title={m.taskBoardDetailRecycleBinEmpty}
            description={m.taskBoardDetailRecycleBinEmptyHint}
          />
        ) : (
          <View style={[styles.listWrap, { gap: theme.space['2'] }]}>
            {hasAnyBulkAction ? (
              <Checkbox
                testID="recycle-bin-select-all"
                checked={allSelected}
                disabled={isLocked}
                accessibilityLabel={
                  allSelected
                    ? m.boardTrashDeselectAllLabel
                    : m.boardTrashSelectAllLabel
                }
                label={
                  someSelected
                    ? formatMessage(
                        m.taskBoardDetailSelectedCount,
                        {
                          selected: selectedTasks.length,
                          total: visibleTasks.length,
                        },
                        locale
                      )
                    : formatMessage(
                        m.taskBoardDetailDeletedTasksCount,
                        { count: visibleTasks.length },
                        locale
                      )
                }
                onChange={(checked) =>
                  setSelectedIds(checked ? visibleTasks.map((t) => t.id) : [])
                }
              />
            ) : (
              <Text variant="ui-sm" tone="muted">
                {formatMessage(
                  m.taskBoardDetailDeletedTasksCount,
                  { count: visibleTasks.length },
                  locale
                )}
              </Text>
            )}

            <FlatList
              testID="recycle-bin-list"
              data={visibleTasks}
              keyExtractor={(item) => item.id}
              refreshing={refreshing}
              onRefresh={onRefresh && !isLocked ? handleRefresh : undefined}
              ItemSeparatorComponent={renderDivider}
              renderItem={({ item }) => (
                <BoardRecycleBinTaskRow
                  task={item}
                  listName={
                    item.listId ? listNameById?.[item.listId] : undefined
                  }
                  selected={selectedSet.has(item.id)}
                  selectable={hasAnyBulkAction}
                  disabled={isLocked}
                  failedMessage={failedMessagesById[item.id] ?? null}
                  locale={locale}
                  now={effectiveNow}
                  onToggleSelect={(checked) => {
                    if (!hasAnyBulkAction || isLocked) return;
                    setSelectedIds((prev) =>
                      checked
                        ? prev.includes(item.id)
                          ? prev
                          : [...prev, item.id]
                        : prev.filter((id) => id !== item.id)
                    );
                  }}
                />
              )}
            />
          </View>
        )}
      </View>
    );
  };

  return (
    <>
      <Sheet
        testID="board-recycle-bin-sheet"
        visible={visible}
        onClose={() => {
          if (!isLocked) onClose();
        }}
        dismissDisabled={isLocked}
        title={m.taskBoardDetailRecycleBin}
        closeLabel={m.commonClose}
        scrollable={false}
        footer={
          !isNoPermission && hasAnyBulkAction && someSelected ? (
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              {allowRestore && onRestoreTasks ? (
                <Button
                  testID="recycle-bin-restore"
                  label={formatMessage(
                    m.taskBoardDetailRestoreTasks,
                    { count: selectedTasks.length },
                    locale
                  )}
                  variant="outline"
                  icon="arrow-undo-outline"
                  loading={isLocked && !confirmDeleteOpen}
                  disabled={isLocked || refreshing}
                  onPress={() => runBatchAction('restore', onRestoreTasks)}
                  style={styles.flex}
                />
              ) : null}
              {allowDeleteForever && onDeleteTasksForever ? (
                <Button
                  testID="recycle-bin-delete"
                  label={formatMessage(
                    m.taskBoardDetailDeleteTasks,
                    { count: selectedTasks.length },
                    locale
                  )}
                  variant="destructive"
                  icon="trash-outline"
                  disabled={isLocked || refreshing}
                  onPress={() => {
                    setConfirmPermanentChecked(false);
                    setConfirmDeleteOpen(true);
                  }}
                  style={styles.flex}
                />
              ) : null}
            </View>
          ) : undefined
        }
      >
        {renderBody()}
      </Sheet>

      <BoardRecycleBinDeleteConfirmSheet
        visible={visible && confirmDeleteOpen && allowDeleteForever}
        selectedTasks={selectedTasks}
        confirmed={confirmPermanentChecked}
        busy={isLocked || refreshing}
        locale={locale}
        onChangeConfirmed={setConfirmPermanentChecked}
        onCancel={() => {
          setConfirmDeleteOpen(false);
          setConfirmPermanentChecked(false);
        }}
        onConfirm={() => {
          if (
            !allowDeleteForever ||
            !onDeleteTasksForever ||
            !confirmPermanentChecked
          ) {
            return;
          }
          runBatchAction('delete', onDeleteTasksForever);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { flexShrink: 1 },
  subHeader: { flexDirection: 'row', alignItems: 'center' },
  listWrap: { flexShrink: 1 },
  divider: { height: StyleSheet.hairlineWidth, width: '100%' },
  footerRow: { flexDirection: 'row', alignItems: 'center' },
});
