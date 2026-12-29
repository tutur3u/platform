import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import type { CalendarDay } from '../../logic/tasks/board-detail';
import {
  Banner,
  Button,
  DateField,
  EmptyState,
  ErrorState,
  IconButton,
  Select,
  SkeletonRows,
  TextField,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  formatQuickAddDueDay,
  TASK_TITLE_MAX_LENGTH,
  type QuickAddBoardOption,
  type QuickAddListOption,
} from '../boards/boardTrashTypes';
import type { TaskPriority } from './types';

type PrioritySelectValue = 'critical' | 'high' | 'normal' | 'low' | '__none__';

export interface MyTaskQuickAddFormFieldsProps {
  locale: Locale;
  isEditing: boolean;
  offline: boolean;
  disabled: boolean;
  title: string;
  titleError?: string;
  canChooseBoard: boolean;
  selectedBoard: QuickAddBoardOption | null;
  lists: readonly QuickAddListOption[];
  selectedListId: string | null;
  loadingLists: boolean;
  failedLists: boolean;
  priority: TaskPriority;
  dueDay: CalendarDay | null;
  dueDateLabel: string | null;
  hasDatePicker: boolean;
  saveError: string | null;
  onChangeTitle: (title: string) => void;
  onSubmitTitle: () => void;
  onOpenBoardPicker: () => void;
  onRetryLists: () => void;
  onChangeListId: (listId: string) => void;
  onChangePriority: (priority: TaskPriority) => void;
  onPickDueDate: () => void;
  onClearDueDate: () => void;
}

export function MyTaskQuickAddFormFields({
  locale,
  isEditing,
  offline,
  disabled,
  title,
  titleError,
  canChooseBoard,
  selectedBoard,
  lists,
  selectedListId,
  loadingLists,
  failedLists,
  priority,
  dueDay,
  dueDateLabel,
  hasDatePicker,
  saveError,
  onChangeTitle,
  onSubmitTitle,
  onOpenBoardPicker,
  onRetryLists,
  onChangeListId,
  onChangePriority,
  onPickDueDate,
  onClearDueDate,
}: MyTaskQuickAddFormFieldsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const priorityOptions = useMemo<
    readonly { value: PrioritySelectValue; label: string }[]
  >(
    () => [
      { value: '__none__', label: m.tasksPriorityNone },
      { value: 'critical', label: m.tasksPriorityUrgent },
      { value: 'high', label: m.tasksPriorityHigh },
      { value: 'normal', label: m.tasksPriorityMedium },
      { value: 'low', label: m.tasksPriorityLow },
    ],
    [m]
  );

  const listOptions = useMemo(
    () =>
      lists.map((list) => ({
        value: list.id,
        label: list.name?.trim() || m.taskBoardDetailUntitledList,
      })),
    [lists, m.taskBoardDetailUntitledList]
  );

  return (
    <View style={{ gap: theme.space['3'] }}>
      {offline ? (
        <Banner
          testID="quick-add-offline-banner"
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
        />
      ) : null}

      <TextField
        testID="my-task-title"
        label={m.taskBoardDetailTaskTitleLabel}
        placeholder={m.taskBoardDetailUntitledTask}
        value={title}
        maxLength={TASK_TITLE_MAX_LENGTH}
        editable={!disabled}
        autoFocus={!isEditing}
        returnKeyType="done"
        errorText={titleError}
        onChangeText={onChangeTitle}
        onSubmitEditing={onSubmitTitle}
      />

      {!isEditing && canChooseBoard ? (
        <Button
          testID="my-task-board"
          label={
            selectedBoard?.name?.trim() ||
            (selectedBoard
              ? m.taskBoardDetailUntitledBoard
              : m.tasksChooseBoard)
          }
          variant="outline"
          icon="albums-outline"
          disabled={disabled || loadingLists}
          onPress={onOpenBoardPicker}
          fullWidth
        />
      ) : null}

      {!isEditing && loadingLists ? (
        <SkeletonRows
          testID="quick-add-lists-loading"
          count={1}
          loadingLabel={m.commonLoading}
        />
      ) : null}

      {!isEditing && failedLists && selectedBoard ? (
        <Banner
          testID="quick-add-lists-error"
          tone="error"
          title={m.commonSomethingWentWrong}
          actionLabel={m.commonRetry}
          onAction={onRetryLists}
        />
      ) : null}

      {!isEditing && selectedBoard && !loadingLists && !failedLists ? (
        lists.length === 0 ? (
          <Banner
            testID="quick-add-lists-empty"
            tone="info"
            title={m.tasksNoListsToChoose}
          />
        ) : (
          <Select<string>
            testID="my-task-list"
            label={m.taskBoardDetailTaskListLabel}
            placeholder={m.taskBoardDetailTaskListSelect}
            value={selectedListId}
            options={listOptions}
            closeLabel={m.commonClose}
            disabled={disabled}
            onChange={onChangeListId}
          />
        )
      ) : null}

      <Select<PrioritySelectValue>
        testID="my-task-priority"
        label={m.taskBoardDetailPriority}
        placeholder={m.taskBoardDetailPriority}
        value={priority ?? '__none__'}
        options={priorityOptions}
        closeLabel={m.commonClose}
        disabled={disabled}
        onChange={(nextPriority) =>
          onChangePriority(nextPriority === '__none__' ? null : nextPriority)
        }
      />

      <View style={[styles.dueRow, { gap: theme.space['2'] }]}>
        <DateField
          testID="my-task-due"
          style={styles.flex}
          value={
            dueDateLabel?.trim() ||
            (dueDay !== null ? formatQuickAddDueDay(dueDay, locale) : null)
          }
          placeholder={m.taskBoardDetailSetDueDate}
          disabled={disabled || !hasDatePicker}
          onPress={onPickDueDate}
        />
        {dueDay !== null ? (
          <IconButton
            testID="my-task-due-clear"
            icon="close"
            accessibilityLabel={m.taskBoardDetailRemoveDueDate}
            disabled={disabled}
            onPress={onClearDueDate}
          />
        ) : null}
      </View>

      {saveError ? (
        <Banner testID="quick-add-save-error" tone="error" title={saveError} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  dueRow: { flexDirection: 'row', alignItems: 'center' },
});

export interface MyTaskQuickAddStateBodyProps {
  locale: Locale;
  status: ScreenStatus;
  offline: boolean;
  isNoPermission: boolean;
  editRefused: boolean;
  errorDescription?: string;
  onRetry?: () => void;
}

export function MyTaskQuickAddStateBody({
  locale,
  status,
  offline,
  isNoPermission,
  editRefused,
  errorDescription,
  onRetry,
}: MyTaskQuickAddStateBodyProps) {
  const m = getMessages(locale);

  if (isNoPermission) {
    return (
      <EmptyState
        testID="quick-add-no-permission"
        icon="lock-closed-outline"
        tone="gray"
        title={m.screenNoPermissionTitle}
        description={m.screenNoPermissionDescription}
      />
    );
  }
  if (offline && status !== 'ready' && status !== 'loading') {
    return (
      <EmptyState
        testID="quick-add-offline-empty"
        icon="cloud-offline-outline"
        tone="orange"
        title={m.screenOfflineTitle}
        description={m.screenOfflineDescription}
        actionLabel={onRetry ? m.commonRetry : undefined}
        onAction={onRetry}
      />
    );
  }
  if (status === 'loading') {
    return (
      <SkeletonRows
        testID="quick-add-loading"
        count={3}
        loadingLabel={m.commonLoading}
      />
    );
  }
  if (status === 'error') {
    return (
      <ErrorState
        testID="quick-add-error"
        title={m.commonSomethingWentWrong}
        description={errorDescription ?? m.taskBoardDetailLoadError}
        retryLabel={onRetry ? m.commonRetry : undefined}
        onRetry={onRetry}
      />
    );
  }
  if (status === 'empty') {
    return (
      <EmptyState
        testID="quick-add-empty"
        icon="albums-outline"
        tone="gray"
        title={m.tasksNoBoardsToChoose}
      />
    );
  }
  if (editRefused) {
    return (
      <Banner
        testID="quick-add-edit-refused"
        tone="error"
        title={m.taskCollabForbidden}
      />
    );
  }
  return null;
}
