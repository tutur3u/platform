import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { BackHandler } from 'react-native';
import type { TaskDetail } from '../../data/task-api';
import { TaskDetailScreen } from '../../features/boards/TaskDetailScreen';
import type { BoardTaskItem } from '../../features/boards/types';
import type { SubtaskDetail } from '../../features/tasks/subtasks';
import { getMessages, type Locale } from '../../l10n';
import { readableDescription } from '../../state/task-description';
import type { SubtasksState } from '../../state/subtasks-controller';
import type { TaskDetailController } from '../../state/task-detail-controller';
import { Dialog, lightTheme, type SorbetHueName } from '../../ui';
import { subtasksNotice, subtasksProblem, taskReason } from '../taskMessages';

const isHue = (color: string | null): color is SorbetHueName =>
  color !== null && Object.hasOwn(lightTheme.hues, color);

/** A day that a task starts or ends with needs no time beside it. */
function dateLabel(date: Date, locale: Locale): string {
  const minutes = date.getHours() * 60 + date.getMinutes();
  const wholeDay = minutes === 0 || minutes === 24 * 60 - 1;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    ...(!wholeDay && { timeStyle: 'short' }),
  }).format(date);
}

export function toDetailItem(task: TaskDetail, locale: Locale): BoardTaskItem {
  const m = getMessages(locale);
  return {
    id: task.id,
    listId: task.listId ?? '',
    title: task.title.trim() || m.connectedUntitledTask,
    description: readableDescription(task.description, {
      image: m.documentsInsertImage,
      video: m.documentsInsertVideo,
    }),
    priority: task.priority,
    startDateLabel: task.startDate && dateLabel(task.startDate, locale),
    endDateLabel: task.endDate && dateLabel(task.endDate, locale),
    completed: task.completed,
    assignees: task.assignees.map(({ id, name, avatarUrl }) => ({
      id,
      name: name || m.taskUnnamedPerson,
      avatarUrl,
    })),
    labels: task.labels.map(({ id, name, color }) => ({
      id,
      name,
      tone: isHue(color) ? color : 'gray',
    })),
  };
}

const nothing = () => {};

/** The subtasks as the screen takes them, once they were read. */
function toSubtasks(
  { subtasks }: TaskDetailController,
  { family, title, busy }: SubtasksState,
  task: TaskDetail
): SubtaskDetail | undefined {
  return (
    (family && {
      ...family,
      taskId: task.id,
      canEdit: () => true,
      canDetach: false,
      onChange: async (change) => {
        if (change.action === 'complete') {
          await subtasks.complete(change.childId, change.completed);
        }
      },
      create: {
        title,
        busy,
        onChangeTitle: subtasks.type,
        onSubmit: () => void subtasks.add(task),
      },
    }) ??
    undefined
  );
}

/** One task to read. Its form changes it. */
export function TaskDetailPage({
  detail,
  locale,
  refreshing,
  onRefresh,
  onEdit,
  onOpen,
  onClose,
}: {
  readonly detail: TaskDetailController;
  readonly locale: Locale;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onEdit: () => void;
  /** Opens the parent or a subtask. */
  readonly onOpen: (id: string) => void;
  readonly onClose: () => void;
}) {
  const m = getMessages(locale);
  const { load, failure, task } = useSyncExternalStore(
    detail.subscribe,
    detail.getSnapshot
  );
  const subtasks = useSyncExternalStore(
    detail.subtasks.subscribe,
    detail.subtasks.getSnapshot
  );
  const [leaving, setLeaving] = useState(false);
  if (leaving && subtasks.busy) setLeaving(false);
  const close = () => {
    // Leaving would stop a change halfway.
    if (subtasks.busy) return;
    if (subtasks.title.trim()) setLeaving(true);
    else onClose();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const step = BackHandler.addEventListener('hardwareBackPress', () => {
      closeRef.current();
      return true;
    });
    return () => step.remove();
  }, []);

  const reason = failure ? taskReason(failure, locale) : undefined;
  const problem = subtasksProblem(subtasks.problem, locale);
  return (
    <>
      <TaskDetailScreen
        status={
          failure === 'forbidden'
            ? 'no-permission'
            : task
              ? 'ready'
              : load === 'loading'
                ? 'loading'
                : 'error'
        }
        offline={failure === 'offline'}
        errorBanner={problem ?? (task && failure !== 'offline' ? reason : null)}
        errorTitle={m.taskLoadFailed}
        errorDescription={reason}
        locale={locale}
        task={task && toDetailItem(task, locale)}
        boardName={task?.boardName ?? undefined}
        lists={
          task?.listId
            ? [
                {
                  id: task.listId,
                  name: task.listName ?? m.taskBoardDetailUntitledList,
                },
              ]
            : []
        }
        subtasks={task ? toSubtasks(detail, subtasks, task) : undefined}
        subtasksNotice={subtasksNotice(subtasks, locale, detail.subtasks.load)}
        onOpenRelatedTask={({ id }) => onOpen(id)}
        editsInForm
        // The form takes open tasks only.
        onEdit={task && !task.completed ? onEdit : undefined}
        onChangeTitle={nothing}
        onChangeDescription={nothing}
        onChangeList={nothing}
        onChangePriority={nothing}
        onPressStartDate={nothing}
        onPressEndDate={nothing}
        onBack={close}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onRetry={() => void detail.load()}
      />
      <Dialog
        testID="task-detail-discard-dialog"
        visible={leaving}
        title={m.taskDetailDiscardTitle}
        description={m.taskDetailDiscardDescription}
        confirmLabel={m.taskDetailDiscardAction}
        cancelLabel={m.taskDetailKeepEditing}
        destructive
        onCancel={() => setLeaving(false)}
        onConfirm={onClose}
      />
    </>
  );
}
