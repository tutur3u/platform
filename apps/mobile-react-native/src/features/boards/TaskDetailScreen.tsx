import React, { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Badge,
  Button,
  DateField,
  Dialog,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Select,
  Text,
  TextArea,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { subtaskMessages } from '../tasks/subtaskMessages';
import type { SubtaskDetail } from '../tasks/subtasks';
import { SubtasksSection } from './SubtasksSection';
import { TaskFacts } from './TaskFacts';
import type { TaskPriority } from '../tasks/types';
import type { BoardListColumn, BoardTaskItem, RelatedTaskLink } from './types';

export interface TaskDetailScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  task: BoardTaskItem | null;
  lists: readonly BoardListColumn[];
  subtasks?: SubtaskDetail;
  /** Said below the subtasks, or in their place while there are none. */
  subtasksNotice?: { readonly text: string; readonly onRetry?: () => void };
  /** Shown last, below everything about the task itself. */
  comments?: React.ReactNode;
  relationships?: readonly RelatedTaskLink[];
  readOnly?: boolean;
  /** The task is shown to read, and `onEdit` opens its form. */
  editsInForm?: boolean;
  /** Left out while the task cannot be changed. */
  onEdit?: () => void;
  boardName?: string;
  /** Shown above the task in every state. */
  notice?: React.ReactNode;
  onChangeTitle: (title: string) => void;
  onChangeDescription: (description: string) => void;
  onChangeList: (listId: string) => void;
  onChangePriority: (priority: TaskPriority) => void;
  onPressStartDate: () => void;
  onPressEndDate: () => void;
  onOpenRelatedTask?: (link: RelatedTaskLink) => void;
  onDeleteTask?: () => void | Promise<void>;
  onDeleteError?: (error: unknown) => void;
  onBack?: () => void;
  onRetry?: () => void;
  /** Pull to refresh; left out where the screen has none. */
  onRefresh?: () => void;
  refreshing?: boolean;
  errorTitle?: string;
  errorDescription?: string;
}

export function TaskDetailScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  task,
  lists,
  subtasks,
  subtasksNotice,
  comments,
  relationships = [],
  readOnly = false,
  editsInForm = false,
  onEdit,
  boardName,
  notice,
  onChangeTitle,
  onChangeDescription,
  onChangeList,
  onChangePriority,
  onPressStartDate,
  onPressEndDate,
  onOpenRelatedTask,
  onDeleteTask,
  onDeleteError,
  onBack,
  onRetry,
  onRefresh,
  refreshing = false,
  errorTitle,
  errorDescription,
}: TaskDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteLock = useSubmitLock({ onError: onDeleteError });

  const listOptions = useMemo(
    () => lists.map((list) => ({ value: list.id, label: list.name })),
    [lists]
  );

  type PrioritySelectValue =
    | 'critical'
    | 'high'
    | 'normal'
    | 'low'
    | '__none__';

  const priorityOptions = useMemo<
    readonly { value: PrioritySelectValue; label: string }[]
  >(
    () => [
      { value: 'critical', label: m.tasksPriorityUrgent },
      { value: 'high', label: m.tasksPriorityHigh },
      { value: 'normal', label: m.tasksPriorityMedium },
      { value: 'low', label: m.tasksPriorityLow },
      { value: '__none__', label: m.taskBoardDetailPriorityNone },
    ],
    [m]
  );

  const resolvedStatus: ScreenStatus =
    status === 'ready' && !task ? 'empty' : status;

  return (
    <Screen
      testID="task-detail"
      title={
        editsInForm
          ? (boardName ?? m.navTasks)
          : task?.title.trim() || m.taskBoardDetailTaskTitleHint
      }
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        onEdit ? (
          <IconButton
            testID="task-detail-edit"
            icon="create-outline"
            accessibilityLabel={m.taskBoardDetailEditTask}
            onPress={onEdit}
          />
        ) : undefined
      }
    >
      {notice}
      <ScreenStateGate
        status={resolvedStatus}
        offline={offline}
        hasSavedContent={task !== null}
        errorBanner={errorBanner}
        emptyIcon="document-text-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.taskDetailEmptyTitle,
          emptyDescription: m.taskDetailEmptyDescription,
          errorTitle: errorTitle ?? m.taskBoardDetailLoadError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {task ? (
          <ScrollView
            refreshControl={
              onRefresh ? (
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
              ) : undefined
            }
            automaticallyAdjustKeyboardInsets
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
              gap: theme.space['5'],
            }}
          >
            {editsInForm ? (
              <TaskFacts
                task={task}
                boardName={boardName}
                listName={lists.find(({ id }) => id === task.listId)?.name}
                locale={locale}
              />
            ) : (
              <>
                <View style={{ gap: theme.space['3'] }}>
                  <TextField
                    testID="task-detail-title"
                    label={m.taskBoardDetailTaskTitleLabel}
                    value={task.title}
                    onChangeText={onChangeTitle}
                    placeholder={m.taskBoardDetailTaskTitleHint}
                    editable={!readOnly}
                  />
                  <TextArea
                    testID="task-detail-description"
                    label={m.taskBoardDetailTaskDescriptionLabel}
                    value={task.description ?? ''}
                    onChangeText={onChangeDescription}
                    placeholder={m.taskBoardDetailTaskDescriptionHint}
                    editable={!readOnly}
                  />
                </View>

                <View style={{ gap: theme.space['3'] }}>
                  <Select
                    testID="task-detail-list"
                    label={m.taskBoardDetailTaskListLabel}
                    value={task.listId}
                    options={listOptions}
                    placeholder={m.taskBoardDetailTaskListSelect}
                    closeLabel={m.commonClose}
                    disabled={readOnly}
                    onChange={onChangeList}
                  />
                  <Select<PrioritySelectValue>
                    testID="task-detail-priority"
                    label={m.taskBoardDetailPriority}
                    value={task.priority ?? '__none__'}
                    options={priorityOptions}
                    placeholder={m.placeholderSelectPriority}
                    closeLabel={m.commonClose}
                    disabled={readOnly}
                    onChange={(priority) =>
                      onChangePriority(
                        priority === '__none__' ? null : priority
                      )
                    }
                  />
                  <View style={[styles.dateRow, { gap: theme.space['3'] }]}>
                    <DateField
                      testID="task-detail-start-date"
                      style={styles.flex}
                      label={m.taskBoardDetailTaskStartDate}
                      value={task.startDateLabel ?? null}
                      placeholder={m.placeholderSelectDate}
                      disabled={readOnly}
                      onPress={onPressStartDate}
                    />
                    <DateField
                      testID="task-detail-end-date"
                      style={styles.flex}
                      label={m.taskBoardDetailTaskEndDate}
                      value={task.endDateLabel ?? null}
                      placeholder={m.placeholderSelectDate}
                      disabled={readOnly}
                      onPress={onPressEndDate}
                    />
                  </View>
                </View>
              </>
            )}

            <Section title={m.taskBoardDetailTaskAssignees}>
              <View
                style={[
                  styles.chipsWrap,
                  { padding: theme.space['3'], gap: theme.space['2'] },
                ]}
              >
                {task.assignees && task.assignees.length > 0 ? (
                  task.assignees.map((person) => (
                    <View
                      key={person.id}
                      style={[styles.assigneeChip, { gap: theme.space['2'] }]}
                    >
                      <Avatar
                        name={person.name}
                        uri={person.avatarUrl}
                        size={28}
                      />
                      <Text variant="body-sm">{person.name}</Text>
                    </View>
                  ))
                ) : (
                  <Text variant="body-sm" tone="muted">
                    {m.taskBoardDetailNone}
                  </Text>
                )}
              </View>
            </Section>

            <Section title={m.taskBoardDetailTaskLabels}>
              <View
                style={[
                  styles.chipsWrap,
                  { padding: theme.space['3'], gap: theme.space['2'] },
                ]}
              >
                {task.labels && task.labels.length > 0 ? (
                  task.labels.map((label) => (
                    <Badge
                      key={label.id}
                      label={label.name}
                      tone={label.tone ?? 'purple'}
                    />
                  ))
                ) : (
                  <Text variant="body-sm" tone="muted">
                    {m.taskBoardDetailNone}
                  </Text>
                )}
              </View>
            </Section>

            {subtasks && subtasks.taskId === task.id ? (
              <SubtasksSection
                key={task.id}
                detail={subtasks}
                locale={locale}
                readOnly={readOnly || offline || status !== 'ready'}
                onOpen={onOpenRelatedTask}
              />
            ) : null}

            {subtasksNotice ? (
              <Section
                title={subtasks ? undefined : subtaskMessages[locale].title}
              >
                <View
                  style={{ padding: theme.space['3'], gap: theme.space['2'] }}
                >
                  <Text variant="body-sm" tone="muted">
                    {subtasksNotice.text}
                  </Text>
                  {subtasksNotice.onRetry ? (
                    <Button
                      testID="subtasks-retry"
                      label={m.commonRetry}
                      variant="outline"
                      onPress={subtasksNotice.onRetry}
                    />
                  ) : null}
                </View>
              </Section>
            ) : null}

            {relationships.length ||
            (!editsInForm && subtasks?.taskId !== task.id) ? (
              <Section title={m.taskBoardDetailEditorRelationshipsTab}>
                {relationships.length > 0 ? (
                  relationships.map((link, idx) => (
                    <ListRow
                      key={link.id}
                      testID={`related-task-${link.id}`}
                      title={link.title}
                      subtitle={link.relationLabel}
                      leadingIcon="git-branch-outline"
                      showChevron={Boolean(onOpenRelatedTask)}
                      divider={idx < relationships.length - 1}
                      onPress={
                        onOpenRelatedTask
                          ? () => onOpenRelatedTask(link)
                          : undefined
                      }
                    />
                  ))
                ) : (
                  <View style={{ padding: theme.space['4'] }}>
                    <Text variant="body-sm" tone="muted">
                      {m.taskDetailNoRelationships}
                    </Text>
                  </View>
                )}
              </Section>
            ) : null}

            {comments}

            {!readOnly && onDeleteTask ? (
              <Button
                testID="task-detail-delete-button"
                label={m.taskBoardDetailDeleteTask}
                variant="destructive"
                icon="trash-outline"
                disabled={deleteLock.isLocked}
                loading={deleteLock.isLocked}
                onPress={() => setConfirmDelete(true)}
                fullWidth
              />
            ) : null}
          </ScrollView>
        ) : null}

        <Dialog
          testID="task-delete-dialog"
          visible={confirmDelete}
          title={m.taskBoardDetailDeleteTaskTitle}
          description={m.taskBoardDetailDeleteTaskDescription}
          confirmLabel={m.taskBoardDetailDeleteTask}
          cancelLabel={m.commonCancel}
          destructive
          confirmLoading={deleteLock.isLocked}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            if (!onDeleteTask) return;
            deleteLock.run(async () => {
              await onDeleteTask();
              setConfirmDelete(false);
            });
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  dateRow: {
    flexDirection: 'row',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  assigneeChip: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
