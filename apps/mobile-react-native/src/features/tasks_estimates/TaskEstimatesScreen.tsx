import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  Tabs,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import { TaskEstimateFormSheet } from './TaskEstimateFormSheet';
import { TaskLabelFormSheet } from './TaskLabelFormSheet';
import {
  estimationMethodDescription,
  estimationMethodLabel,
  normalizeTaskLabelColor,
  type TaskEstimateBoard,
  type TaskEstimateUpdateDraft,
  type TaskEstimatesTab,
  type TaskLabel,
  type TaskLabelDraft,
} from './types';

export interface TaskEstimatesScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it closes sheets/dialogs, drops drafts, and ignores late answers. */
  scopeKey: string;
  activeTab: TaskEstimatesTab;
  onTabChange: (tab: TaskEstimatesTab) => void;
  boards: readonly TaskEstimateBoard[];
  labels: readonly TaskLabel[];
  canManage?: boolean;
  saving?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onUpdateBoardEstimation?: (
    draft: TaskEstimateUpdateDraft
  ) => void | Promise<void>;
  onSaveLabel?: (draft: TaskLabelDraft) => void | Promise<void>;
  onDeleteLabel?: (label: TaskLabel) => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface BoardTileProps {
  board: TaskEstimateBoard;
  locale: Locale;
  canManage: boolean;
  unnamedLabel: string;
  extendedBadgeLabel: string;
  onSelect: (board: TaskEstimateBoard) => void;
}

const EstimateBoardRow = React.memo(function EstimateBoardRow({
  board,
  locale,
  canManage,
  unnamedLabel,
  extendedBadgeLabel,
  onSelect,
}: BoardTileProps) {
  const theme = useTheme();
  const method = board.estimationType ?? 'none';
  const title = board.name?.trim() || unnamedLabel;
  const description = estimationMethodDescription(locale, method, {
    isExtended: board.extendedEstimation,
    allowZeroEstimates: board.allowZeroEstimates,
  });

  return (
    <Card
      testID={`estimate-board-${board.id}`}
      onPress={canManage ? () => onSelect(board) : undefined}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={{ gap: theme.space['1.5'] }}>
        <Text variant="ui">{title}</Text>
        <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
          <Badge
            label={estimationMethodLabel(locale, method)}
            tone={method === 'none' ? 'neutral' : 'blue'}
            calm
          />
          {board.estimationType !== null && board.extendedEstimation ? (
            <Badge label={extendedBadgeLabel} tone="purple" calm />
          ) : null}
        </View>
        <Text variant="body-sm" tone="muted">
          {description}
        </Text>
      </View>
    </Card>
  );
});

interface LabelRowProps {
  label: TaskLabel;
  canManage: boolean;
  editLabel: string;
  deleteLabel: string;
  onEdit: (label: TaskLabel) => void;
  onDelete: (label: TaskLabel) => void;
}

const TaskLabelRow = React.memo(function TaskLabelRow({
  label,
  canManage,
  editLabel,
  deleteLabel,
  onEdit,
  onDelete,
}: LabelRowProps) {
  const theme = useTheme();
  const dotColor = normalizeTaskLabelColor(label.color) ?? theme.colors.primary;

  return (
    <Card
      testID={`task-label-${label.id}`}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={[styles.labelRow, { gap: theme.space['3'] }]}>
        <View
          style={[
            styles.dot,
            { backgroundColor: dotColor, borderColor: theme.colors.border },
          ]}
        />
        <Text variant="ui" numberOfLines={1} style={styles.flex}>
          {label.name}
        </Text>
        {canManage ? (
          <View style={styles.actions}>
            <IconButton
              icon="create-outline"
              accessibilityLabel={`${editLabel} ${label.name}`}
              onPress={() => onEdit(label)}
              testID={`task-label-edit-${label.id}`}
            />
            <IconButton
              icon="trash-outline"
              variant="destructive"
              accessibilityLabel={`${deleteLabel} ${label.name}`}
              onPress={() => onDelete(label)}
              testID={`task-label-delete-${label.id}`}
            />
          </View>
        ) : null}
      </View>
    </Card>
  );
});

export function TaskEstimatesScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey,
  activeTab,
  onTabChange,
  boards,
  labels,
  canManage = false,
  saving = false,
  refreshing = false,
  onRefresh,
  onUpdateBoardEstimation,
  onSaveLabel,
  onDeleteLabel,
  onActionError,
  onRetry,
  onBack,
}: TaskEstimatesScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [editingBoard, setEditingBoard] = useState<TaskEstimateBoard | null>(
    null
  );
  const [labelSheetOpen, setLabelSheetOpen] = useState(false);
  const [editingLabel, setEditingLabel] = useState<TaskLabel | null>(null);
  const [deletingLabel, setDeletingLabel] = useState<TaskLabel | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const scopeEpochRef = useRef(0);
  const pendingEpochRef = useRef(0);

  useEffect(() => {
    scopeEpochRef.current += 1;
    setEditingBoard(null);
    setLabelSheetOpen(false);
    setEditingLabel(null);
    setDeletingLabel(null);
    setDeleteError(null);
  }, [scopeKey]);

  useEffect(() => {
    if (isNoPermission || !canManage) {
      setEditingBoard(null);
      setLabelSheetOpen(false);
      setEditingLabel(null);
      setDeletingLabel(null);
      setDeleteError(null);
    }
  }, [isNoPermission, canManage]);

  useEffect(
    () => () => {
      scopeEpochRef.current += 1;
    },
    []
  );

  const { isLocked: isDeletingLabel, run: runDeleteLabel } = useSubmitLock({
    locked: saving,
    onError: (error) => {
      if (pendingEpochRef.current !== scopeEpochRef.current) return;
      setDeleteError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onActionError?.(error);
    },
  });

  const tabs = useMemo<readonly TabItem<TaskEstimatesTab>[]>(
    () => [
      { key: 'estimates', label: m.taskEstimatesTitle },
      { key: 'labels', label: m.taskLabelsTab },
    ],
    [m.taskEstimatesTitle, m.taskLabelsTab]
  );

  const renderBoard = useCallback(
    ({ item }: ListRenderItemInfo<TaskEstimateBoard>) => (
      <EstimateBoardRow
        board={item}
        locale={locale}
        canManage={canManage && onUpdateBoardEstimation !== undefined}
        unnamedLabel={m.taskEstimatesUnnamedBoard}
        extendedBadgeLabel={m.taskEstimatesExtendedBadge}
        onSelect={setEditingBoard}
      />
    ),
    [
      canManage,
      locale,
      m.taskEstimatesExtendedBadge,
      m.taskEstimatesUnnamedBoard,
      onUpdateBoardEstimation,
    ]
  );

  const renderLabel = useCallback(
    ({ item }: ListRenderItemInfo<TaskLabel>) => (
      <TaskLabelRow
        label={item}
        canManage={canManage}
        editLabel={m.taskLabelsEdit}
        deleteLabel={m.taskLabelsDelete}
        onEdit={(target) => {
          setEditingLabel(target);
          setLabelSheetOpen(true);
        }}
        onDelete={(target) => {
          setDeleteError(null);
          setDeletingLabel(target);
        }}
      />
    ),
    [canManage, m.taskLabelsDelete, m.taskLabelsEdit]
  );

  const isLabelsTab = activeTab === 'labels';
  const hasSavedContent = isLabelsTab ? labels.length > 0 : boards.length > 0;
  const deletingLabelName = deletingLabel?.name.trim() ?? '';
  const deleteLabelDescription =
    deletingLabelName.length > 0
      ? formatMessage(
          m.taskLabelsDeleteConfirmNamed,
          { name: deletingLabelName },
          locale
        )
      : m.taskLabelsDeleteConfirm;

  return (
    <Screen
      title={m.taskEstimatesTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission &&
        canManage &&
        activeTab === 'labels' &&
        onSaveLabel ? (
          <IconButton
            icon="add"
            variant="primary"
            accessibilityLabel={m.taskLabelsCreate}
            onPress={() => {
              setEditingLabel(null);
              setLabelSheetOpen(true);
            }}
            testID="task-labels-create"
          />
        ) : null
      }
    >
      {!isNoPermission ? (
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['2'],
          }}
        >
          <Tabs<TaskEstimatesTab>
            items={tabs}
            value={activeTab}
            onChange={onTabChange}
            testID="task-estimates-tabs"
          />
        </View>
      ) : null}

      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={deleteError ?? errorBanner}
        emptyIcon={isLabelsTab ? 'pricetag-outline' : 'calculator-outline'}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: isLabelsTab
            ? m.taskLabelsEmptyTitle
            : m.taskEstimatesNoBoardsTitle,
          emptyDescription: isLabelsTab
            ? m.taskLabelsEmptyDescription
            : m.taskEstimatesNoBoardsDescription,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription:
            activeTab === 'estimates' ? m.taskBoardsLoadError : undefined,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.taskEstimatesAccessDeniedTitle,
          noPermissionDescription: m.taskEstimatesAccessDeniedDescription,
        }}
      >
        {activeTab === 'estimates' ? (
          <FlatList
            data={boards}
            keyExtractor={(item) => item.id}
            renderItem={renderBoard}
            refreshControl={
              onRefresh ? (
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
              ) : undefined
            }
            ListEmptyComponent={
              <EmptyState
                icon="calculator-outline"
                title={m.taskEstimatesNoBoardsTitle}
                description={m.taskEstimatesNoBoardsDescription}
              />
            }
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
            }}
          />
        ) : (
          <FlatList
            data={labels}
            keyExtractor={(item) => item.id}
            renderItem={renderLabel}
            refreshControl={
              onRefresh ? (
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
              ) : undefined
            }
            ListEmptyComponent={
              <EmptyState
                icon="pricetag-outline"
                title={m.taskLabelsEmptyTitle}
                description={m.taskLabelsEmptyDescription}
              />
            }
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
            }}
          />
        )}
      </ScreenStateGate>

      {!isNoPermission && canManage ? (
        <>
          <TaskEstimateFormSheet
            board={editingBoard}
            locale={locale}
            scopeKey={scopeKey}
            canManage={canManage}
            saving={saving}
            onClose={() => setEditingBoard(null)}
            onSave={onUpdateBoardEstimation}
            onSaveError={onActionError}
          />
          <TaskLabelFormSheet
            visible={labelSheetOpen}
            initialLabel={editingLabel}
            locale={locale}
            scopeKey={scopeKey}
            canManage={canManage}
            saving={saving}
            onClose={() => setLabelSheetOpen(false)}
            onSave={onSaveLabel}
            onSaveError={onActionError}
          />
          <Dialog
            visible={deletingLabel !== null}
            title={m.taskLabelsDelete}
            description={deleteLabelDescription}
            confirmLabel={m.taskLabelsDelete}
            cancelLabel={m.commonCancel}
            destructive
            confirmLoading={isDeletingLabel}
            onCancel={() => {
              if (!isDeletingLabel) setDeletingLabel(null);
            }}
            onConfirm={() => {
              const target = deletingLabel;
              if (!target || !onDeleteLabel) return;
              const epoch = scopeEpochRef.current;
              pendingEpochRef.current = epoch;
              setDeleteError(null);
              runDeleteLabel(async () => {
                await onDeleteLabel(target);
                if (epoch !== scopeEpochRef.current) return;
                setDeletingLabel(null);
              });
            }}
            testID="task-label-delete-dialog"
          >
            {deleteError ? (
              <Banner
                tone="error"
                title={deleteError}
                testID="task-label-delete-error"
              />
            ) : null}
          </Dialog>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap' },
  labelRow: { flexDirection: 'row', alignItems: 'center' },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 1 },
  actions: { flexDirection: 'row', alignItems: 'center' },
});
