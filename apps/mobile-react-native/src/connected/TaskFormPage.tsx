import React, { useState, useSyncExternalStore } from 'react';
import { Keyboard, ScrollView, View } from 'react-native';
import { TASK_TITLE_MAX_LENGTH } from '../features/boards/boardTrashTypes';
import { TaskFormScreen } from '../features/boards/TaskFormScreen';
import { priorityLabel } from '../features/tasks/types';
import { getMessages, type Locale } from '../l10n';
import {
  dayOf,
  draftOf,
  dueOn,
  startOn,
  type TaskField,
} from '../state/task-draft';
import type {
  TaskConflict,
  TaskFormController,
  TaskFormState,
} from '../state/task-form-controller';
import { Dialog, type ScreenStatus, Text, useTheme } from '../ui';
import { DueDateSheet } from './DueDateSheet';
import { useHoldSignIn } from './shell/signInHold';
import { taskProblem, taskReason } from './taskMessages';
import { dueLabel, startLabel } from './tasks/taskDates';

export interface TaskFormPageProps {
  readonly form: TaskFormController;
  readonly locale: Locale;
  readonly onClose: () => void;
}

function statusOf(state: TaskFormState): ScreenStatus {
  if (state.load === 'loading') return 'loading';
  if (state.load === 'failed') {
    return state.loadFailure === 'forbidden' ? 'no-permission' : 'error';
  }
  return state.mode === 'create' && state.boards.length === 0
    ? 'empty'
    : 'ready';
}

/** Creates or changes one task. */
export function TaskFormPage({ form, locale, onClose }: TaskFormPageProps) {
  const m = getMessages(locale);
  const state = useSyncExternalStore(form.subscribe, form.getSnapshot);
  useHoldSignIn(state.dirty);
  const [choosing, setChoosing] = useState<'start' | 'due' | null>(null);
  const choose = (field: 'start' | 'due') => {
    Keyboard.dismiss();
    setChoosing(field);
  };
  const { draft, lists, failure, loadFailure, mode } = state;
  const banner = failure
    ? taskProblem(failure, locale)
    : state.listsLoad === 'failed'
      ? m.taskListsFailed
      : state.listsLoad === 'idle' && draft.boardId && lists.length === 0
        ? m.tasksNoListsToChoose
        : null;

  // Loading again is offered only while there is nothing typed to lose.
  const retry =
    state.load === 'failed' && loadFailure !== 'done'
      ? () => void form.load()
      : !failure && state.listsLoad === 'failed' && draft.boardId
        ? () => void form.chooseBoard(draft.boardId ?? '')
        : undefined;

  return (
    <>
      <TaskFormScreen
        status={statusOf(state)}
        errorBanner={banner}
        emptyTitle={m.tasksNoBoardsToChoose}
        errorTitle={mode === 'edit' ? m.taskLoadFailed : undefined}
        errorDescription={
          loadFailure === 'done'
            ? m.taskReopenFirst
            : loadFailure
              ? taskReason(loadFailure, locale)
              : undefined
        }
        locale={locale}
        mode={mode}
        values={{
          title: draft.title,
          description: draft.description ?? '',
          listId: draft.listId,
          priority: draft.priority,
          startDateLabel: draft.start && startLabel(draft.start, locale),
          endDateLabel: draft.due && dueLabel(draft.due, locale),
          assigneeIds: [],
        }}
        titleMaxLength={TASK_TITLE_MAX_LENGTH}
        dateNotice={
          draft.start && draft.due && draft.start > draft.due
            ? m.taskStartsAfterDue
            : undefined
        }
        descriptionNotice={
          draft.description === null ? m.taskFormattedDescription : undefined
        }
        boards={mode === 'create' ? state.boards : undefined}
        boardId={draft.boardId}
        onSelectBoard={(id) => void form.chooseBoard(id)}
        lists={lists.map(({ id, name }) => ({
          id,
          name: name || m.taskBoardDetailUntitledList,
        }))}
        listsLoading={state.listsLoad === 'loading'}
        isDirty={state.dirty}
        discardDescription={
          state.onlyDescription ? m.taskDiscardOnlyDescription : undefined
        }
        saving={state.saving}
        onChange={({ title, description, listId, priority }) =>
          form.change({
            ...draft,
            title,
            description: draft.description === null ? null : description,
            listId,
            priority,
          })
        }
        onPressStartDate={mode === 'edit' ? () => choose('start') : undefined}
        onClearStartDate={() => form.change({ ...draft, start: null })}
        onPressEndDate={() => choose('due')}
        onClearEndDate={() => form.change({ ...draft, due: null })}
        onSave={form.save}
        onBack={onClose}
        onRetry={retry}
      />
      {choosing ? (
        <DueDateSheet
          title={choosing === 'start' ? m.taskSetStartDate : undefined}
          value={draft[choosing] && dayOf(draft[choosing])}
          today={dayOf(new Date())}
          locale={locale}
          onSelect={(day) => {
            setChoosing(null);
            form.change({
              ...draft,
              ...(choosing === 'start'
                ? { start: startOn(day, draft.start) }
                : { due: dueOn(day, draft.due) }),
            });
          }}
          onClose={() => setChoosing(null)}
        />
      ) : null}
      <ConflictDialog
        conflict={state.conflict}
        lists={state.lists}
        locale={locale}
        onReplace={() => void form.replaceTheirs()}
        onKeepEditing={form.keepEditing}
      />
    </>
  );
}

function ConflictDialog({
  conflict,
  lists,
  locale,
  onReplace,
  onKeepEditing,
}: {
  readonly conflict: TaskConflict | null;
  readonly lists: TaskFormState['lists'];
  readonly locale: Locale;
  readonly onReplace: () => void;
  readonly onKeepEditing: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  if (!conflict) return null;
  const { now } = conflict;
  const theirs = draftOf(now);
  const line = (field: TaskField): [label: string, value: string] => {
    switch (field) {
      case 'title':
        return [m.taskBoardDetailTaskTitleLabel, theirs.title];
      case 'description':
        return [
          m.taskBoardDetailTaskDescriptionLabel,
          theirs.description === null
            ? m.taskFormattedDescription
            : theirs.description || m.taskBoardDetailTaskNoDescription,
        ];
      case 'listId':
        return [
          m.taskBoardDetailTaskListLabel,
          now.listName ??
            lists.find(({ id }) => id === now.listId)?.name ??
            m.taskBoardDetailUntitledList,
        ];
      case 'priority':
        return [
          m.taskBoardDetailPriority,
          priorityLabel(theirs.priority, locale),
        ];
      case 'start':
        return [
          m.taskBoardDetailTaskStartDate,
          theirs.start
            ? startLabel(theirs.start, locale)
            : m.taskBoardDetailNoDate,
        ];
      case 'due':
        return [
          m.taskBoardDetailTaskEndDate,
          theirs.due ? dueLabel(theirs.due, locale) : m.taskBoardDetailNoDate,
        ];
    }
  };
  return (
    <Dialog
      testID="task-conflict"
      visible
      title={m.taskConflictTitle}
      description={m.taskConflictBody}
      confirmLabel={m.taskConflictReplace}
      confirmTestID="task-conflict-replace"
      cancelLabel={m.taskDetailKeepEditing}
      destructive
      onConfirm={onReplace}
      onCancel={onKeepEditing}
    >
      <ScrollView style={{ maxHeight: 200 }}>
        <View style={{ gap: theme.space['2'] }}>
          {conflict.fields.map((field) => {
            const [label, value] = line(field);
            return (
              <Text key={field} variant="body-sm">
                {`${label}: ${value}`}
              </Text>
            );
          })}
        </View>
      </ScrollView>
    </Dialog>
  );
}
